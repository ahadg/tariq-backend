// Which Quran content the server keeps a copy of. Keep these lists in step
// with the app (tariq-app/src/lib/translations.ts and wordByWord.ts).

/** QuranEnc translation keys the app offers. */
export const QURANENC_KEYS = [
  'english_saheeh',
  'urdu_junagarhi',
  'hindi_omari',
  'bengali_rwwad',
  'indonesian_affairs',
  'turkish_rwwad',
  'french_montada',
  'spanish_garcia',
  'german_bubenheim',
  'persian_ih',
  'pashto_rwwad',
  'chinese_makin',
  'malayalam_kunhi',
  'tamil_baqavi',
  'swahili_barawani',
  'somali_yacob',
  'uzbek_mansour',
  'bosnian_mihanovich',
  'albanian_nahi',
] as const;

/** App word-meaning language code → Quran Foundation language name. */
export const WORD_LANGS: Record<string, string> = {
  en: 'english',
  ur: 'urdu',
  hi: 'hindi',
  bn: 'bengali',
  id: 'indonesian',
  tr: 'turkish',
  fa: 'persian',
  ta: 'tamil',
};

export const SURAH_COUNT = 114;
export const AYAH_COUNT = 6236;

export const QURANENC_CREDIT = 'Translation: QuranEnc.com';
export const WORDS_CREDIT = 'Word-by-word meanings: Quran Foundation (quran.com)';
