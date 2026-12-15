// Runs the Quran content sync once, in the terminal, and prints what the
// database has afterwards. The API doesn't need to be running.
//
//   npm run quran:sync             both syncs
//   npm run quran:sync -- qf       only Quran Foundation (word meanings)
//   npm run quran:sync -- quranenc only QuranEnc (translations)
import 'reflect-metadata';
import { PrismaService } from '../prisma/prisma.service';
import type { RedisService } from '../redis/redis.service';
import { QuranService } from './quran.service';
import { QuranSyncService } from './quran-sync.service';

async function main() {
  const prisma = new PrismaService();
  // The sync only uses Redis for its cron lock, which a one-off run doesn't need.
  const noRedis = { set: async () => 'OK', del: async () => 0 } as unknown as RedisService;
  const sync = new QuranSyncService(prisma, noRedis);
  const only = process.argv[2];
  try {
    if (only === 'qf') await sync.syncQuranFoundation();
    else if (only === 'quranenc') await sync.syncQuranEnc();
    else await sync.syncAll();
  } finally {
    const status = await new QuranService(prisma).status().catch(() => null);
    if (status) console.log(JSON.stringify(status, null, 2));
    await prisma.$disconnect();
  }
}

main().catch((e: Error) => {
  console.error(`\nQuran content sync failed: ${e.message}`);
  process.exit(1);
});
