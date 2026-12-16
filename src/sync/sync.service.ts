import { BadRequestException, Injectable, PayloadTooLargeException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { SyncPushItem } from './dto';
import { metric } from '../common/metrics';

export const MAX_KEYS_PER_USER = 64;
export const MAX_ITEM_BYTES = 512 * 1024;
/** Only a person's progress is backed up: things that would hurt to lose.
 *  Settings, reminders, downloads and other device-only data stay on the phone.
 *  To back up a new key, add it here. */
export const SYNCED_KEYS = new Set([
  'tariq.goals.v1', // goals and their daily log
  'tariq.hifz.v1', // memorised and revised ayahs
  'tariq.devotion.v1', // Quran last read, bookmarks, Khatam plan, Quran days
  'tariq.khatam.v1', // completed Khatams
  'tariq.prayers.v1', // prayer history
  'tariq.ramadan.v1', // Noor (the Ramadan app): fasts, Taraweeh, qada fasts, zakat al-fitr
  'tariq.tahajjud.v1', // Tahajjud nights
  'tariq.jannah.v1', // Gates of Jannah log
  'tariq.darajat.v1', // Darajat log
  'tariq.tasbih.v1', // tasbih total
]);

export type SyncItemOut = { key: string; version: number; data: unknown; updatedAt: string };

@Injectable()
export class SyncService {
  constructor(private readonly prisma: PrismaService) {}

  /** Everything changed after `since` (or everything). Keep `serverTime` and send it as `since` next time. */
  async pull(userId: string, since?: string) {
    const serverTime = new Date().toISOString();
    const rows = await this.prisma.syncItem.findMany({
      where: { userId, ...(since ? { updatedAt: { gt: new Date(since) } } : {}) },
      orderBy: { key: 'asc' },
    });
    return { serverTime, items: rows.map(out) };
  }

  /** Saves each item if nobody changed it since `baseVersion`. Otherwise the
   *  item comes back in `conflicts` with the server's copy, for the app to
   *  merge and push again with the new version. */
  async push(userId: string, items: SyncPushItem[]) {
    const keys = new Set<string>();
    for (const it of items) {
      if (!SYNCED_KEYS.has(it.key)) throw new BadRequestException(`${it.key} stays on the device and isn't synced`);
      if (keys.has(it.key)) throw new BadRequestException(`${it.key} appears twice`);
      keys.add(it.key);
      if (Buffer.byteLength(JSON.stringify(it.data)) > MAX_ITEM_BYTES) throw new PayloadTooLargeException(`${it.key} is too large`);
    }

    const saved: { key: string; version: number }[] = [];
    const conflicts: SyncItemOut[] = [];
    for (const it of items) {
      const data = it.data as Prisma.InputJsonValue;
      if (it.baseVersion === 0) {
        const count = await this.prisma.syncItem.count({ where: { userId } });
        if (count >= MAX_KEYS_PER_USER) throw new BadRequestException('Too many synced keys');
        try {
          await this.prisma.syncItem.create({ data: { userId, key: it.key, data, version: 1 } });
          saved.push({ key: it.key, version: 1 });
          continue;
        } catch (e) {
          if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
        }
      } else {
        const { count } = await this.prisma.syncItem.updateMany({
          where: { userId, key: it.key, version: it.baseVersion },
          data: { data, version: { increment: 1 } },
        });
        if (count === 1) {
          saved.push({ key: it.key, version: it.baseVersion + 1 });
          continue;
        }
      }
      const current = await this.prisma.syncItem.findUnique({ where: { userId_key: { userId, key: it.key } } });
      if (current) conflicts.push(out(current));
      else conflicts.push({ key: it.key, version: 0, data: null, updatedAt: new Date(0).toISOString() });
    }
    if (saved.length) metric('sync.saved');
    if (conflicts.length) metric('sync.conflict');
    return { saved, conflicts };
  }
}

const out = (r: { key: string; version: number; data: unknown; updatedAt: Date }): SyncItemOut => ({
  key: r.key,
  version: r.version,
  data: r.data,
  updatedAt: r.updatedAt.toISOString(),
});
