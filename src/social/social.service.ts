import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RelationsService } from './relations.service';
import { avatarUrl } from '../avatars/avatar-url';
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

  /** Blocking also ends the friendship (and its streaks and chat). */
  async block(userId: string, targetId: string) {
    if (userId === targetId) throw new ForbiddenException();
    const target = await this.prisma.user.findUnique({ where: { id: targetId }, select: { id: true } });
    if (!target) throw new NotFoundException();
    await this.prisma.block.upsert({ where: { blockerId_blockedId: { blockerId: userId, blockedId: targetId } }, create: { blockerId: userId, blockedId: targetId }, update: {} });
    const pair = await this.rel.pair(userId, targetId);
    if (pair) await this.prisma.buddyPair.delete({ where: { id: pair.id } });
  }

  async unblock(userId: string, targetId: string) {
    await this.prisma.block.deleteMany({ where: { blockerId: userId, blockedId: targetId } });
  }

  async blocked(userId: string) {
    const rows = await this.prisma.block.findMany({ where: { blockerId: userId }, include: { blocked: { select: { id: true, displayName: true, avatarAt: true } } } });
    return rows.map((r) => ({ id: r.blocked.id, name: nameOf(r.blocked.displayName), avatarUrl: avatarUrl(r.blocked.id, r.blocked.avatarAt), since: r.createdAt }));
  }

  async report(userId: string, dto: ReportDto) {
    const r = await this.prisma.report.create({ data: { reporterId: userId, targetType: dto.targetType, targetId: dto.targetId, reason: dto.reason } });
    return { id: r.id };
  }
}
