import { Injectable } from '@nestjs/common';
import { avatarUrl } from '../avatars/avatar-url';
import { LiveService } from '../live/live.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { RelationsService } from '../social/relations.service';
import { displayCount } from './display';
import type { TahajjudStatusDto } from './dto';

/** Alarms repeat every night, so a reported alarm counts while the app has said so recently. */
export const ALARM_FRESH_MS = 3 * 86_400_000;
/** "Prayed Tahajjud last night": finished a session in the last 24 hours. */
export const PRAYED_WINDOW_MS = 86_400_000;
const CACHE_KEY = 'tahajjud:community';
const CACHE_SEC = 30;
const TOP_CITIES = 5;

type City = { city: string; country: string | null; awake: number; alarms: number };
type Community = { awakeNow: number; alarmsTonight: number; prayedLastNight: number; cities: City[]; day: string };

const nameOf = (n?: string | null) => n || 'Your friend';

@Injectable()
export class TahajjudService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly live: LiveService,
    private readonly rel: RelationsService,
  ) {}

  async report(userId: string, dto: TahajjudStatusDto) {
    const now = new Date();
    // Never in the future, and only ever moves forward.
    let prayedAt = dto.prayedAt ? new Date(Math.min(new Date(dto.prayedAt).getTime(), now.getTime())) : undefined;
    if (prayedAt) {
      const cur = await this.prisma.tahajjudStatus.findUnique({ where: { userId }, select: { prayedAt: true } });
      if (cur?.prayedAt && cur.prayedAt >= prayedAt) prayedAt = undefined;
    }
    const city = dto.city?.trim();
    const place = { city: city || null, country: city ? (dto.country?.toUpperCase() ?? null) : null };
    await this.prisma.tahajjudStatus.upsert({
      where: { userId },
      create: { userId, alarmTime: dto.alarmTime, reportedAt: now, prayedAt, city: place.city, country: place.country },
      update: { alarmTime: dto.alarmTime, reportedAt: now, ...(prayedAt ? { prayedAt } : {}), ...(place.city ? place : {}) },
    });
    if (prayedAt) await this.redis.del(CACHE_KEY);
  }

  /** The anonymous numbers, shared by everyone and cached briefly. Real counts. */
  private async community(): Promise<Community> {
    const cached = await this.redis.get(CACHE_KEY);
    if (cached) return JSON.parse(cached);
    const now = Date.now();
    const alarmSince = new Date(now - ALARM_FRESH_MS);
    const awakeIds = await this.live.members('tahajjud');
    const [alarmsTonight, prayedLastNight, cityRows] = await Promise.all([
      this.prisma.tahajjudStatus.count({ where: { alarmTime: { not: null }, reportedAt: { gte: alarmSince } } }),
      this.prisma.tahajjudStatus.count({ where: { prayedAt: { gte: new Date(now - PRAYED_WINDOW_MS) } } }),
      // Per city: people up right now and alarms set. The Tahajjud city (from
      // prayer times) wins; the People city is the fallback.
      this.prisma.$queryRaw<{ city: string; country: string | null; awake: bigint; alarms: bigint }[]>`
        SELECT COALESCE(t."city", u."city") AS city, COALESCE(t."country", u."country") AS country,
               COUNT(*) FILTER (WHERE u."id" = ANY(${awakeIds}::uuid[])) AS awake,
               COUNT(*) FILTER (WHERE t."alarmTime" IS NOT NULL AND t."reportedAt" >= ${alarmSince}) AS alarms
        FROM "User" u LEFT JOIN "TahajjudStatus" t ON t."userId" = u."id"
        WHERE (u."id" = ANY(${awakeIds}::uuid[]) OR (t."alarmTime" IS NOT NULL AND t."reportedAt" >= ${alarmSince}))
          AND COALESCE(t."city", u."city") IS NOT NULL
        GROUP BY 1, 2`,
    ]);
    const cities: City[] = cityRows
      .map((r) => ({ city: r.city, country: r.country, awake: Number(r.awake), alarms: Number(r.alarms) }))
      .sort((a, b) => b.awake - a.awake || b.alarms - a.alarms || a.city.localeCompare(b.city))
      .slice(0, TOP_CITIES);
    const result: Community = { awakeNow: awakeIds.length, alarmsTonight, prayedLastNight, cities, day: new Date(now).toISOString().slice(0, 10) };
    await this.redis.set(CACHE_KEY, JSON.stringify(result), 'EX', CACHE_SEC);
    return result;
  }

  /** Friends who have a Tahajjud alarm set, are up now, or prayed in the last day. */
  private async friends(userId: string) {
    const ids = await this.rel.friendIds(userId);
    if (!ids.length) return [];
    const now = Date.now();
    const [rows, awake] = await Promise.all([
      this.prisma.tahajjudStatus.findMany({
        where: {
          userId: { in: ids },
          OR: [{ alarmTime: { not: null }, reportedAt: { gte: new Date(now - ALARM_FRESH_MS) } }, { prayedAt: { gte: new Date(now - 12 * 3_600_000) } }],
        },
        include: { user: { select: { displayName: true, avatarAt: true } } },
      }),
      this.live.members('tahajjud').then((m) => new Set(m)),
    ]);
    const out = rows.map((r) => {
      const isAwake = awake.has(r.userId);
      const prayed = !!r.prayedAt && now - r.prayedAt.getTime() < 12 * 3_600_000;
      const state = isAwake ? 'awake' : prayed ? 'prayed' : 'alarm';
      return { id: r.userId, name: nameOf(r.user.displayName), avatarUrl: avatarUrl(r.userId, r.user.avatarAt), state, alarmTime: r.alarmTime };
    });
    // Also friends who are up right now without reporting an alarm.
    const missing = ids.filter((id) => awake.has(id) && !rows.some((r) => r.userId === id));
    if (missing.length) {
      const users = await this.prisma.user.findMany({ where: { id: { in: missing } }, select: { id: true, displayName: true, avatarAt: true } });
      for (const u of users) out.push({ id: u.id, name: nameOf(u.displayName), avatarUrl: avatarUrl(u.id, u.avatarAt), state: 'awake', alarmTime: null });
    }
    const rank = { awake: 0, prayed: 1, alarm: 2 } as const;
    return out.sort((a, b) => rank[a.state as keyof typeof rank] - rank[b.state as keyof typeof rank] || (a.alarmTime ?? '').localeCompare(b.alarmTime ?? '') || a.name.localeCompare(b.name));
  }

  /** What the Ummah tab shows. The three headline numbers go through displayCount. */
  async summary(userId: string) {
    const [c, friends] = await Promise.all([this.community(), this.friends(userId)]);
    return {
      awakeNow: displayCount(c.awakeNow, 'awakeNow', c.day),
      alarmsTonight: displayCount(c.alarmsTonight, 'alarmsTonight', c.day),
      prayedLastNight: displayCount(c.prayedLastNight, 'prayedLastNight', c.day),
      cities: c.cities,
      friends,
      at: new Date().toISOString(),
    };
  }
}
