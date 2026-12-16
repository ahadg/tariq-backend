import { assertClean, hasBlockedWords } from './word-filter';

describe('word filter', () => {
  it.each([
    'what the fuck', 'FUCKING hell', 'fuuuuck', 'f u c k you', 'f.u.c.k', 'sh1t', 'b!tch', 'you b1tch!', 'ｆｕｃｋ', 'fu​ck',
    'go kill yourself', 'tu chutiya hai', 'madarchod', 'تم گانڈو ہو', 'حَرامي', 'يا شرموطة', 'كس أمك',
  ])('blocks %s', (t) => expect(hasBlockedWords(t)).toBe(true));

  it.each([
    'As-salamu alaykum, see you at the masjid!', 'Greetings from Niger and Nigeria', 'Scunthorpe', 'I passed my class assessment', 'gandum ki roti', 'This is haram, avoid it',
    'Please make du’a for me to leave porn', 'Surah 113, ayah 5', 'Read 3:190–191 at 4:45', 'الحمد لله رب العالمين', 'يا رب اشف أمي', 'رمضان مبارک', 'Shiite and Sunni', 'a b c d', 'Dickens', '',
  ])('allows %s', (t) => expect(hasBlockedWords(t)).toBe(false));

  it('throws a message the app can show', () => {
    expect(() => assertClean('hello', undefined, 'shit')).toThrow(/keep it kind/);
    expect(() => assertClean('hello', null, undefined)).not.toThrow();
  });
});
