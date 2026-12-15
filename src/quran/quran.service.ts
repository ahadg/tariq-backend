import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { QURANENC_CREDIT, QURANENC_KEYS, WORD_LANGS, WORDS_CREDIT } from './sources';

export type Word = { ar: string; meaning: string };

@Injectable()
export class QuranService {
  constructor(private readonly prisma: PrismaService) {}

  /** The word-by-word resource for a language: the most complete one, English if none. */
  private async resourceFor(lang: string) {
    const pick = (language: string) =>
      this.prisma.quranResource.findFirst({ where: { group: 'word_by_word_translations', language }, orderBy: [{ rows: 'desc' }, { resourceId: 'asc' }] });
    const want = WORD_LANGS[lang] ?? 'english';
    const r = await pick(want);
    if (r) return { lang: lang in WORD_LANGS ? lang : 'en', resource: r };
    const en = await pick('english');
    return en ? { lang: 'en', resource: en } : null;
  }

  /** Every ayah of a surah as its words with their meanings (index = ayah − 1). */
  async words(surah: number, lang: string) {
    const found = await this.resourceFor(lang);
    const words = await this.prisma.quranWord.findMany({ where: { chapter: surah }, orderBy: [{ verse: 'asc' }, { position: 'asc' }] });
    if (!found || !words.length) throw new ServiceUnavailableException('Word meanings are not on the server yet');
    const meanings = await this.prisma.quranWordMeaning.findMany({
      where: { resourceId: found.resource.resourceId, wordId: { in: words.map((w) => w.id) } },
      select: { wordId: true, text: true },
    });
    const byWord = new Map(meanings.map((m) => [m.wordId, m.text]));
    const ayahs: Word[][] = [];
    for (const w of words) (ayahs[w.verse - 1] ??= []).push({ ar: w.textUthmani, meaning: byWord.get(w.id) ?? '' });
    return { surah, lang: found.lang, syncedAt: found.resource.syncedAt, credit: WORDS_CREDIT, ayahs };
  }

  /** A QuranEnc translation of one surah, unchanged (index = ayah − 1). */
  async translation(key: string, surah: number) {
    if (!(QURANENC_KEYS as readonly string[]).includes(key)) throw new NotFoundException('Unknown translation');
    const t = await this.prisma.quranTranslation.findUnique({ where: { key } });
    if (!t) throw new ServiceUnavailableException('This translation is not on the server yet');
    const rows = await this.prisma.quranTranslationAyah.findMany({ where: { key, surah }, orderBy: { ayah: 'asc' }, select: { ayah: true, text: true } });
    const ayahs: string[] = [];
    for (const r of rows) ayahs[r.ayah - 1] = r.text;
    return { key, surah, version: t.version, title: t.title, credit: `${QURANENC_CREDIT}, version ${t.version}`, ayahs };
  }

  /** What the server has, for checking a deploy. */
  async status() {
    const [words, resources, translations, state] = await Promise.all([
      this.prisma.quranWord.count(),
      this.prisma.quranResource.findMany({ where: { group: 'word_by_word_translations' }, orderBy: { resourceId: 'asc' } }),
      this.prisma.quranTranslation.findMany({ orderBy: { key: 'asc' } }),
      this.prisma.contentSyncState.findUnique({ where: { name: 'qf.lastSyncAt' } }),
    ]);
    return {
      words,
      wordMeanings: resources.map((r) => ({ resourceId: r.resourceId, language: r.language, rows: r.rows, syncedAt: r.syncedAt })),
      quranFoundationLastSync: state?.value ?? null,
      translations: translations.map((t) => ({ key: t.key, version: t.version, syncedAt: t.syncedAt })),
    };
  }
}
