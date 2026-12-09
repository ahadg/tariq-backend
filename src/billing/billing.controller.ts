import { Body, Controller, Headers, HttpCode, Post, UnauthorizedException, UseGuards } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { timingSafeEqual } from 'node:crypto';
import { env } from '../config/env';
import { JwtGuard, UserId } from '../auth/jwt.guard';
import { EntitlementService, type RevenueCatEvent } from './entitlement.service';

const same = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

@Controller('billing')
export class BillingController {
  constructor(private readonly entitlements: EntitlementService) {}

  /** RevenueCat → server. Set the same secret as the webhook's Authorization header in RevenueCat. */
  @Post('revenuecat')
  @HttpCode(200)
  @SkipThrottle()
  async webhook(@Headers('authorization') auth: string | undefined, @Body() body: { event?: RevenueCatEvent }) {
    const secret = env.revenueCatWebhookSecret;
    const given = (auth ?? '').replace(/^Bearer\s+/i, '');
    if (!secret || !same(given, secret)) throw new UnauthorizedException();
    if (body?.event?.type) await this.entitlements.applyEvent(body.event);
    return { ok: true };
  }

  /** App → server right after a purchase or restore. */
  @Post('refresh')
  @HttpCode(200)
  @UseGuards(JwtGuard)
  refresh(@UserId() userId: string) {
    return this.entitlements.refreshFromRevenueCat(userId);
  }
}
