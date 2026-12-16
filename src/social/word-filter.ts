// Stops abusive words in anything other members can read: names, statuses, posts,
// comments and chat messages (Apple guideline 1.2 asks for a filter like this).
// Whole words only, so ordinary words that contain one of these are fine.
// Words people may need in an honest post (e.g. asking for du'a to leave an
// addiction) are left out on purpose. Add or remove words here only.
import { BadRequestException } from '@nestjs/common';

/** Blocked as they are. */
const WORDS = [
  // English
  'shit', 'shitty', 'bullshit', 'dick', 'dickhead', 'pussy', 'slut', 'sluts', 'whore', 'whores', 'nigga', 'niggas', 'fag', 'fags', 'retard', 'retarded', 'kys',
  // Urdu and Hindi in Latin letters
  'gandu', 'gaandu', 'gaand', 'randi', 'harami', 'haramzada', 'haramzadi', 'haramkhor', 'lauda', 'lawda',
  // Urdu
  'گانڈو', 'رنڈی', 'حرامی', 'حرامزادہ', 'حرامزادے', 'چوتیا', 'چوتیے', 'مادرچود', 'بہنچود', 'بھوسڑی',
  // Arabic
  'شرموطة', 'شرموط', 'قحبة', 'منيوك', 'خنيث',
];

/** Blocked with any ending ("...ing", "...er"). Only words nothing innocent starts with. */
const STEMS = ['fuck', 'motherfuck', 'bitch', 'asshole', 'cunt', 'nigger', 'faggot', 'chutiy', 'madarchod', 'maderchod', 'behenchod', 'bhenchod', 'benchod', 'bhosdi', 'bhosri'];

const PHRASES = ['kill yourself', 'kill your self', 'كس امك', 'ابن الكلب', 'بہن چود', 'مادر چود'];

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };

/** Lower case, no accents, vowel marks or hidden characters, one spelling per Arabic letter. */
const plain = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[\p{M}ـ​-‏⁠﻿]/gu, '')
    .toLowerCase()
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک');

const words = (s: string) => s.split(/[^\p{L}\p{N}]+/u).filter(Boolean);

const WORD_SET = new Set(WORDS.map(plain));
const STEM_LIST = STEMS.map(plain);
const PHRASE_LIST = PHRASES.map((p) => ` ${words(plain(p)).join(' ')} `);

/** "f u c k" becomes one word. */
function joinSpelledOut(list: string[]) {
  const out: string[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length >= 3) out.push(run.join(''));
    run = [];
  };
  for (const w of list) {
    if ([...w].length === 1) run.push(w);
    else flush();
  }
  flush();
  return out;
}

/** True when the text has a word other members shouldn't have to read. */
export function hasBlockedWords(text: string): boolean {
  const base = plain(text);
  // "sh1t", "b!tch": a digit or sign inside a word counts as the letter it looks like.
  const unmasked = base.replace(/[\p{L}\p{N}@$!]+/gu, (w) =>
    /\p{L}/u.test(w) ? w.replace(/!+$/, '').replace(/[013457@$!]/g, (c) => LEET[c]) : w,
  );
  for (const version of [base, unmasked]) {
    const list = words(version);
    for (const w of [...list, ...joinSpelledOut(list)]) {
      // "fuuuuck": long runs of a letter count as one letter, or two.
      for (const v of new Set([w, w.replace(/(.)\1{2,}/gu, '$1'), w.replace(/(.)\1{2,}/gu, '$1$1')])) {
        if (WORD_SET.has(v) || STEM_LIST.some((s) => v.startsWith(s))) return true;
      }
    }
    const line = ` ${list.join(' ')} `;
    if (PHRASE_LIST.some((p) => line.includes(p))) return true;
  }
  return false;
}

/** 400 with a message the app shows as it is. */
export function assertClean(...texts: (string | null | undefined)[]) {
  if (texts.some((t) => t && hasBlockedWords(t))) {
    throw new BadRequestException({ code: 'WORDS_NOT_ALLOWED', message: 'Please keep it kind: some of these words aren’t allowed on Tariq.' });
  }
}
