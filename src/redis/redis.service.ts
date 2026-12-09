import { Injectable, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { env } from '../config/env';

// Redis holds only data we can rebuild (caches, live counters). If it is
// emptied, nothing a user owns is lost.
@Injectable()
export class RedisService extends Redis implements OnModuleDestroy {
  constructor() {
    super(env.redisUrl, { maxRetriesPerRequest: 2, lazyConnect: false });
  }

  async onModuleDestroy() {
    await this.quit();
  }
}
