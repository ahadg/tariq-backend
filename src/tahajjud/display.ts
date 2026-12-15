// The Ummah tab shows encouraging numbers: a count under DISPLAY_FLOOR is
// shown as a number from 100 to 999 instead, picked from the date and the
// stat's name, so it stays the same all day and doesn't jump on every poll.
// The product owner chose this; real counts at or above the floor are shown as they are.

export const DISPLAY_FLOOR = 100;
const DISPLAY_MAX = 999;

/** Small, stable string hash (FNV-1a, 32 bit). */
function hash(s: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** `real` if it is at least DISPLAY_FLOOR, otherwise a number in 100..999 fixed for `day` + `stat`. */
export function displayCount(real: number, stat: string, day: string) {
  if (real >= DISPLAY_FLOOR) return real;
  return DISPLAY_FLOOR + (hash(`${day}:${stat}`) % (DISPLAY_MAX - DISPLAY_FLOOR + 1));
}
