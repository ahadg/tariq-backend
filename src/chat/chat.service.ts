import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PushService } from '../push/push.service';
import { RelationsService } from '../social/relations.service';
import { metric } from '../common/metrics';
import { avatarUrl } from '../avatars/avatar-url';
import { ChatGateway } from './chat.gateway';
import { assertClean } from '../social/word-filter';

const nameOf = (n?: string | null) => n || 'Tariq member';
type Msg = { id: string; senderId: string; text: string; createdAt: Date };
const out = (m: Msg, me: string) => ({ id: m.id, from: m.senderId === me ? 'me' : 'them', text: m.text, createdAt: m.createdAt });

/** One chat per pair of friends. Only friends can message each other. */
@Injectable()
export class ChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rel: RelationsService,
    private readonly push: PushService,
    private readonly gateway: ChatGateway,
  ) { }

  /** Your chats, newest first, with the last message and how many are unread. */
  async list(userId: string) {
    // finding by userid , would exist either in userAid or userBid
    const pairs = await this.prisma.buddyPair.findMany({
      where: { OR: [{ userAId: userId }, { userBId: userId }] },
      include: {
        userA: { select: { id: true, displayName: true, avatarAt: true } },
        userB: { select: { id: true, displayName: true, avatarAt: true } },
        messages: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });
    // getting ids of all friends
    const friendIds = pairs.map((p) => (p.userAId === userId ? p.userBId : p.userAId));
    const online = await this.rel.online(friendIds);
    // getting chats, with first message and total unread
    const chats = await Promise.all(
      pairs.map(async (p) => {
        const meA = p.userAId === userId;
        const friend = meA ? p.userB : p.userA;
        const readAt = meA ? p.readAtA : p.readAtB;
        const unread = await this.prisma.message.count({ where: { pairId: p.id, senderId: friend.id, createdAt: { gt: readAt } } });
        const last = p.messages[0];
        return { friend: { id: friend.id, name: nameOf(friend.displayName), avatarUrl: avatarUrl(friend.id, friend.avatarAt), online: online.has(friend.id) }, lastMessage: last ? out(last, userId) : null, unread };
      }),
    );
    return chats.sort((a, b) => +(b.lastMessage?.createdAt ?? 0) - +(a.lastMessage?.createdAt ?? 0));
  }

  async messages(userId: string, friendId: string, before?: string, limit = 50) {
    const pair = await this.pairOrThrow(userId, friendId);
    const rows = await this.prisma.message.findMany({
      where: { pairId: pair.id, ...(before ? { createdAt: { lt: new Date(before) } } : {}) },
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 100),
    });
    return rows.reverse().map((m) => out(m, userId));
  }

  async send(userId: string, friendId: string, text: string) {
    const pair = await this.pairOrThrow(userId, friendId);
    if (await this.rel.isBlocked(userId, friendId)) throw new ForbiddenException();
    assertClean(text);
    const m = await this.prisma.message.create({ data: { pairId: pair.id, senderId: userId, text: text.trim() } });
    metric('chat.message');
    // Sending counts as reading the chat up to now.
    await this.prisma.buddyPair.update({ where: { id: pair.id }, data: pair.userAId === userId ? { readAtA: m.createdAt } : { readAtB: m.createdAt } });

    this.gateway.emit(friendId, 'message', { friendId: userId, message: out(m, friendId) });
    this.gateway.emit(userId, 'message', { friendId, message: out(m, userId) }); // your other phones

    // Push only when the friend doesn't have the app open, and wants message notifications.
    const [online, settings, me] = await Promise.all([
      this.rel.online([friendId]),
      this.prisma.notificationSettings.findUnique({ where: { userId: friendId }, select: { messages: true } }),
      this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { displayName: true } }),
    ]);
    if (!online.has(friendId) && settings?.messages !== false) {
      await this.push.send([{ userId: friendId, title: nameOf(me.displayName), body: m.text.length > 140 ? `${m.text.slice(0, 137)}...` : m.text, data: { type: 'message', friendId: userId } }]);
    }
    return out(m, userId);
  }

  async markRead(userId: string, friendId: string) {
    const pair = await this.pairOrThrow(userId, friendId);
    const at = new Date();
    await this.prisma.buddyPair.update({ where: { id: pair.id }, data: pair.userAId === userId ? { readAtA: at } : { readAtB: at } });
    this.gateway.emit(friendId, 'read', { friendId: userId, at });
    return { at };
  }

  private async pairOrThrow(userId: string, friendId: string) {
    const pair = await this.rel.pair(userId, friendId);
    if (!pair) throw new NotFoundException('You can only message friends');
    return pair;
  }
}
