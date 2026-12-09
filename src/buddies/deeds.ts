export const DEEDS = ['prayer', 'tahajjud', 'tasbih', 'quran', 'azkar'] as const;
export type Deed = (typeof DEEDS)[number];

/** Words used in notifications: "Zayd finished tasbih today." */
export const DEED_DONE: Record<Deed, string> = {
  prayer: 'prayed all five',
  tahajjud: 'prayed Tahajjud',
  tasbih: 'finished tasbih',
  quran: 'read Quran',
  azkar: 'finished azkar',
};
export const DEED_NAME: Record<Deed, string> = {
  prayer: 'prayer',
  tahajjud: 'Tahajjud',
  tasbih: 'tasbih',
  quran: 'Quran',
  azkar: 'azkar',
};
