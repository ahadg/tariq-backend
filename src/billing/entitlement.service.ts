import { Injectable, Logger } from '@nestjs/common';
import { env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { metric } from '../common/metrics';

export type PlusStatus = { active: boolean; expiresAt: string | null };

const CACHE_TTL = 300; // seconds
const cacheKey = (userId: string) => `plus:${userId}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// RevenueCat event types after which the person has Plus (until expiresAt).
const GRANTS = new Set([
  'INITIAL_PURCHASE', 'RENEWAL', 'UNCANCELLATION', 'PRODUCT_CHANGE', 'NON_RENEWING_PURCHASE',
  'SUBSCRIPTION_EXTENDED', 'TEMPORARY_ENTITLEMENT_GRANT', 'CANCELLATION', 'BILLING_ISSUE',
]);

export type RevenueCatEvent = {
  id?: string;
  type: string;
  app_user_id?: string;
  original_app_user_id?: string;
  aliases?: string[];
  transferred_from?: string[];
  transferred_to?: string[];
  entitlement_ids?: string[] | null;
  product_id?: string;
  store?: string;
  expiration_at_ms?: number | null;
};

/** Who has Tariq Plus. Postgres is the record; Redis caches the answer for 5 minutes. */
@Injectable()
export class EntitlementService {
  private readonly log = new Logger(EntitlementService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async status(userId: string): Promise<PlusStatus> {
    const cached = await this.redis.get(cacheKey(userId)).catch(() => null);
    if (cached) return JSON.parse(cached);
    const sub = await this.prisma.subscription.findUnique({ where: { userId } });
    const active = !!sub?.active && (sub.expiresAt === null || sub.expiresAt > new Date());
    const status: PlusStatus = { active, expiresAt: sub?.expiresAt?.toISOString() ?? null };
    await this.redis.set(cacheKey(userId), JSON.stringify(status), 'EX', CACHE_TTL).catch(() => {});
    return status;
  }

  async isPlus(userId: string) {
    return (await this.status(userId)).active;
  }

  /** Applies a RevenueCat webhook. The app must call Purchases.logIn(userId)
   *  with our user id, so app_user_id is one of our users. */
  async applyEvent(e: RevenueCatEvent) {
    if (e.entitlement_ids && !e.entitlement_ids.includes(env.plusEntitlement)) return;

    if (e.type === 'TRANSFER') {
      for (const id of [...(e.transferred_from ?? []), ...(e.transferred_to ?? [])]) {
        if (UUID.test(id)) await this.refreshFromRevenueCat(id);
      }
      return;
    }

    const ids = [e.app_user_id, e.original_app_user_id, ...(e.aliases ?? [])].filter((x): x is string => !!x && UUID.test(x));
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true } });
    if (!users.length) {
      this.log.warn(`RevenueCat ${e.type} for unknown user ${e.app_user_id}`);
      return;
    }

    const active = e.type === 'EXPIRATION' ? false : GRANTS.has(e.type) ? true : undefined;
    if (active === undefined) return; // e.g. TEST, SUBSCRIBER_ALIAS: nothing to change
    const expiresAt = e.expiration_at_ms ? new Date(e.expiration_at_ms) : null;
    metric('billing.event', { type: e.type });
    for (const { id } of users) {
      await this.save(id, { active, expiresAt, productId: e.product_id ?? null, store: e.store ?? null, lastEvent: e.type });
    }
  }

  /** Asks RevenueCat directly. The app calls this right after a purchase so
   *  Plus works at once, without waiting for the webhook. */
  async refreshFromRevenueCat(userId: string): Promise<PlusStatus> {
    if (!env.revenueCatApiKey) return this.status(userId);
    const res = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(userId)}`, {
      headers: { Authorization: `Bearer ${env.revenueCatApiKey}` },
    });
    if (!res.ok) {
      this.log.warn(`RevenueCat lookup failed for ${userId}: ${res.status}`);
      return this.status(userId);
    }
    const body = (await res.json()) as {
      subscriber?: { entitlements?: Record<string, { expires_date: string | null; product_identifier?: string }> };
    };
    const ent = body.subscriber?.entitlements?.[env.plusEntitlement];
    const expiresAt = ent?.expires_date ? new Date(ent.expires_date) : null;
    const active = !!ent && (expiresAt === null || expiresAt > new Date());
    await this.save(userId, { active, expiresAt: ent ? expiresAt : null, productId: ent?.product_identifier ?? null, store: null, lastEvent: 'API_REFRESH' });
    return this.status(userId);
  }

  /** Dev only (ALLOW_DEV_LOGIN): Plus that never expires, for testing without a store purchase. */
  /** Dev login only. true gives Plus that never expires; false takes a dev
   *  grant away again (a real subscription is never touched). */
  async setDevPlus(userId: string, on: boolean) {
    if (!env.allowDevLogin) return;
    if (on) return this.save(userId, { active: true, expiresAt: null, productId: 'dev', store: 'DEV', lastEvent: 'DEV_GRANT' });
    const sub = await this.prisma.subscription.findUnique({ where: { userId }, select: { store: true } });
    if (sub?.store === 'DEV') await this.save(userId, { active: false, expiresAt: null, productId: 'dev', store: 'DEV', lastEvent: 'DEV_REVOKE' });
  }

  private async save(userId: string, data: { active: boolean; expiresAt: Date | null; productId: string | null; store: string | null; lastEvent: string }) {
    await this.prisma.subscription.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    await this.redis.del(cacheKey(userId)).catch(() => {});
  }
}
