import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { EntitlementService } from '../billing/entitlement.service';
import { addDays, localDay } from '../common/time';
import { PrismaService } from '../prisma/prisma.service';
import { PushService } from '../push/push.service';
import { LiveService } from '../live/live.service';
import { RedisService } from '../redis/redis.service';
import { RelationsService } from '../social/relations.service';
import { metric } from '../common/metrics';
import { emitToUser } from '../common/realtime';
import { avatarUrl } from '../avatars/avatar-url';
import { DEED_DONE, DEED_NAME, type Deed } from './deeds';
import { streakOf } from './streak';

const INVITE_DAYS = 7;
const MAX_BUDDIES = 20;
const LOOKBACK_DAYS = 400;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I

type PairRow = { id: string; userAId: string; userBId: string; deeds: string[] };
const other = (p: PairRow, me: string) => (p.userAId === me ? p.userBId : p.userAId);
const nameOf = (n?: string | null) => n || 'Your buddy';

@Injectable()
export class BuddiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly push: PushService,
    private readonly entitlements: EntitlementService,
    private readonly rel: RelationsService,
    private readonly live: LiveService,
  ) {}

  // ---- invites and pairs ----

  async createInvite(userId: string, deeds: Deed[]) {
    let code = '';
    for (let i = 0; i < 8; i++) code += CODE_CHARS[randomInt(CODE_CHARS.length)];
    const expiresAt = new Date(Date.now() + INVITE_DAYS * 86_400_000);
    await this.prisma.buddyInvite.create({ data: { code, fromId: userId, deeds: [...new Set(deeds)], expiresAt } });
    return { code, deeds, expiresAt };
  }

  async acceptInvite(userId: string, code: string) {
    const invite = await this.prisma.buddyInvite.findUnique({ where: { code: code.toUpperCase() } });
    if (!invite || invite.expiresAt < new Date()) throw new NotFoundException('This invite has expired or does not exist');
    if (invite.fromId === userId) throw new BadRequestException("You can't be your own buddy");
    if (await this.rel.isBlocked(userId, invite.fromId)) throw new NotFoundException('This invite has expired or does not exist');
    // Both sides need Tariq Plus.
    if (!(await this.entitlements.isPlus(invite.fromId))) throw new ForbiddenException({ code: 'FRIEND_NOT_PLUS', message: 'Your friend needs Tariq Plus' });
    const [userAId, userBId] = [invite.fromId, userId].sort();
    // Only pairs that keep streaks count; plain friends (no deeds) don't.
    if ((await this.prisma.buddyPair.count({ where: { OR: [{ userAId: userId }, { userBId: userId }], NOT: { deeds: { isEmpty: true } } } })) >= MAX_BUDDIES) {
      throw new BadRequestException(`You can have up to ${MAX_BUDDIES} buddies`);
    }
    const pair = await this.prisma.buddyPair.upsert({
      where: { userAId_userBId: { userAId, userBId } },
      create: { userAId, userBId, deeds: invite.deeds },
      update: { deeds: invite.deeds },
    });
    await this.prisma.buddyInvite.delete({ where: { code: invite.code } });
    metric('buddy.paired');
    return this.view(userId, pair.id);
  }

  async setDeeds(userId: string, pairId: string, deeds: Deed[]) {
    await this.mine(userId, pairId);
    await this.prisma.buddyPair.update({ where: { id: pairId }, data: { deeds: [...new Set(deeds)] } });
    return this.view(userId, pairId);
  }

  async remove(userId: string, pairId: string) {
    await this.mine(userId, pairId);
    await this.prisma.buddyPair.delete({ where: { id: pairId } });
  }

  private async mine(userId: string, pairId: string) {
    const pair = await this.prisma.buddyPair.findUnique({ where: { id: pairId } });
    if (!pair || (pair.userAId !== userId && pair.userBId !== userId)) throw new NotFoundException();
    return pair;
  }

  // ---- streak requests (instead of invite codes) ----

  /** Asks `friendId` to keep streaks on `deeds`. If they already asked you, the
   *  two requests meet and the streaks start at once. */
  async requestStreak(userId: string, friendId: string, deeds: Deed[]) {
    if (friendId === userId) throw new BadRequestException("You can't be your own buddy");
    const friend = await this.prisma.user.findUnique({ where: { id: friendId }, select: { id: true } });
    if (!friend || (await this.rel.isBlocked(userId, friendId))) throw new NotFoundException();
    if (!(await this.entitlements.isPlus(friendId))) throw new ForbiddenException({ code: 'FRIEND_NOT_PLUS', message: 'Your friend needs Tariq Plus' });
    const wanted = [...new Set(deeds)];
    const theirs = await this.prisma.streakRequest.findUnique({ where: { fromId_toId: { fromId: friendId, toId: userId } } });
    if (theirs) {
      await this.prisma.streakRequest.update({ where: { id: theirs.id }, data: { deeds: [...new Set([...theirs.deeds, ...wanted])] } });
      return { status: 'started' as const, buddy: await this.acceptStreak(userId, theirs.id) };
    }
    const req = await this.prisma.streakRequest.upsert({
      where: { fromId_toId: { fromId: userId, toId: friendId } },
      create: { fromId: userId, toId: friendId, deeds: wanted },
      update: { deeds: wanted, createdAt: new Date() },
    });
    emitToUser(friendId, 'streakRequest', { requestId: req.id, fromId: userId });
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { displayName: true } });
    const list = wanted.map((d) => DEED_NAME[d] ?? d).join(', ');
    await this.push
      .send([{ userId: friendId, title: 'Streak request 🔥', body: `${nameOf(me.displayName)} wants to keep a streak with you: ${list}`, data: { type: 'streakRequest', fromId: userId } }])
      .catch(() => {});
    metric('buddy.requested');
    return { status: 'sent' as const, requestId: req.id };
  }

  async streakRequests(userId: string) {
    const blocked = new Set(await this.rel.blockedIds(userId));
    const include = { from: { select: { id: true, displayName: true, avatarAt: true } }, to: { select: { id: true, displayName: true, avatarAt: true } } };
    const [received, sent] = await Promise.all([
      this.prisma.streakRequest.findMany({ where: { toId: userId }, include, orderBy: { createdAt: 'desc' }, take: 100 }),
      this.prisma.streakRequest.findMany({ where: { fromId: userId }, include, orderBy: { createdAt: 'desc' }, take: 100 }),
    ]);
    const person = (u: { id: string; displayName: string | null; avatarAt: Date | null }) => ({ id: u.id, name: nameOf(u.displayName), avatarUrl: avatarUrl(u.id, u.avatarAt) });
    return {
      received: received.filter((r) => !blocked.has(r.fromId)).map((r) => ({ id: r.id, deeds: r.deeds, createdAt: r.createdAt, person: person(r.from) })),
      sent: sent.filter((r) => !blocked.has(r.toId)).map((r) => ({ id: r.id, deeds: r.deeds, createdAt: r.createdAt, person: person(r.to) })),
    };
  }

  /** Starts the streaks: adds the requested deeds to the pair (creating it if needed). */
  async acceptStreak(userId: string, requestId: string) {
    const req = await this.prisma.streakRequest.findUnique({ where: { id: requestId } });
    if (!req || req.toId !== userId) throw new NotFoundException();
    if (await this.rel.isBlocked(userId, req.fromId)) throw new NotFoundException();
    if (!(await this.entitlements.isPlus(req.fromId))) throw new ForbiddenException({ code: 'FRIEND_NOT_PLUS', message: 'Your friend needs Tariq Plus' });
    const [userAId, userBId] = [req.fromId, userId].sort();
    const existing = await this.prisma.buddyPair.findUnique({ where: { userAId_userBId: { userAId, userBId } } });
    if (!existing?.deeds.length) {
      const count = await this.prisma.buddyPair.count({ where: { OR: [{ userAId: userId }, { userBId: userId }], NOT: { deeds: { isEmpty: true } } } });
      if (count >= MAX_BUDDIES) throw new BadRequestException(`You can have up to ${MAX_BUDDIES} buddies`);
    }
    const deeds = [...new Set([...(existing?.deeds ?? []), ...req.deeds])];
    const [pair] = await this.prisma.$transaction([
      this.prisma.buddyPair.upsert({ where: { userAId_userBId: { userAId, userBId } }, create: { userAId, userBId, deeds }, update: { deeds } }),
      this.prisma.streakRequest.deleteMany({ where: { OR: [{ fromId: req.fromId, toId: userId }, { fromId: userId, toId: req.fromId }] } }),
      this.prisma.friendRequest.deleteMany({ where: { OR: [{ fromId: req.fromId, toId: userId }, { fromId: userId, toId: req.fromId }] } }),
    ]);
    emitToUser(req.fromId, 'streakAccepted', { friendId: userId });
    emitToUser(userId, 'streakAccepted', { friendId: req.fromId });
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { displayName: true } });
    await this.push
      .send([{ userId: req.fromId, title: 'Streak started 🔥', body: `${nameOf(me.displayName)} accepted. Your streaks together start today.`, data: { type: 'streakAccepted', friendId: userId } }])
      .catch(() => {});
    metric('buddy.paired');
    return this.view(userId, pair.id);
  }

  /** Decline one you received, or take back one you sent. */
  async removeStreakRequest(userId: string, requestId: string) {
    const { count } = await this.prisma.streakRequest.deleteMany({ where: { id: requestId, OR: [{ toId: userId }, { fromId: userId }] } });
    if (!count) throw new NotFoundException();
  }

  // ---- what the app shows ----

  /** Each buddy, the deeds you share, and per deed: the streak and whether
   *  each of you has done it today. Nothing else about the friend is shared. */
  async list(userId: string) {
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true } });
    const pairs = await this.prisma.buddyPair.findMany({
      where: { OR: [{ userAId: userId }, { userBId: userId }] },
      include: { userA: { select: { displayName: true, avatarAt: true } }, userB: { select: { displayName: true, avatarAt: true } } },
      orderBy: { createdAt: 'asc' },
    });
    if (!pairs.length) return { today: localDay(me.timezone), buddies: [] };
    const today = localDay(me.timezone);
    const friendIds = pairs.map((p) => other(p, userId));
    const [days, online] = await Promise.all([this.daysFor([userId, ...friendIds], today), this.rel.online(friendIds)]);
    return {
      today,
      buddies: pairs.map((p) => {
        const friendId = other(p, userId);
        const friend = p.userAId === friendId ? p.userA : p.userB;
        return {
          id: p.id,
          friend: { id: friendId, name: nameOf(friend.displayName), avatarUrl: avatarUrl(friendId, friend.avatarAt), online: online.has(friendId) },
          since: p.createdAt,
          deeds: (p.deeds as Deed[]).map((deed) => {
            const mine = days.get(`${userId}:${deed}`) ?? new Set<string>();
            const theirs = days.get(`${friendId}:${deed}`) ?? new Set<string>();
            return { deed, ...streakOf(mine, theirs, today), meToday: mine.has(today), friendToday: theirs.has(today) };
          }),
        };
      }),
    };
  }

  private async view(userId: string, pairId: string) {
    return (await this.list(userId)).buddies.find((b) => b.id === pairId);
  }

  /** Map "userId:deed" -> set of days done, for the last LOOKBACK_DAYS. */
  private async daysFor(userIds: string[], today: string) {
    const rows = await this.prisma.deedDay.findMany({
      where: { userId: { in: [...new Set(userIds)] }, day: { gte: addDays(today, -LOOKBACK_DAYS) } },
    });
    const map = new Map<string, Set<string>>();
    for (const r of rows) {
      const k = `${r.userId}:${r.deed}`;
      if (!map.has(k)) map.set(k, new Set());
      map.get(k)!.add(r.day);
    }
    return map;
  }

  // ---- marking a deed ----

  /** The app calls this when a deed is done (or undone). Only done / not done
   *  is stored: never how much, never when. */
  async mark(userId: string, deed: Deed, done: boolean, day: string) {
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { timezone: true, displayName: true } });
    const today = localDay(me.timezone);
    if (day !== today && day !== addDays(today, -1)) throw new BadRequestException(`day must be ${today} or the day before`);

    if (!done) {
      await this.prisma.deedDay.deleteMany({ where: { userId, deed, day } });
      return { deed, day, done };
    }
    const created = await this.prisma.deedDay.createMany({ data: [{ userId, deed, day }], skipDuplicates: true });
    if (created.count === 1) metric('deed.done', { deed });
    if (created.count === 1 && day === today) {
      await this.live.moment(deed);
      await this.tellBuddies(userId, nameOf(me.displayName), deed, today);
    }
    return { deed, day, done };
  }

  /** "Zayd finished tasbih today. Your turn: keep your 6-day streak."
   *  Sent once per buddy, deed and day, only if the friend hasn't done it yet
   *  and wants these notifications. */
  private async tellBuddies(userId: string, myName: string, deed: Deed, today: string) {
    const pairs = await this.prisma.buddyPair.findMany({
      where: { OR: [{ userAId: userId }, { userBId: userId }], deeds: { has: deed } },
    });
    if (!pairs.length) return;
    const friendIds = pairs.map((p) => other(p, userId));
    const [friends, days] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: friendIds } }, select: { id: true, timezone: true, notifications: true } }),
      this.daysFor([userId, ...friendIds], today),
    ]);
    const messages = [];
    for (const f of friends) {
      if (f.notifications && !f.notifications.friendDone) continue;
      const friendToday = localDay(f.timezone);
      const theirs = days.get(`${f.id}:${deed}`) ?? new Set<string>();
      if (theirs.has(friendToday)) continue; // they already did it
      const fresh = await this.redis.set(`push:done:${userId}:${f.id}:${deed}:${today}`, '1', 'EX', 2 * 86_400, 'NX');
      if (!fresh) continue;
      const { current } = streakOf(days.get(`${userId}:${deed}`) ?? new Set(), theirs, friendToday);
      messages.push({
        userId: f.id,
        title: `${myName} ${DEED_DONE[deed]} today`,
        body: current > 0 ? `Your turn: keep your ${current}-day ${DEED_NAME[deed]} streak going.` : `Your turn: start a ${DEED_NAME[deed]} streak together.`,
        data: { type: 'friendDone', deed, friendId: userId },
      });
    }
    await this.push.send(messages);
    for (const _ of messages) metric('push.friendDone');
  }

  // ---- scheduled reminders ----

  /** Streak-at-risk: for each deed the user hasn't done yet today, where the
   *  streak with a buddy is alive. One notification per user, listing them. */
  async atRiskFor(userId: string, tz: string, test = false) {
    const today = localDay(tz);
    const list = await this.list(userId);
    const missing = list.buddies.flatMap((b) => b.deeds.filter((d) => !d.meToday && (d.current > 0 || test)).map((d) => ({ ...d, name: b.friend.name })));
    if (!missing.length) return null;
    const first = missing[0];
    const body =
      missing.length === 1
        ? first.friendToday
          ? `${first.name} did theirs. Your ${first.current}-day ${DEED_NAME[first.deed]} streak ends at midnight.`
          : `Your ${first.current}-day ${DEED_NAME[first.deed]} streak with ${first.name} ends at midnight. Neither of you has done it yet.`
        : `${missing.length} streaks end at midnight: ${missing.map((m) => `${DEED_NAME[m.deed]} with ${m.name}`).join(', ')}.`;
    return { userId, title: 'Your streak is waiting', body, data: { type: 'atRisk', day: today } };
  }

  /** Next morning: which streaks were kept yesterday and which ended. Said gently. */
  async morningFor(userId: string, tz: string, test = false) {
    const today = localDay(tz);
    const yesterday = addDays(today, -1);
    const list = await this.list(userId);
    const kept: string[] = [];
    const ended: string[] = [];
    const ids = list.buddies.flatMap((b) => [b.friend.id]);
    const days = await this.daysFor([userId, ...ids], today);
    for (const b of list.buddies) {
      for (const d of b.deeds) {
        const mine = days.get(`${userId}:${d.deed}`) ?? new Set<string>();
        const theirs = days.get(`${b.friend.id}:${d.deed}`) ?? new Set<string>();
        const label = `${DEED_NAME[d.deed]} with ${b.friend.name}`;
        if (mine.has(yesterday) && theirs.has(yesterday)) kept.push(`${label} (${streakOf(mine, theirs, yesterday).current} days)`);
        else {
          // Ended yesterday: it was alive the day before (at least 2 days), and yesterday wasn't done by both.
          const before = addDays(yesterday, -1);
          if (mine.has(before) && theirs.has(before) && streakOf(mine, theirs, before).current >= 2) ended.push(label);
        }
      }
    }
    if (test && !kept.length && !ended.length) kept.push('tasbih with Zayd (6 days)');
    if (!kept.length && !ended.length) return null;
    const parts = [];
    if (kept.length) parts.push(`Kept: ${kept.join(', ')}.`);
    if (ended.length) parts.push(`Ended: ${ended.join(', ')}. Every day is a new start.`);
    return { userId, title: ended.length && !kept.length ? 'A new day, a new start' : 'Your streaks', body: parts.join(' '), data: { type: 'morning', day: today } };
  }
}
