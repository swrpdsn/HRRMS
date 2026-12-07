import { countLeaveDays } from './leave.util';

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe('countLeaveDays', () => {
  it('counts a single weekday as one day', () => {
    expect(countLeaveDays(d('2026-09-02'), d('2026-09-02'))).toBe(1);
  });

  it('excludes Saturday and Sunday', () => {
    // Mon 31 Aug 2026 to Fri 4 Sep 2026 spans no weekend: 5 days.
    expect(countLeaveDays(d('2026-08-31'), d('2026-09-04'))).toBe(5);
    // Fri 4 Sep to Mon 7 Sep skips the weekend: 2 days.
    expect(countLeaveDays(d('2026-09-04'), d('2026-09-07'))).toBe(2);
  });

  it('returns zero when the range is entirely weekend', () => {
    expect(countLeaveDays(d('2026-09-05'), d('2026-09-06'))).toBe(0);
  });

  it('deducts half a day at each end', () => {
    expect(countLeaveDays(d('2026-09-02'), d('2026-09-04'), { halfDayStart: true })).toBe(2.5);
    expect(
      countLeaveDays(d('2026-09-02'), d('2026-09-04'), { halfDayStart: true, halfDayEnd: true }),
    ).toBe(2);
  });

  it('supports a Friday-Saturday weekend for Gulf-based project sites', () => {
    expect(countLeaveDays(d('2026-09-03'), d('2026-09-06'), { weekendDays: [5, 6] })).toBe(2);
  });

  it('never returns a negative count', () => {
    expect(countLeaveDays(d('2026-09-04'), d('2026-09-04'), { halfDayStart: true, halfDayEnd: true }))
      .toBeGreaterThanOrEqual(0);
  });
});
