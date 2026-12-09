import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { PushService, type PushMessage } from '../push/push.service';
import { RedisService } from '../redis/redis.service';
import { BuddiesService } from './buddies.service';

/** Every minute, finds the users whose local time matches their at-risk or
 *  morning time and who have buddies, and sends those reminders. */
@Injectable()
export class BuddiesScheduler {
  private readonly log = new Logger(BuddiesScheduler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly push: PushService,
    private readonly buddies: BuddiesService,
  ) {}

  @Cron('0 * * * * *')
  async tick() {
    // Only one API container runs each minute, if we ever run more than one.
    const minute = new Date().toISOString().slice(0, 16);
    if (!(await this.redis.set(`cron:buddies:${minute}`, '1', 'EX', 120, 'NX').catch(() => null))) return;
    try {
      await this.run('atRisk');
      await this.run('morning');
    } catch (e) {
      this.log.error(`buddy reminders failed: ${(e as Error).message}`);
    }
  }

  private async run(kind: 'atRisk' | 'morning') {
    const timeCol = kind === 'atRisk' ? '"atRiskTime"' : '"morningTime"';
    const onCol = kind === 'atRisk' ? '"atRisk"' : '"morning"';
    // Users without a settings row use the defaults (21:30 / 08:00, on).
    const def = kind === 'atRisk' ? '21:30' : '08:00';
    const users = await this.prisma.$queryRawUnsafe<{ id: string; timezone: string }[]>(`
      SELECT u.id, u.timezone
      FROM "User" u
      LEFT JOIN "NotificationSettings" s ON s."userId" = u.id
      WHERE COALESCE(s.${onCol}, true)
        AND to_char(now() AT TIME ZONE u.timezone, 'HH24:MI') = COALESCE(s.${timeCol}, '${def}')
        AND EXISTS (SELECT 1 FROM "BuddyPair" p WHERE p."userAId" = u.id OR p."userBId" = u.id)
    `);
    const messages: PushMessage[] = [];
    for (const u of users) {
      const m = kind === 'atRisk' ? await this.buddies.atRiskFor(u.id, u.timezone) : await this.buddies.morningFor(u.id, u.timezone);
      if (m) messages.push(m);
    }
    await this.push.send(messages);
    if (messages.length) this.log.log(`${kind}: sent ${messages.length}`);
  }
}
