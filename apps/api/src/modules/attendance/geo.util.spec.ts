import { distanceMetres, evaluateFence, isValidPoint, rejectReason } from './geo.util';

const HAZIRA = { latitude: 21.11, longitude: 72.65, geofenceRadiusM: 150 };

describe('distanceMetres', () => {
  it('matches a known city distance (Gateway of India to CST, ~1.98 km)', () => {
    const d = distanceMetres({ latitude: 18.922, longitude: 72.8347 }, { latitude: 18.9398, longitude: 72.8355 });
    expect(d).toBeGreaterThan(1900);
    expect(d).toBeLessThan(2050);
  });

  it('gives ~111.2 km for one degree of latitude', () => {
    expect(distanceMetres({ latitude: 0, longitude: 0 }, { latitude: 1, longitude: 0 })).toBeCloseTo(111195, -2);
  });

  it('halves a degree of longitude at 60 degrees north', () => {
    expect(distanceMetres({ latitude: 60, longitude: 0 }, { latitude: 60, longitude: 1 })).toBeCloseTo(55597, -2);
  });

  it('is zero for identical points', () => {
    expect(distanceMetres(HAZIRA, HAZIRA)).toBe(0);
  });
});

describe('evaluateFence', () => {
  it('accepts a fix inside the fence without flagging it', () => {
    const v = evaluateFence({ latitude: 21.1105, longitude: 72.6502, accuracyM: 12 }, HAZIRA);
    expect(v.within).toBe(true);
    expect(v.borderline).toBe(false);
  });

  it('gives the benefit of the doubt to a vague fix just outside, but flags it', () => {
    const v = evaluateFence({ latitude: 21.1118, longitude: 72.65, accuracyM: 60 }, HAZIRA);
    expect(v.within).toBe(true);
    expect(v.borderline).toBe(true);
  });

  it('rejects the same spot when the fix is sharp', () => {
    expect(evaluateFence({ latitude: 21.1118, longitude: 72.65, accuracyM: 5 }, HAZIRA).within).toBe(false);
  });

  it('caps the allowance so a deliberately vague fix cannot pass from anywhere', () => {
    const v = evaluateFence({ latitude: 21.5, longitude: 72.65, accuracyM: 50_000 }, HAZIRA);
    expect(v.within).toBe(false);
  });

  it('judges nothing when the site has no fence configured', () => {
    const v = evaluateFence({ latitude: 21.9, longitude: 72.9, accuracyM: 10 }, { ...HAZIRA, geofenceRadiusM: null });
    expect(v.within).toBe(true);
    expect(v.distanceM).toBeGreaterThan(0);
  });
});

describe('isValidPoint', () => {
  it('rejects null island, which is always a broken fix', () => {
    expect(isValidPoint({ latitude: 0, longitude: 0 })).toBe(false);
  });

  it('rejects out-of-range coordinates', () => {
    expect(isValidPoint({ latitude: 91, longitude: 0 })).toBe(false);
    expect(isValidPoint({ latitude: 0, longitude: 181 })).toBe(false);
    expect(isValidPoint({ latitude: NaN, longitude: 10 })).toBe(false);
  });

  it('accepts a real site', () => {
    expect(isValidPoint(HAZIRA)).toBe(true);
  });
});

describe('rejectReason', () => {
  const now = new Date('2026-12-05T10:00:00.000Z');
  const base = { latitude: 21.11, longitude: 72.65, accuracyM: 20, capturedAt: now, now };

  it('accepts a normal fix', () => {
    expect(rejectReason(base)).toBeNull();
  });

  it('rejects a mocked fix', () => {
    expect(rejectReason({ ...base, mocked: true })).toBe('MOCK_LOCATION');
  });

  it('rejects a fix too vague to mean anything', () => {
    expect(rejectReason({ ...base, accuracyM: 5000 })).toBe('ACCURACY_TOO_LOW');
  });

  it('rejects a timestamp from the future', () => {
    expect(rejectReason({ ...base, capturedAt: new Date('2026-12-05T11:00:00.000Z') })).toBe('TIMESTAMP_IN_FUTURE');
  });

  it('accepts a backdated fix inside the offline replay window', () => {
    expect(rejectReason({ ...base, capturedAt: new Date('2026-12-03T10:00:00.000Z') })).toBeNull();
  });

  it('rejects a replay older than the queue window', () => {
    expect(rejectReason({ ...base, capturedAt: new Date('2026-11-01T10:00:00.000Z') })).toBe('TIMESTAMP_TOO_OLD');
  });
});
