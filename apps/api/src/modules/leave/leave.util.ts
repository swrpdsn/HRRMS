/**
 * Counts leave days between two dates.
 *
 * Weekends are excluded. Holiday calendars and 6-day / rotational week patterns
 * are not modelled yet — see docs/GAPS.md, item "Holiday & shift calendar".
 * Kept as a pure function so payroll and attendance can reuse and test it.
 */
export function countLeaveDays(
  from: Date,
  to: Date,
  options: { halfDayStart?: boolean; halfDayEnd?: boolean; weekendDays?: number[] } = {},
): number {
  const weekend = new Set(options.weekendDays ?? [0, 6]); // Sunday, Saturday
  const cursor = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  const end = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate()));

  let days = 0;
  const working: string[] = [];
  while (cursor <= end) {
    if (!weekend.has(cursor.getUTCDay())) {
      days += 1;
      working.push(cursor.toISOString().slice(0, 10));
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  if (days === 0) return 0;

  const firstWorking = working[0];
  const lastWorking = working[working.length - 1];
  if (options.halfDayStart && firstWorking === from.toISOString().slice(0, 10)) days -= 0.5;
  if (options.halfDayEnd && lastWorking === to.toISOString().slice(0, 10) && days > 0) days -= 0.5;

  return Math.max(days, 0);
}
