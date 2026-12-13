import {
  absenceStreak,
  addDays,
  countStatuses,
  localDate,
  onSite,
  resolveDay,
  rosterShortfalls,
  weekStart,
  zonedInstant,
} from './deployment.rules';

describe('resolveDay', () => {
  const base = { punched: false, mark: null, onLeave: false, weekOff: false };

  it('a punch makes someone present', () => {
    expect(resolveDay({ ...base, punched: true })).toEqual({ status: 'PRESENT', workedOnWeekOff: false });
  });

  it('a punch on a week-off is present and earns comp-off', () => {
    expect(resolveDay({ ...base, punched: true, weekOff: true })).toEqual({
      status: 'PRESENT',
      workedOnWeekOff: true,
    });
  });

  it('a punch wins over approved leave', () => {
    expect(resolveDay({ ...base, punched: true, onLeave: true }).status).toBe('PRESENT');
  });

  it('half-day needs a punch', () => {
    expect(resolveDay({ ...base, punched: true, mark: 'HALF_DAY' }).status).toBe('HALF_DAY');
    expect(resolveDay({ ...base, mark: 'HALF_DAY' }).status).toBe('NOT_REPORTED');
  });

  it('leave comes before week-off, week-off before an absent mark', () => {
    expect(resolveDay({ ...base, onLeave: true, weekOff: true }).status).toBe('LEAVE');
    expect(resolveDay({ ...base, weekOff: true, mark: 'ABSENT' }).status).toBe('WEEK_OFF');
    expect(resolveDay({ ...base, mark: 'ABSENT' }).status).toBe('ABSENT');
  });

  it('nothing at all is not reported', () => {
    expect(resolveDay(base).status).toBe('NOT_REPORTED');
  });
});

describe('counts', () => {
  it('counts each bucket and the total', () => {
    const c = countStatuses(['PRESENT', 'PRESENT', 'HALF_DAY', 'WEEK_OFF', 'NOT_REPORTED']);
    expect(c.deployed).toBe(5);
    expect(c.PRESENT).toBe(2);
    expect(onSite(c)).toBe(3);
  });
});

describe('dates', () => {
  it('12:30 IST is 07:00 UTC', () => {
    expect(zonedInstant('2026-12-13', '12:30', 'Asia/Kolkata').toISOString()).toBe('2026-12-13T07:00:00.000Z');
  });

  it('an instant just after midnight IST belongs to the IST date', () => {
    expect(localDate(new Date('2026-12-12T18:45:00Z'), 'Asia/Kolkata')).toBe('2026-12-13');
  });

  it('weeks start on Monday', () => {
    expect(weekStart('2026-12-13')).toBe('2026-12-07'); // a Sunday
    expect(weekStart('2026-12-14')).toBe('2026-12-14');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('rosterShortfalls', () => {
  it('flags days below the minimum on site', () => {
    const off = new Map([['2026-12-14', 4], ['2026-12-15', 1]]);
    expect(rosterShortfalls(['2026-12-14', '2026-12-15'], 10, 7, off)).toEqual([
      { date: '2026-12-14', onSite: 6, minOnSite: 7 },
    ]);
  });

  it('no minimum, no check', () => {
    expect(rosterShortfalls(['2026-12-14'], 1, 0, new Map([['2026-12-14', 1]]))).toEqual([]);
  });
});

describe('absenceStreak', () => {
  it('counts unpaid days at the end, skipping week-offs and leave', () => {
    expect(absenceStreak(['PRESENT', 'ABSENT', 'WEEK_OFF', 'NOT_REPORTED', 'ABSENT'])).toBe(3);
  });

  it('a present day ends the run', () => {
    expect(absenceStreak(['ABSENT', 'ABSENT', 'PRESENT'])).toBe(0);
  });
});
