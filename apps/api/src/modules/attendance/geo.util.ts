/**
 * Geofence maths. Pure functions, no database, so they can be tested directly
 * and reused by payroll when it needs to know whether a punch was on site.
 */

const EARTH_RADIUS_M = 6_371_008.8; // IUGG mean radius

export interface Point {
  latitude: number;
  longitude: number;
}

export interface FenceVerdict {
  distanceM: number;
  /** Inside the fence once GPS error is allowed for. */
  within: boolean;
  /** Inside only because of the accuracy allowance — worth a human look. */
  borderline: boolean;
}

const toRad = (deg: number): number => (deg * Math.PI) / 180;

/**
 * Great-circle distance in metres. Haversine is accurate to ~0.5% and is the
 * right tool at site scale; anything more precise is false confidence given
 * that a phone's own fix is good to perhaps 10-50 m near steel and at sea.
 */
export function distanceMetres(a: Point, b: Point): number {
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);

  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;

  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function isValidPoint(p: Point): boolean {
  return (
    Number.isFinite(p.latitude) &&
    Number.isFinite(p.longitude) &&
    Math.abs(p.latitude) <= 90 &&
    Math.abs(p.longitude) <= 180 &&
    // 0,0 is in the Gulf of Guinea. It is always a broken fix, never a site.
    !(p.latitude === 0 && p.longitude === 0)
  );
}

/**
 * Judges a fix against a site fence.
 *
 * The reported accuracy radius is added to the fence before rejecting anyone,
 * because a fix that says "within 60 m of here" cannot prove someone is outside
 * a 100 m fence. Erring this way marks a few off-site punches as borderline;
 * erring the other way marks present people absent, which is the failure that
 * costs someone a day's pay. `accuracyAllowanceM` caps the benefit of the doubt
 * so a deliberately vague fix cannot pass from any distance.
 */
export function evaluateFence(
  fix: Point & { accuracyM?: number | null },
  site: Point & { geofenceRadiusM?: number | null },
  accuracyAllowanceM = 100,
): FenceVerdict {
  const distanceM = Math.round(distanceMetres(fix, site));
  const radius = site.geofenceRadiusM ?? 0;

  if (radius <= 0) {
    // No fence configured for this site: record the distance, judge nothing.
    return { distanceM, within: true, borderline: false };
  }

  const allowance = Math.min(Math.max(fix.accuracyM ?? 0, 0), accuracyAllowanceM);

  return {
    distanceM,
    within: distanceM <= radius + allowance,
    borderline: distanceM > radius && distanceM <= radius + allowance,
  };
}

/**
 * A fix is rejected outright only when it is unusable or forged. Android
 * reports mock providers; iOS does not expose this, so `mocked` is advisory
 * and absence of the flag proves nothing. See docs/LOCATION-TRACKING.md.
 */
export function rejectReason(fix: {
  latitude: number;
  longitude: number;
  accuracyM?: number | null;
  mocked?: boolean | null;
  capturedAt: Date;
  now?: Date;
}): string | null {
  if (!isValidPoint(fix)) return 'INVALID_COORDINATES';
  if (fix.mocked === true) return 'MOCK_LOCATION';
  if ((fix.accuracyM ?? 0) > 1000) return 'ACCURACY_TOO_LOW';

  const now = fix.now ?? new Date();
  if (fix.capturedAt.getTime() > now.getTime() + 5 * 60_000) return 'TIMESTAMP_IN_FUTURE';
  if (fix.capturedAt.getTime() < now.getTime() - 7 * 86_400_000) return 'TIMESTAMP_TOO_OLD';

  return null;
}
