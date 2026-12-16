import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

/** Who is friends with whom, who blocked whom, and who is online. */
@Injectable()
export class RelationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /** The friendship (BuddyPair) between two users, if any. */
  pair(a: string, b: string) {
    const [userAId, userBId] = [a, b].sort();
    return this.prisma.buddyPair.findUnique({ where: { userAId_userBId: { userAId, userBId } } });
  }

  async friendIds(userId: string) {
    const pairs = await this.prisma.buddyPair.findMany({
      where: { OR: [{ userAId: userId }, { userBId: userId }] },
      select: { userAId: true, userBId: true },
    });
    return pairs.map((p) => (p.userAId === userId ? p.userBId : p.userAId));
  }

  /** Users this user blocked or was blocked by. Either way, they don't see each other. */
  async blockedIds(userId: string) {
    const rows = await this.prisma.block.findMany({
      where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
      select: { blockerId: true, blockedId: true },
    });
    return rows.map((r) => (r.blockerId === userId ? r.blockedId : r.blockerId));
  }

  async isBlocked(a: string, b: string) {
    return (await this.prisma.block.count({ where: { OR: [{ blockerId: a, blockedId: b }, { blockerId: b, blockedId: a }] } })) > 0;
  }

  /** Posts or comments this user reported. They stay hidden from them while we review. */
  async reportedIds(userId: string, targetType: 'post' | 'comment') {
    const rows = await this.prisma.report.findMany({ where: { reporterId: userId, targetType }, select: { targetId: true }, orderBy: { createdAt: 'desc' }, take: 1000 });
    return rows.map((r) => r.targetId);
  }

  // ---- online status (open chat socket) ----

  async setOnline(userId: string, delta: 1 | -1) {
    const key = `online:${userId}`;
    const n = await this.redis.incrby(key, delta);
    if (n <= 0) await this.redis.del(key);
    else await this.redis.expire(key, 86_400);
  }

  async online(userIds: string[]) {
    if (!userIds.length) return new Set<string>();
    const vals = await this.redis.mget(...userIds.map((id) => `online:${id}`));
    return new Set(userIds.filter((_, i) => Number(vals[i] ?? 0) > 0));
  }
}
