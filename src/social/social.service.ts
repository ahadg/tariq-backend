import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RelationsService } from './relations.service';
import { avatarUrl } from '../avatars/avatar-url';
import { assertClean } from './word-filter';
import { metric } from '../common/metrics';
import { STAT_SHARE, type PublicProfileDto, type ReportDto } from './dto';

const nameOf = (n?: string | null) => n || 'Tariq member';

@Injectable()
export class SocialService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rel: RelationsService,
  ) {}

  /** Saves what friends see. Stats whose share switch is off are not stored at all. */
  async setPublicProfile(userId: string, dto: PublicProfileDto) {
    assertClean(dto.status, ...(dto.interests ?? []));
    const current = ((await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { publicProfile: true } })).publicProfile ?? {}) as Record<string, any>;
    const next: Record<string, any> = { ...current, ...dto };
    const shares: Record<string, boolean> = next.shares ?? {};
    next.stats = Object.fromEntries(
      Object.entries((next.stats ?? {}) as Record<string, unknown>).filter(
        ([k, v]) => STAT_SHARE[k] && shares[STAT_SHARE[k]] === true && Number.isInteger(v) && (v as number) >= 0,
      ),
    );
    await this.prisma.user.update({ where: { id: userId }, data: { publicProfile: next as Prisma.InputJsonValue } });
    return next;
  }

  /** A friend's profile. Only friends can see it. */
  async friendProfile(userId: string, friendId: string) {
    const pair = await this.rel.pair(userId, friendId);
    if (!pair) throw new NotFoundException();
    const f = await this.prisma.user.findUniqueOrThrow({ where: { id: friendId }, select: { id: true, displayName: true, avatarAt: true, publicProfile: true } });
    const online = await this.rel.online([friendId]);
    return { id: f.id, name: nameOf(f.displayName), avatarUrl: avatarUrl(f.id, f.avatarAt), online: online.has(f.id), friendsSince: pair.createdAt, ...((f.publicProfile ?? {}) as object) };
  }

  /** Blocking also ends the friendship (and its streaks and chat) and any waiting requests. */
  async block(userId: string, targetId: string) {
    if (userId === targetId) throw new ForbiddenException();
    const target = await this.prisma.user.findUnique({ where: { id: targetId }, select: { id: true } });
    if (!target) throw new NotFoundException();
    await this.prisma.block.upsert({ where: { blockerId_blockedId: { blockerId: userId, blockedId: targetId } }, create: { blockerId: userId, blockedId: targetId }, update: {} });
    const pair = await this.rel.pair(userId, targetId);
    if (pair) await this.prisma.buddyPair.delete({ where: { id: pair.id } });
    const either = { OR: [{ fromId: userId, toId: targetId }, { fromId: targetId, toId: userId }] };
    await Promise.all([this.prisma.friendRequest.deleteMany({ where: either }), this.prisma.streakRequest.deleteMany({ where: either })]);
  }

  async unblock(userId: string, targetId: string) {
    await this.prisma.block.deleteMany({ where: { blockerId: userId, blockedId: targetId } });
  }

  async blocked(userId: string) {
    const rows = await this.prisma.block.findMany({ where: { blockerId: userId }, include: { blocked: { select: { id: true, displayName: true, avatarAt: true } } } });
    return rows.map((r) => ({ id: r.blocked.id, name: nameOf(r.blocked.displayName), avatarUrl: avatarUrl(r.blocked.id, r.blocked.avatarAt), since: r.createdAt }));
  }

  /**
   * Keeps who was reported and a copy of the text, because the original can be
   * gone (deleted, or the chat ended by a block) before anyone reviews it.
   * Reporting the same thing again doesn't add a second report.
   */
  async report(userId: string, dto: ReportDto) {
    const target = await this.reportTarget(userId, dto);
    if (!target) throw new NotFoundException();
    if (target.reportedId === userId) throw new ForbiddenException("You can't report yourself");
    const open = await this.prisma.report.findFirst({ where: { reporterId: userId, targetType: dto.targetType, targetId: dto.targetId, resolvedAt: null }, select: { id: true } });
    if (open) return { id: open.id };
    const r = await this.prisma.report.create({
      data: { reporterId: userId, targetType: dto.targetType, targetId: dto.targetId, reason: dto.reason?.trim() || null, reportedId: target.reportedId, content: target.content },
    });
    metric('report.created', { type: dto.targetType });
    return { id: r.id };
  }

  /** Who wrote the reported thing and what it said; null if it doesn't exist or isn't theirs to see. */
  private async reportTarget(userId: string, { targetType, targetId }: ReportDto): Promise<{ reportedId: string; content: string | null } | null> {
    if (targetType === 'user') {
      const u = await this.prisma.user.findUnique({ where: { id: targetId }, select: { id: true, displayName: true, publicProfile: true } });
      const status = (u?.publicProfile as { status?: string } | null)?.status;
      return u && { reportedId: u.id, content: [u.displayName, status].filter(Boolean).join(' · ') || null };
    }
    if (targetType === 'message') {
      const m = await this.prisma.message.findUnique({ where: { id: targetId }, include: { pair: { select: { userAId: true, userBId: true } } } });
      return m && [m.pair.userAId, m.pair.userBId].includes(userId) ? { reportedId: m.senderId, content: m.text } : null;
    }
    const post = { select: { userId: true, visibility: true } } as const;
    const row =
      targetType === 'post'
        ? await this.prisma.post.findUnique({ where: { id: targetId } }).then((p) => p && { ...p, post: p })
        : await this.prisma.comment.findUnique({ where: { id: targetId }, include: { post } });
    if (!row) return null;
    const canSee = row.post.visibility === 'ummah' || row.post.userId === userId || !!(await this.rel.pair(userId, row.post.userId));
    return canSee ? { reportedId: row.userId, content: row.text } : null;
  }
}
