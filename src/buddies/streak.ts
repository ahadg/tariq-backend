import { addDays } from '../common/time';

/** A day counts when both buddies did the deed. The streak is still alive
 *  today if it reached yesterday, even before either of them has done it. */
export function streakOf(a: Set<string>, b: Set<string>, today: string) {
  const both = new Set([...a].filter((d) => b.has(d)));
  let day = both.has(today) ? today : addDays(today, -1);
  let current = 0;
  while (both.has(day)) {
    current++;
    day = addDays(day, -1);
  }
  let best = 0;
  let run = 0;
  let prev = '';
  for (const d of [...both].sort()) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  return { current, best };
}
