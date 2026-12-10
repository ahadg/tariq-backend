import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import * as Sentry from '@sentry/nestjs';
import { localDay } from '../common/time';
import { PrismaService } from '../prisma/prisma.service';
import { PushService, type PushMessage } from '../push/push.service';
import { RedisService } from '../redis/redis.service';
import { BuddiesService } from './buddies.service';
import { metric } from '../common/metrics';

/** How often the scheduler runs. A reminder set for 21:32 goes out at the
 *  21:35 run, so it can be up to this many minutes late. */
const EVERY_MINUTES = 5;

/** Every 5 minutes, finds the users whose at-risk or morning time fell in the
 *  last 5 minutes of their local day and who have buddies, and sends those
 *  reminders. Each reminder goes out at most once per user per local day. */
@Injectable()
export class BuddiesScheduler {
  private readonly log = new Logger(BuddiesScheduler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly push: PushService,
    private readonly buddies: BuddiesService,
  ) {}

  @Cron(`0 */${EVERY_MINUTES} * * * *`)
  async tick() {
    // Only one API container runs each slot, if we ever run more than one.
    const slot = new Date().toISOString().slice(0, 16);
    if (!(await this.redis.set(`cron:buddies:${slot}`, '1', 'EX', 10 * 60, 'NX').catch(() => null))) return;
    // Sentry Crons: alerts you if a run fails, takes too long, or doesn't happen.
    await Sentry.withMonitor(
      'buddy-reminders',
      async () => {
        await this.run('atRisk');
        await this.run('morning');
      },
      { schedule: { type: 'crontab', value: `*/${EVERY_MINUTES} * * * *` }, checkinMargin: 2, maxRuntime: 4 },
    ).catch((e: Error) => this.log.error(`buddy reminders failed: ${e.message}`));
  }

  private async run(kind: 'atRisk' | 'morning') {
    const timeCol = kind === 'atRisk' ? '"atRiskTime"' : '"morningTime"';
    const onCol = kind === 'atRisk' ? '"atRisk"' : '"morning"';
    // Users without a settings row use the defaults (21:30 / 08:00, on).
    const def = kind === 'atRisk' ? '21:30' : '08:00';
    // Minutes since local midnight, now and for the chosen time. The time is
    // due if it fell in the last EVERY_MINUTES minutes (wrapping past midnight).
    const users = await this.prisma.$queryRawUnsafe<{ id: string; timezone: string }[]>(`
      WITH t AS (
        SELECT u.id, u.timezone,
          (EXTRACT(HOUR FROM now() AT TIME ZONE u.timezone) * 60 + EXTRACT(MINUTE FROM now() AT TIME ZONE u.timezone))::int AS now_min,
          (split_part(COALESCE(s.${timeCol}, '${def}'), ':', 1)::int * 60 + split_part(COALESCE(s.${timeCol}, '${def}'), ':', 2)::int) AS at_min
        FROM "User" u
        LEFT JOIN "NotificationSettings" s ON s."userId" = u.id
        WHERE COALESCE(s.${onCol}, true)
          AND EXISTS (SELECT 1 FROM "BuddyPair" p WHERE p."userAId" = u.id OR p."userBId" = u.id)
      )
      SELECT id, timezone FROM t WHERE ((now_min - at_min + 1440) % 1440) < ${EVERY_MINUTES}
    `);
    const messages: PushMessage[] = [];
    for (const u of users) {
      // Never twice in one local day, even if a run is retried or the time is changed.
      const once = await this.redis.set(`sent:${kind}:${u.id}:${localDay(u.timezone)}`, '1', 'EX', 2 * 86_400, 'NX').catch(() => 'OK');
      if (!once) continue;
      const m = kind === 'atRisk' ? await this.buddies.atRiskFor(u.id, u.timezone) : await this.buddies.morningFor(u.id, u.timezone);
      if (m) messages.push(m);
    }
    await this.push.send(messages);
    for (const _ of messages) metric(`push.${kind}`);
    if (messages.length) this.log.log(`${kind}: sent ${messages.length}`);
  }
}
