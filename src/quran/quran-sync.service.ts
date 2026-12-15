import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import * as Sentry from '@sentry/nestjs';
import { env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { AYAH_COUNT, QURANENC_KEYS, SURAH_COUNT } from './sources';

// Keeps our own copy of the Quran content the app shows, so the app only ever
// talks to this server:
//
// - Word-by-word meanings and the Arabic words come from the Quran Foundation
//   Content Sync API (the only way their terms allow an offline copy). Their
//   terms also say: re-sync at least every 7 days, serve it only inside the
//   app (never as a public data feed), and credit Quran Foundation. The daily
//   job below covers the 7 days, and the endpoints need a signed-in user.
// - Full translations come from QuranEnc.com, whose terms allow republishing
//   unchanged text with credit and the version, kept at the latest version.
//   We check their versions every day and re-download a translation when it changes.

const SYNC_RESOURCES = 'quran_core:1;word_by_word_translations:*';
/** Per environment, so switching QF_ENV starts from a full copy. */
const TOKEN_STATE = `qf.syncToken.${env.qfEnv}`;
const LAST_OK_STATE = 'qf.lastSyncAt';
const BATCH = 5000;

type Row = Record<string, unknown>;
type Mutation = {
  type: string | { name?: string; value?: string };
  resource_group: string;
  resource_id: number;
  record_type?: string | null;
  record_key?: string | null;
  source_record_id?: number | null;
  data?: Row | null;
  snapshot_url?: string | null;
};
type QuranEncSura = { result: { aya: string; translation: string; footnotes?: string | null }[] };
type SyncPage = { sync: { has_more: boolean; next_page_url: string | null; next_sync_token: string | null; mutations: Mutation[] } };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const typeName = (t: Mutation['type']) => (typeof t === 'string' ? t : (t?.name ?? t?.value ?? '')).toUpperCase();

/** A word row from quran_core, or null for anything that isn't a word (ayah-end markers, verses). */
function toWord(r: Row) {
  const recordType = str(r.record_type);
  if (recordType && recordType !== 'word') return null;
  const charType = str(r.char_type_name);
  if (charType && charType !== 'word') return null;
  const [ch, vs] = str(r.verse_key).split(':').map(Number);
  const id = num(r.id);
  const chapter = num(r.chapter_id) || ch;
  const verse = vs || num(r.verse_number);
  const position = num(r.position);
  const textUthmani = str(r.text_uthmani) || str(r.text_qpc_hafs) || str(r.text_imlaei) || str(r.text);
  if (!id || !chapter || !verse || !position || !textUthmani) return null;
  return { id, chapter, verse, position, textUthmani };
}

/** A word_translation row, or null. */
function toMeaning(r: Row, resourceId: number) {
  const recordType = str(r.record_type);
  if (recordType && recordType !== 'word_translation') return null;
  const id = num(r.id);
  const wordId = num(r.word_id);
  if (!id || !wordId) return null;
  return { id, resourceId, wordId, text: str(r.text) };
}

@Injectable()
export class QuranSyncService implements OnApplicationBootstrap {
  private readonly log = new Logger(QuranSyncService.name);
  private token: { value: string; until: number } | null = null;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /** On a fresh server, fill the tables right away instead of waiting for the night. */
  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test') return;
    void (async () => {
      const [words, translations] = await Promise.all([this.prisma.quranWord.count(), this.prisma.quranTranslation.count()]);
      if (words && translations) return;
      // Only one API container runs the first sync. The lock is let go when it ends,
      // so restarting the server (e.g. start:dev reloading) tries again.
      if (!(await this.lock('boot', 30 * 60))) {
        this.log.log('Quran content: first sync already running in another process');
        return;
      }
      try {
        await this.syncAll();
      } finally {
        await this.redis.del('cron:quran:boot').catch(() => 0);
      }
    })().catch((e: Error) => this.log.error(`first Quran content sync failed: ${e.message}`));
  }

  @Cron('0 20 3 * * *') // every day at 03:20 UTC
  async nightly() {
    if (!(await this.lock(new Date().toISOString().slice(0, 10), 23 * 60 * 60))) return;
    await Sentry.withMonitor('quran-content-sync', () => this.syncAll(), {
      schedule: { type: 'crontab', value: '20 3 * * *' },
      checkinMargin: 30,
      maxRuntime: 120,
    }).catch((e: Error) => this.log.error(`Quran content sync failed: ${e.message}`));
  }

  /** Runs both syncs. One failing doesn't stop the other; the error is rethrown at the end. */
  async syncAll() {
    if (this.running) return;
    this.running = true;
    this.log.log(`Quran content sync starting (Quran Foundation: ${env.qfClientId ? env.qfEnv : 'off, no QF_CLIENT_ID'})`);
    try {
      const results = await Promise.allSettled([this.syncQuranFoundation(), this.syncQuranEnc()]);
      const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      if (failed.length) throw new Error(failed.map((f) => (f.reason as Error)?.message ?? String(f.reason)).join('; '));
    } finally {
      this.running = false;
    }
  }

  private async lock(slot: string, seconds: number) {
    return !!(await this.redis.set(`cron:quran:${slot}`, '1', 'EX', seconds, 'NX').catch(() => 'OK'));
  }

  // ---------------------------------------------------------------- Quran Foundation

  private qfBase() {
    return env.qfEnv === 'prelive' ? 'https://apis-prelive.quran.foundation/content' : 'https://apis.quran.foundation/content';
  }

  private async qfToken(): Promise<string> {
    if (this.token && this.token.until > Date.now()) return this.token.value;
    const url = env.qfEnv === 'prelive' ? 'https://prelive-oauth2.quran.foundation/oauth2/token' : 'https://oauth2.quran.foundation/oauth2/token';
    // HTTP Basic with form-encoded id and secret (RFC 6749 2.3.1).
    const basic = Buffer.from(`${encodeURIComponent(env.qfClientId)}:${encodeURIComponent(env.qfClientSecret)}`).toString('base64');
    // Content Sync needs content.sync.read in the token. Ask for it first; if this
    // client doesn't hold it, fall back so the error below names what's missing.
    const scopes = [env.qfScope || 'content content.sync.read', 'content.sync.read', 'content', null];
    for (const scope of scopes) {
      const body = new URLSearchParams({ grant_type: 'client_credentials', ...(scope ? { scope } : {}) });
      let res = await fetch(url, { method: 'POST', headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body });
      if (res.status === 401) {
        // Some clients are set up for the id and secret in the body instead.
        const post = new URLSearchParams({ grant_type: 'client_credentials', client_id: env.qfClientId, client_secret: env.qfClientSecret, ...(scope ? { scope } : {}) });
        res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: post });
      }
      if (res.status === 401) {
        throw new Error(
          `Quran Foundation sign-in failed (401 invalid_client) at ${url}. The client id and secret aren't valid for QF_ENV=${env.qfEnv}: ` +
            `copy both from the ${env.qfEnv === 'prelive' ? 'Prelive' : 'Production'} tab of your app in the Developer Console (the secret is shown once; regenerate it if you don't have it).`,
        );
      }
      if (!res.ok) {
        if (scope) continue;
        throw new Error(`Quran Foundation sign-in failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
      }
      const json = (await res.json()) as { access_token: string; expires_in?: number };
      this.token = { value: json.access_token, until: Date.now() + ((json.expires_in ?? 3600) - 60) * 1000 };
      return json.access_token;
    }
    throw new Error('Quran Foundation sign-in failed');
  }

  /** GET a Quran Foundation path ("/api/v4/...", a "/resources/..." path or a full URL). Retries rate limits. */
  private async qfGet<T>(path: string): Promise<T> {
    const url = /^https?:/.test(path) ? path : path.startsWith('/api/') ? `${this.qfBase()}${path}` : `${this.qfBase()}/api/v4${path}`;
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(url, { headers: { 'x-auth-token': await this.qfToken(), 'x-client-id': env.qfClientId, Accept: 'application/json' } });
      if (res.ok) return (await res.json()) as T;
      if (res.status === 401 && attempt === 1) {
        this.token = null;
        continue;
      }
      if ((res.status === 429 || res.status >= 500) && attempt < 6) {
        const wait = Number(res.headers.get('retry-after')) * 1000 || 2 ** attempt * 1000;
        await sleep(Math.min(wait, 60_000));
        continue;
      }
      const text = (await res.text()).slice(0, 200);
      const hint = text.includes('insufficient_scope')
        ? ` (these ${env.qfEnv} keys don't have the Content Sync permission "content.sync.read": use Production keys from the Developer Console, which include it)`
        : '';
      const err = new Error(`Quran Foundation ${res.status} for ${path}: ${text}${hint}`) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
  }

  async syncQuranFoundation() {
    if (!env.qfClientId || !env.qfClientSecret) {
      this.log.warn('QF_CLIENT_ID / QF_CLIENT_SECRET not set: word-by-word meanings are not synced');
      return;
    }
    if (env.qfEnv === 'prelive') this.log.warn('QF_ENV=prelive: Quran Foundation does not publish quran_core (the Arabic words) in prelive, so word meanings need Production keys');
    const saved = await this.prisma.contentSyncState.findUnique({ where: { name: TOKEN_STATE } });
    try {
      await this.runQfSync(saved?.value ?? null);
    } catch (e) {
      // An expired or unknown sync token: start again from a full copy.
      const status = (e as { status?: number }).status;
      if (!saved || (status !== 400 && status !== 404 && status !== 410)) throw e;
      this.log.warn(`Quran Foundation sync token rejected (${status}); bootstrapping again`);
      await this.runQfSync(null);
    }
    await this.setState(LAST_OK_STATE, new Date().toISOString());
  }

  private async runQfSync(syncToken: string | null) {
    const q = new URLSearchParams({ resources: SYNC_RESOURCES, per_page: '100', ...(syncToken ? { sync_token: syncToken } : { bootstrap: 'true' }) });
    let next: string | null = `/resources/sync?${q}`;
    let applied = 0;
    const seen = new Set<string>(); // on a full copy: every resource it contains
    while (next) {
      const page: SyncPage = await this.qfGet<SyncPage>(next);
      for (const m of page.sync.mutations) {
        await this.applyMutation(m);
        if (typeName(m.type) === 'RESOURCE_CREATE') seen.add(`${m.resource_group}:${m.resource_id}`);
        applied++;
      }
      if (page.sync.has_more && page.sync.next_page_url) next = page.sync.next_page_url;
      else {
        if (page.sync.next_sync_token) await this.setState(TOKEN_STATE, page.sync.next_sync_token);
        next = null;
      }
    }
    // A full copy replaces everything: drop resources it no longer has (e.g. left
    // over from another QF_ENV).
    if (!syncToken && seen.size) {
      const stale = (await this.prisma.quranResource.findMany()).filter((r) => !seen.has(`${r.group}:${r.resourceId}`));
      for (const r of stale) {
        if (r.group === 'quran_core') await this.prisma.quranWord.deleteMany();
        else await this.prisma.quranWordMeaning.deleteMany({ where: { resourceId: r.resourceId } });
        await this.prisma.quranResource.delete({ where: { group_resourceId: { group: r.group, resourceId: r.resourceId } } });
      }
      if (stale.length) this.log.log(`Removed ${stale.length} resource(s) the full copy no longer has`);
    }
    this.log.log(`Quran Foundation sync: ${applied} change(s)`);
    if (!(await this.prisma.quranWord.count())) this.log.warn('No Arabic words (quran_core) on the server yet, so word-by-word stays unavailable in the app');
  }

  private async applyMutation(m: Mutation) {
    const group = m.resource_group;
    if (group !== 'quran_core' && group !== 'word_by_word_translations') return;
    const type = typeName(m.type);
    if (type === 'RESOURCE_CREATE' || type === 'RESOURCE_INVALIDATE') {
      await this.replaceResource(group, m.resource_id, m.snapshot_url ?? `/resources/snapshots/${group}/${m.resource_id}`);
    } else if (type === 'RESOURCE_DELETE') {
      if (group === 'quran_core') await this.prisma.quranWord.deleteMany();
      else await this.prisma.quranWordMeaning.deleteMany({ where: { resourceId: m.resource_id } });
      await this.prisma.quranResource.deleteMany({ where: { group, resourceId: m.resource_id } });
    } else if (type === 'ROW_CREATE' || type === 'ROW_UPDATE') {
      const row = { record_type: m.record_type, ...(m.data ?? {}) };
      if (group === 'quran_core') {
        const w = toWord(row);
        if (w) await this.prisma.quranWord.upsert({ where: { id: w.id }, create: w, update: w });
      } else {
        const w = toMeaning(row, m.resource_id);
        if (w) await this.prisma.quranWordMeaning.upsert({ where: { id: w.id }, create: w, update: w });
      }
    } else if (type === 'ROW_DELETE') {
      const id = num(m.record_key) || num(m.source_record_id);
      if (!id) return;
      if (group === 'quran_core' && (!m.record_type || m.record_type === 'word')) await this.prisma.quranWord.deleteMany({ where: { id } });
      if (group === 'word_by_word_translations') await this.prisma.quranWordMeaning.deleteMany({ where: { id } });
    }
    // RESOURCE_UPDATE only changes metadata we don't keep.
  }

  /** Downloads a full copy of one resource and swaps it in, all at once. */
  private async replaceResource(group: string, resourceId: number, snapshotUrl: string) {
    const records: Row[] = [];
    let next: string | null = snapshotUrl;
    while (next) {
      const page: { records?: Row[]; has_more?: boolean; next_page_url?: string | null; pagination?: { next_page_url?: string | null } } = await this.qfGet(next);
      for (const r of page.records ?? []) records.push(r.data && typeof r.data === 'object' ? { record_type: r.record_type, ...(r.data as Row) } : r);
      next = page.next_page_url ?? page.pagination?.next_page_url ?? null;
    }
    if (group === 'quran_core') {
      const words = records.map(toWord).filter((w): w is NonNullable<ReturnType<typeof toWord>> => !!w);
      if (env.qfEnv === 'production' && words.length < 70_000) throw new Error(`quran_core snapshot has only ${words.length} words; keeping the old copy`);
      await this.prisma.$transaction(
        async (tx) => {
          await tx.quranWord.deleteMany();
          for (let i = 0; i < words.length; i += BATCH) await tx.quranWord.createMany({ data: words.slice(i, i + BATCH) });
          await tx.quranResource.upsert({ where: { group_resourceId: { group, resourceId } }, create: { group, resourceId, rows: words.length }, update: { rows: words.length, syncedAt: new Date() } });
        },
        { timeout: 10 * 60_000 },
      );
      this.log.log(`quran_core:${resourceId}: ${words.length} words`);
    } else {
      const meanings = records.map((r) => toMeaning(r, resourceId)).filter((w): w is NonNullable<ReturnType<typeof toMeaning>> => !!w);
      const language = records.map((r) => str(r.language_name).toLowerCase()).find(Boolean) || null;
      await this.prisma.$transaction(
        async (tx) => {
          await tx.quranWordMeaning.deleteMany({ where: { resourceId } });
          for (let i = 0; i < meanings.length; i += BATCH) await tx.quranWordMeaning.createMany({ data: meanings.slice(i, i + BATCH), skipDuplicates: true });
          await tx.quranResource.upsert({
            where: { group_resourceId: { group, resourceId } },
            create: { group, resourceId, language, rows: meanings.length },
            update: { language, rows: meanings.length, syncedAt: new Date() },
          });
        },
        { timeout: 10 * 60_000 },
      );
      this.log.log(`word_by_word_translations:${resourceId} (${language ?? '?'}): ${meanings.length} meanings`);
    }
  }

  private setState(name: string, value: string) {
    return this.prisma.contentSyncState.upsert({ where: { name }, create: { name, value }, update: { value } });
  }

  // ---------------------------------------------------------------- QuranEnc

  async syncQuranEnc() {
    const res = await fetch('https://quranenc.com/api/v1/translations/list');
    if (!res.ok) throw new Error(`QuranEnc list failed (${res.status})`);
    const { translations } = (await res.json()) as { translations: { key: string; version: string; last_update: number; title?: string }[] };
    let updated = 0;
    for (const key of QURANENC_KEYS) {
      const info = translations.find((t) => t.key === key);
      if (!info) {
        this.log.warn(`QuranEnc no longer lists ${key}; keeping our copy`);
        continue;
      }
      const have = await this.prisma.quranTranslation.findUnique({ where: { key } });
      if (have?.version === info.version && (await this.prisma.quranTranslationAyah.count({ where: { key } })) === AYAH_COUNT) continue;
      await this.downloadTranslation(key, info.version, Number(info.last_update) || 0, info.title ?? null);
      updated++;
    }
    this.log.log(`QuranEnc sync: ${updated} translation(s) updated`);
  }

  private async downloadTranslation(key: string, version: string, lastUpdate: number, title: string | null) {
    const rows: { key: string; surah: number; ayah: number; text: string; footnotes: string | null }[] = [];
    for (let surah = 1; surah <= SURAH_COUNT; surah++) {
      let json: QuranEncSura | null = null;
      for (let attempt = 1; !json; attempt++) {
        const res = await fetch(`https://quranenc.com/api/v1/translation/sura/${key}/${surah}`);
        if (res.ok) json = (await res.json()) as QuranEncSura;
        else if (attempt < 5 && (res.status === 429 || res.status >= 500)) await sleep(2 ** attempt * 1000);
        else throw new Error(`QuranEnc ${key} surah ${surah} failed (${res.status})`);
      }
      for (const r of (json as QuranEncSura).result) rows.push({ key, surah, ayah: Number(r.aya), text: r.translation, footnotes: r.footnotes || null });
      await sleep(150); // be gentle with their server
    }
    if (rows.length !== AYAH_COUNT) throw new Error(`QuranEnc ${key} gave ${rows.length} ayat, expected ${AYAH_COUNT}; keeping the old copy`);
    await this.prisma.$transaction(
      async (tx) => {
        await tx.quranTranslationAyah.deleteMany({ where: { key } });
        for (let i = 0; i < rows.length; i += BATCH) await tx.quranTranslationAyah.createMany({ data: rows.slice(i, i + BATCH) });
        await tx.quranTranslation.upsert({ where: { key }, create: { key, version, lastUpdate, title }, update: { version, lastUpdate, title, syncedAt: new Date() } });
      },
      { timeout: 5 * 60_000 },
    );
    this.log.log(`QuranEnc ${key} ${version}: ${rows.length} ayat`);
  }
}
