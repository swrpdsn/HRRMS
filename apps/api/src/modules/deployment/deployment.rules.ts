/**
 * Pure rules for the daily deployment view. No database access here, so the
 * rules that decide pay-affecting statuses can be tested on their own.
 */

export type DayStatusKey =
  | 'PRESENT'
  | 'HALF_DAY'
  | 'LEAVE'
  | 'WEEK_OFF'
  | 'ABSENT'
  | 'NOT_REPORTED';

export const DAY_STATUSES: DayStatusKey[] = [
  'PRESENT',
  'HALF_DAY',
  'LEAVE',
  'WEEK_OFF',
  'ABSENT',
  'NOT_REPORTED',
];

export interface DayInputs {
  /** Punched in on this date before the cutoff. */
  punched: boolean;
  /** Site lead's mark, if any. */
  mark?: 'PRESENT' | 'ABSENT' | 'HALF_DAY' | null;
  /**
   * The tenant lets site leads vouch for presence. Then a lead's present or
   * half-day mark counts as much as a punch does.
   */
  leadVouches?: boolean;
  /** An approved leave request covers this date. */
  onLeave: boolean;
  /** Rostered week-off on this date. */
  weekOff: boolean;
}

export interface DayResolution {
  status: DayStatusKey;
  /** Worked on a rostered week-off: earns one compensatory day. */
  workedOnWeekOff: boolean;
}

/**
 * First matching rule wins ("on site" = punched, or vouched for by the lead
 * when the tenant allows it):
 *  1. on site + half-day mark  -> HALF_DAY
 *  2. on site                  -> PRESENT (on a week-off, earns comp-off)
 *  3. approved leave           -> LEAVE
 *  4. rostered week-off        -> WEEK_OFF
 *  5. absent mark              -> ABSENT
 *  6. anything else            -> NOT_REPORTED
 *
 * Where leads do not vouch, a present or half-day mark without a punch
 * makes no one present: it stays NOT_REPORTED so the gap is visible.
 */
export function resolveDay(input: DayInputs): DayResolution {
  const vouched = !!input.leadVouches && (input.mark === 'PRESENT' || input.mark === 'HALF_DAY');
  if (input.punched || vouched) {
    if (input.mark === 'HALF_DAY') return { status: 'HALF_DAY', workedOnWeekOff: false };
    return { status: 'PRESENT', workedOnWeekOff: input.weekOff };
  }
  if (input.onLeave) return { status: 'LEAVE', workedOnWeekOff: false };
  if (input.weekOff) return { status: 'WEEK_OFF', workedOnWeekOff: false };
  if (input.mark === 'ABSENT') return { status: 'ABSENT', workedOnWeekOff: false };
  return { status: 'NOT_REPORTED', workedOnWeekOff: false };
}

export type StatusCounts = Record<DayStatusKey, number> & { deployed: number };

export function emptyCounts(): StatusCounts {
  return { deployed: 0, PRESENT: 0, HALF_DAY: 0, LEAVE: 0, WEEK_OFF: 0, ABSENT: 0, NOT_REPORTED: 0 };
}

export function countStatuses(statuses: DayStatusKey[]): StatusCounts {
  const counts = emptyCounts();
  for (const s of statuses) {
    counts[s] += 1;
    counts.deployed += 1;
  }
  return counts;
}

/** People physically on site: present plus half-day. */
export function onSite(counts: StatusCounts): number {
  return counts.PRESENT + counts.HALF_DAY;
}

// ---------------------------------------------------------------- dates

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function assertDate(value: string): string {
  if (!DATE_RE.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw new Error(`Not a date: ${value}`);
  }
  return value;
}

/** Offset of a time zone from UTC at an instant, in minutes (IST = +330). */
export function tzOffsetMinutes(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60_000);
}

/** The UTC instant of a local wall-clock time on a local date. */
export function zonedInstant(date: string, hhmm: string, timeZone: string): Date {
  assertDate(date);
  const m = TIME_RE.exec(hhmm);
  if (!m) throw new Error(`Not a time: ${hhmm}`);
  const naive = new Date(`${date}T${hhmm}:00Z`);
  // Two passes handle a DST change between the naive guess and the answer.
  let guess = new Date(naive.getTime() - tzOffsetMinutes(naive, timeZone) * 60_000);
  guess = new Date(naive.getTime() - tzOffsetMinutes(guess, timeZone) * 60_000);
  return guess;
}

/** The local calendar date (YYYY-MM-DD) of an instant. */
export function localDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${assertDate(date)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Monday of the week containing the date. */
export function weekStart(date: string): string {
  const d = new Date(`${assertDate(date)}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  return addDays(date, -dow);
}

/** A @db.Date column value for a YYYY-MM-DD string. */
export function dbDate(date: string): Date {
  return new Date(`${assertDate(date)}T00:00:00Z`);
}

export function fromDbDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------- weeks

/** 0 = Monday ... 6 = Sunday. */
export function weekdayIndex(date: string): number {
  return (new Date(`${assertDate(date)}T00:00:00Z`).getUTCDay() + 6) % 7;
}

export const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function isWeekend(date: string): boolean {
  return weekdayIndex(date) >= 5;
}

/**
 * How many must be on site on a date. At a full-house site that is everyone
 * deployed on Saturday and Sunday; otherwise the site's daily minimum.
 */
export function requiredOnSite(date: string, deployed: number, minOnSite: number, weekendFullHouse: boolean): number {
  return weekendFullHouse && isWeekend(date) ? deployed : minOnSite;
}

/**
 * Is this person off on this date? Once a site lead has set the week's
 * roster, only the roster counts. Until then the person's usual week-off day
 * applies, except on a full-house weekend.
 */
export function isWeekOff(input: {
  date: string;
  rosterSet: boolean;
  rostered: boolean;
  defaultDay: number | null;
  weekendFullHouse: boolean;
}): boolean {
  if (input.rosterSet) return input.rostered;
  if (input.defaultDay === null) return false;
  if (input.weekendFullHouse && isWeekend(input.date)) return false;
  return input.defaultDay === weekdayIndex(input.date);
}

// ---------------------------------------------------------------- roster

/**
 * Days in a proposed week-off roster where too few people would be on site.
 * `offByDate` maps a date to how many are rostered off that day.
 */
export function rosterShortfalls(
  dates: string[],
  deployed: number,
  minOnSite: number,
  weekendFullHouse: boolean,
  offByDate: Map<string, number>,
): Array<{ date: string; onSite: number; minOnSite: number }> {
  const short: Array<{ date: string; onSite: number; minOnSite: number }> = [];
  for (const date of dates) {
    const need = requiredOnSite(date, deployed, minOnSite, weekendFullHouse);
    if (need <= 0) continue;
    const available = deployed - (offByDate.get(date) ?? 0);
    if (available < need) short.push({ date, onSite: available, minOnSite: need });
  }
  return short;
}

/**
 * Length of the current run of unpaid days (ABSENT or NOT_REPORTED) ending
 * on the last entry. Week-offs and leave neither break nor extend a run:
 * someone off on Sunday who missed Saturday and Monday has missed two days.
 */
export function absenceStreak(statusesOldestFirst: DayStatusKey[]): number {
  let streak = 0;
  for (let i = statusesOldestFirst.length - 1; i >= 0; i--) {
    const s = statusesOldestFirst[i];
    if (s === 'ABSENT' || s === 'NOT_REPORTED') streak += 1;
    else if (s === 'WEEK_OFF' || s === 'LEAVE') continue;
    else break;
  }
  return streak;
}
