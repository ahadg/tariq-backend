import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthModule } from './auth/auth.module';
import { BillingModule } from './billing/billing.module';
import { BuddiesModule } from './buddies/buddies.module';
import { ChatModule } from './chat/chat.module';
import { LiveModule } from './live/live.module';
import { SocialModule } from './social/social.module';
import { HealthController } from './health/health.controller';
import { PrismaModule } from './prisma/prisma.module';
import { PushModule } from './push/push.module';
import { RedisModule } from './redis/redis.module';
import { SyncModule } from './sync/sync.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    // 120 requests a minute per IP is far above what the app needs.
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
    ScheduleModule.forRoot(),
    PrismaModule,
    PushModule,
    RedisModule,
    AuthModule,
    BillingModule,
    SyncModule,
    SocialModule,
    LiveModule,
    BuddiesModule,
    ChatModule,
    UsersModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
