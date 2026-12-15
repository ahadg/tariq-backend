import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, HttpAdapterHost } from '@nestjs/core';
import { SentryGlobalFilter, SentryModule } from '@sentry/nestjs/setup';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthModule } from './auth/auth.module';
import { AvatarsModule } from './avatars/avatars.module';
import { BillingModule } from './billing/billing.module';
import { BuddiesModule } from './buddies/buddies.module';
import { ChatModule } from './chat/chat.module';
import { LiveModule } from './live/live.module';
import { SocialModule } from './social/social.module';
import { HealthController } from './health/health.controller';
import { PrismaModule } from './prisma/prisma.module';
import { PushModule } from './push/push.module';
import { RedisModule } from './redis/redis.module';
import { QuranModule } from './quran/quran.module';
import { SyncModule } from './sync/sync.module';
import { TahajjudModule } from './tahajjud/tahajjud.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    SentryModule.forRoot(),
    // 120 requests a minute per IP is far above what the app needs.
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
    ScheduleModule.forRoot(),
    PrismaModule,
    PushModule,
    RedisModule,
    AuthModule,
    AvatarsModule,
    BillingModule,
    SyncModule,
    SocialModule,
    LiveModule,
    BuddiesModule,
    ChatModule,
    UsersModule,
    QuranModule,
    TahajjudModule,
  ],
  controllers: [HealthController],
  providers: [
    // Reports unexpected errors (500s) to Sentry; normal 4xx answers are not sent.
    // Only when Sentry is on (SENTRY_DSN set), so tests run with Nest's own filter.
    ...(process.env.SENTRY_DSN
      ? [{ provide: APP_FILTER, useFactory: (host: HttpAdapterHost) => new SentryGlobalFilter(host.httpAdapter), inject: [HttpAdapterHost] }]
      : []),
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule {}
