import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PushService } from '../push/push.service';
import { metric } from '../common/metrics';
import { emitToUser } from '../common/realtime';
import { RelationsService } from './relations.service';
import { avatarUrl } from '../avatars/avatar-url';
import type { LocationDto } from './dto';

const nameOf = (n?: string | null) => n || 'Tariq member';
/** Plain friends (BuddyPair rows) one person can have. */
const MAX_FRIENDS = 500;
/** A location older than this doesn't count for "nearby". */
const LOCATION_DAYS = 30;
/** About 1 km. Exact positions are never stored. */
const round = (deg: number) => Math.round(deg * 100) / 100;

type Row = { id: string; distanceKm?: number | null };

/**
 * Finding people: search by name, suggested companions (same city or
 * country), members nearby, and friend requests ("send salam").
 * Only Tariq Plus members who are discoverable show up, never yourself,
 * and never anyone either side has blocked.
 */
@Injectable()
export class PeopleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rel: RelationsService,
    private readonly push: PushService,
  ) {}

  /** Who can show up for `userId`: other discoverable Plus members, nobody blocked. */
  private visibleTo(userId: string) {
    return Prisma.sql`
      u.id <> ${userId}::uuid
      AND u.discoverable
      AND EXISTS (SELECT 1 FROM "Subscription" s WHERE s."userId" = u.id AND s.active AND (s."expiresAt" IS NULL OR s."expiresAt" > now()))
      AND NOT EXISTS (SELECT 1 FROM "Block" b WHERE (b."blockerId" = ${userId}::uuid AND b."blockedId" = u.id) OR (b."blockerId" = u.id AND b."blockedId" = ${userId}::uuid))`;
  }

  private interestFilter(interest?: string) {
    return interest ? Prisma.sql`AND jsonb_exists(u."publicProfile"->'interests', ${interest})` : Prisma.empty;
  }

  async setLocation(userId: string, dto: LocationDto) {
    const hasPoint = dto.lat != null && dto.lng != null;
    const data: Prisma.UserUpdateInput = {};
    if (dto.city !== undefined) data.city = dto.city?.trim() || null;
    if (dto.country !== undefined) data.country = dto.country?.trim().toUpperCase() || null;
    if (dto.discoverable !== undefined) data.discoverable = dto.discoverable;
    if (dto.lat === null || dto.lng === null) Object.assign(data, { lat: null, lng: null, locatedAt: null });
    else if (hasPoint) Object.assign(data, { lat: round(dto.lat!), lng: round(dto.lng!), locatedAt: new Date() });
    const u = await this.prisma.user.update({ where: { id: userId }, data, select: { city: true, country: true, discoverable: true, lat: true } });
    return { city: u.city, country: u.country, discoverable: u.discoverable, sharesLocation: u.lat !== null };
  }

  /** Name contains `q` (any case). Friends show up even if they aren't discoverable. Uses the pg_trgm index. */
  async search(userId: string, q: string) {
    const term = q.trim();
    if (term.length < 2) throw new BadRequestException('Type at least 2 letters');
    const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const friends = await this.rel.friendIds(userId);
    const rows = await this.prisma.$queryRaw<Row[]>`
      SELECT u.id FROM "User" u
      WHERE u."displayName" ILIKE ${like}
        AND (${this.visibleTo(userId)} OR (u.id = ANY(${friends}::uuid[]) AND u.id <> ${userId}::uuid))
      ORDER BY similarity(u."displayName", ${term}) DESC, u."displayName"
      LIMIT 20`;
    return { people: await this.cards(userId, rows) };
  }

  /** A random handful of members from your city or country (or anywhere), not yet friends. */
  async suggested(userId: string, scope: 'city' | 'country' | 'everywhere' = 'city', interest?: string, limit = 10) {
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { city: true, country: true } });
    if (scope === 'city' && !(me.city && me.country)) return { people: [], needsLocation: true };
    if (scope === 'country' && !me.country) return { people: [], needsLocation: true };
    const where =
      scope === 'city'
        ? Prisma.sql`AND u.country = ${me.country} AND lower(u.city) = lower(${me.city})`
        : scope === 'country'
          ? Prisma.sql`AND u.country = ${me.country}`
          : Prisma.empty;
    const rows = await this.prisma.$queryRaw<Row[]>`
      SELECT u.id FROM "User" u
      WHERE ${this.visibleTo(userId)} ${where} ${this.interestFilter(interest)}
        AND NOT EXISTS (SELECT 1 FROM "BuddyPair" p WHERE (p."userAId" = ${userId}::uuid AND p."userBId" = u.id) OR (p."userBId" = ${userId}::uuid AND p."userAId" = u.id))
      ORDER BY random()
      LIMIT ${Math.min(limit, 30)}`;
    return { people: await this.cards(userId, rows), needsLocation: false };
  }

  /** Members within `radiusKm` of your last location, nearest first. Distances are rough (whole km). */
  async nearby(userId: string, radiusKm = 10, interest?: string, limit = 50) {
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { lat: true, lng: true } });
    if (me.lat === null || me.lng === null) return { people: [], needsLocation: true };
    const r = Math.min(Math.max(radiusKm, 1), 100);
    const dLat = r / 111;
    const rows = await this.prisma.$queryRaw<Row[]>`
      SELECT id, "distanceKm" FROM (
        SELECT u.id, 6371 * 2 * asin(sqrt(
          power(sin(radians(u.lat - ${me.lat}) / 2), 2) +
          cos(radians(${me.lat})) * cos(radians(u.lat)) * power(sin(radians(u.lng - ${me.lng}) / 2), 2)
        )) AS "distanceKm"
        FROM "User" u
        WHERE ${this.visibleTo(userId)} ${this.interestFilter(interest)}
          AND u.lat BETWEEN ${me.lat - dLat} AND ${me.lat + dLat}
          AND u."locatedAt" > now() - make_interval(days => ${LOCATION_DAYS})
      ) x
      WHERE "distanceKm" <= ${r}
      ORDER BY "distanceKm"
      LIMIT ${Math.min(limit, 100)}`;
    return { people: await this.cards(userId, rows), needsLocation: false };
  }

  /** One member's card. Friends always; others only while they're discoverable. */
  async profile(userId: string, id: string) {
    if (id === userId) return (await this.cards(userId, [{ id }]))[0];
    const friend = await this.rel.pair(userId, id);
    const [ok] = friend
      ? [{ id }]
      : await this.prisma.$queryRaw<Row[]>`SELECT u.id FROM "User" u WHERE u.id = ${id}::uuid AND ${this.visibleTo(userId)}`;
    if (!ok || (friend && (await this.rel.isBlocked(userId, id)))) throw new NotFoundException();
    return (await this.cards(userId, [{ id }]))[0];
  }

  // ---- friend requests ("send salam") ----

  /** Sends a request. If they already sent you one, you become friends right away. */
  async sendRequest(userId: string, toId: string) {
    if (toId === userId) throw new BadRequestException("You can't add yourself");
    await this.profile(userId, toId); // must be someone you can see
    if (await this.rel.pair(userId, toId)) return { status: 'friends' as const };
    const theirs = await this.prisma.friendRequest.findUnique({ where: { fromId_toId: { fromId: toId, toId: userId } } });
    if (theirs) {
      await this.accept(userId, theirs.id);
      return { status: 'friends' as const };
    }
    const req = await this.prisma.friendRequest.upsert({ where: { fromId_toId: { fromId: userId, toId } }, create: { fromId: userId, toId }, update: {} });
    emitToUser(toId, 'salam', { requestId: req.id, fromId: userId });
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { displayName: true } });
    await this.push.send([{ userId: toId, title: 'Salam 👋', body: `${nameOf(me.displayName)} sent you salam. Add them as a friend?`, data: { type: 'salam', fromId: userId } }]).catch(() => {});
    metric('friend.request');
    return { status: 'sent' as const, requestId: req.id };
  }

  async requests(userId: string) {
    const [received, sent] = await Promise.all([
      this.prisma.friendRequest.findMany({ where: { toId: userId }, orderBy: { createdAt: 'desc' }, take: 100 }),
      this.prisma.friendRequest.findMany({ where: { fromId: userId }, orderBy: { createdAt: 'desc' }, take: 100 }),
    ]);
    const blocked = new Set(await this.rel.blockedIds(userId));
    const r = received.filter((x) => !blocked.has(x.fromId));
    const s = sent.filter((x) => !blocked.has(x.toId));
    const [rc, sc] = await Promise.all([this.cards(userId, r.map((x) => ({ id: x.fromId }))), this.cards(userId, s.map((x) => ({ id: x.toId })))]);
    return {
      received: r.map((x, i) => ({ id: x.id, createdAt: x.createdAt, person: rc[i] })),
      sent: s.map((x, i) => ({ id: x.id, createdAt: x.createdAt, person: sc[i] })),
    };
  }

  /** Accepting makes you friends: a BuddyPair with no shared deeds yet. */
  async accept(userId: string, requestId: string) {
    const req = await this.prisma.friendRequest.findUnique({ where: { id: requestId } });
    if (!req || req.toId !== userId) throw new NotFoundException();
    if (await this.rel.isBlocked(userId, req.fromId)) throw new NotFoundException();
    const count = await this.prisma.buddyPair.count({ where: { OR: [{ userAId: userId }, { userBId: userId }] } });
    if (count >= MAX_FRIENDS) throw new ForbiddenException(`You can have up to ${MAX_FRIENDS} friends`);
    const [userAId, userBId] = [userId, req.fromId].sort();
    await this.prisma.$transaction([
      this.prisma.buddyPair.upsert({ where: { userAId_userBId: { userAId, userBId } }, create: { userAId, userBId, deeds: [] }, update: {} }),
      this.prisma.friendRequest.deleteMany({ where: { OR: [{ fromId: req.fromId, toId: userId }, { fromId: userId, toId: req.fromId }] } }),
    ]);
    emitToUser(req.fromId, 'friendAccepted', { friendId: userId });
    emitToUser(userId, 'friendAccepted', { friendId: req.fromId });
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { displayName: true } });
    await this.push.send([{ userId: req.fromId, title: 'New friend', body: `${nameOf(me.displayName)} accepted your salam.`, data: { type: 'friendAccepted', friendId: userId } }]).catch(() => {});
    metric('friend.accepted');
    return (await this.cards(userId, [{ id: req.fromId }]))[0];
  }

  /** Decline one you received, or take back one you sent. */
  async removeRequest(userId: string, requestId: string) {
    const { count } = await this.prisma.friendRequest.deleteMany({ where: { id: requestId, OR: [{ toId: userId }, { fromId: userId }] } });
    if (!count) throw new NotFoundException();
  }

  /** Ends a friendship (and any streaks and chat with them). */
  async unfriend(userId: string, friendId: string) {
    const pair = await this.rel.pair(userId, friendId);
    if (!pair) throw new NotFoundException();
    await this.prisma.buddyPair.delete({ where: { id: pair.id } });
  }

  // ---- what the app shows for a person ----

  async cards(userId: string, rows: Row[]) {
    const ids = rows.map((r) => r.id);
    if (!ids.length) return [];
    const [users, friends, requests, online] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true, avatarAt: true, city: true, country: true, publicProfile: true } }),
      this.rel.friendIds(userId),
      this.prisma.friendRequest.findMany({ where: { OR: [{ fromId: userId, toId: { in: ids } }, { toId: userId, fromId: { in: ids } }] } }),
      this.rel.online(ids),
    ]);
    const byId = new Map(users.map((u) => [u.id, u]));
    return rows
      .filter((r) => byId.has(r.id))
      .map((r) => {
        const u = byId.get(r.id)!;
        const p = (u.publicProfile ?? {}) as { status?: string; interests?: string[]; shares?: Record<string, boolean>; stats?: Record<string, number> };
        const sent = requests.find((q) => q.fromId === userId && q.toId === u.id);
        const got = requests.find((q) => q.toId === userId && q.fromId === u.id);
        const showDistance = r.distanceKm != null && p.shares?.distance !== false;
        return {
          id: u.id,
          name: nameOf(u.displayName),
          avatarUrl: avatarUrl(u.id, u.avatarAt),
          city: u.city,
          country: u.country,
          online: online.has(u.id),
          me: u.id === userId,
          isFriend: friends.includes(u.id),
          request: sent ? { id: sent.id, direction: 'sent' as const } : got ? { id: got.id, direction: 'received' as const } : null,
          status: p.status ?? null,
          interests: p.interests ?? [],
          shares: p.shares ?? {},
          stats: p.stats ?? {},
          distanceKm: showDistance ? Math.max(1, Math.round(Number(r.distanceKm))) : null,
        };
      });
  }
}
