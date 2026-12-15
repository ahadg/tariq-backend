import { Injectable } from '@nestjs/common';
import { RedisService } from '../redis/redis.service';

export const ACTIVITIES = ['prayer', 'quran', 'tasbih', 'azkar', 'tahajjud'] as const;
export const WINDOW_MS = 3 * 60_000; // counted as "doing it now" for 3 minutes after the last heartbeat
const CACHE_KEY = 'live:summary';
const MOMENTS_KEY = 'live:moments';

const MOMENT_TEXT: Record<string, string> = {
  prayer: 'Someone just prayed all five',
  tahajjud: 'Someone just prayed Tahajjud',
  tasbih: 'Someone just finished their tasbih',
  quran: 'Someone just read Quran',
  azkar: 'Someone just finished their azkar',
};

/** "1,284 reciting azkar" counts and anonymous moments. All in Redis: nothing
 *  here is kept, and no names are ever attached. */
@Injectable()
export class LiveService {
  constructor(private readonly redis: RedisService) {}

  /** +1 when someone starts (or switches to) an activity, -1 when they leave it.
   *  Each activity is a Redis sorted set of user ids scored by their last beat,
   *  so a phone that dies without saying goodbye drops out after WINDOW_MS
   *  instead of leaving the count stuck one too high. */
  async heartbeat(userId: string, activity: string, active = true) {
    let changed = 0;
    for (const a of ACTIVITIES) if (a !== activity || !active) changed += await this.redis.zrem(`live:${a}`, userId);
    if (active) changed += await this.redis.zadd(`live:${activity}`, Date.now(), userId); // 1 only when newly added
    // Someone joined or left: drop the 10-second cache so the next GET /live shows it.
    if (changed) await this.redis.del(CACHE_KEY);
  }

  async moment(activity: string) {
    const text = MOMENT_TEXT[activity];
    if (!text) return;
    await this.redis.multi().lpush(MOMENTS_KEY, JSON.stringify({ activity, text, at: new Date().toISOString() })).ltrim(MOMENTS_KEY, 0, 49).exec();
  }

  /** Ids of the users doing `activity` right now (beat within WINDOW_MS). */
  async members(activity: (typeof ACTIVITIES)[number]) {
    return this.redis.zrangebyscore(`live:${activity}`, Date.now() - WINDOW_MS, '+inf');
  }

  /** Cached for 10 seconds, so any number of phones can ask. */
  async summary() {
    const cached = await this.redis.get(CACHE_KEY);
    if (cached) return JSON.parse(cached);
    const cutoff = Date.now() - WINDOW_MS;
    const counts: Record<string, number> = {};
    for (const a of ACTIVITIES) {
      await this.redis.zremrangebyscore(`live:${a}`, 0, cutoff);
      counts[a] = await this.redis.zcard(`live:${a}`);
    }
    const moments = (await this.redis.lrange(MOMENTS_KEY, 0, 19)).map((m) => JSON.parse(m));
    const result = { counts, moments, at: new Date().toISOString() };
    await this.redis.set(CACHE_KEY, JSON.stringify(result), 'EX', 10);
    return result;
  }
}
