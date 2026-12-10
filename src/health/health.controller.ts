import { Controller, Get, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { env } from '../config/env';
import { SkipThrottle } from '@nestjs/throttler';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

@Controller('health')
@SkipThrottle()
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /** Used by Docker and uptime checks. */
  @Get()
  async check() {
    const [db, cache] = await Promise.all([
      this.prisma.$queryRaw`SELECT 1`.then(() => 'up', () => 'down'),
      this.redis.ping().then(() => 'up', () => 'down'),
    ]);
    if (db !== 'up') throw new ServiceUnavailableException({ db, redis: cache });
    return { status: 'ok', db, redis: cache };
  }

  /** Dev only (ALLOW_DEV_LOGIN): throws on purpose to check Sentry receives errors. */
  @Get('debug-sentry')
  debugSentry() {
    if (!env.allowDevLogin) throw new NotFoundException();
    throw new Error('Tariq backend: test error for Sentry');
  }
}
