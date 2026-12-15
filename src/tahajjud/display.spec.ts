import { DISPLAY_FLOOR, displayCount } from './display';

describe('displayCount', () => {
  it('shows real counts at or above the floor', () => {
    expect(displayCount(100, 'awakeNow', '2026-12-14')).toBe(100);
    expect(displayCount(4321, 'awakeNow', '2026-12-14')).toBe(4321);
  });

  it('shows 100..999 below the floor, the same all day', () => {
    for (const stat of ['awakeNow', 'alarmsTonight', 'prayedLastNight']) {
      for (const real of [0, 1, 57, 99]) {
        const n = displayCount(real, stat, '2026-12-14');
        expect(n).toBeGreaterThanOrEqual(DISPLAY_FLOOR);
        expect(n).toBeLessThanOrEqual(999);
        expect(displayCount(real, stat, '2026-12-14')).toBe(n);
      }
    }
  });

  it('does not change with the real count while it stays under the floor', () => {
    expect(displayCount(3, 'awakeNow', '2026-12-14')).toBe(displayCount(42, 'awakeNow', '2026-12-14'));
  });
});
