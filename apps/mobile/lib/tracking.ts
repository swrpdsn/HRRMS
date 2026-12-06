/**
 * Background location for an open shift.
 *
 * The contract: tracking starts on punch-in and stops on punch-out. There is
 * no code path that starts it otherwise, and the server discards any fix that
 * arrives without an open session, so a bug here cannot become surveillance.
 *
 * Platform realities, stated rather than hidden:
 *  - Android needs a foreground service with a visible notification. That is
 *    required by the OS from API 29 and is also the honest thing to show.
 *  - iOS treats the interval as a floor, not a promise. It coalesces and defers
 *    updates to save battery, so "hourly" means "roughly hourly, sometimes
 *    later". Gaps in the trail are normal and must not be read as absence.
 *  - iOS does not expose a mock-location flag. `mocked` is Android-only.
 */

import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import * as Battery from 'expo-battery';
import AsyncStorage from '@react-native-async-storage/async-storage';

export const SHIFT_TRACKING_TASK = 'hrms-shift-tracking';

const QUEUE_KEY = 'hrms.pingQueue';
const SESSION_KEY = 'hrms.session';
const MAX_QUEUE = 500;

export interface QueuedFix {
  latitude: number;
  longitude: number;
  accuracyM?: number;
  speedMps?: number;
  batteryPct?: number;
  mocked?: boolean;
  capturedAt: string;
}

interface StoredSession {
  sessionId: string;
  intervalMinutes: number;
}

async function readQueue(): Promise<QueuedFix[]> {
  try {
    const raw = await AsyncStorage.getItem(QUEUE_KEY);
    return raw ? (JSON.parse(raw) as QueuedFix[]) : [];
  } catch {
    return [];
  }
}

async function writeQueue(fixes: QueuedFix[]): Promise<void> {
  // Keep the newest if the device has been offline for days. Older fixes are
  // past the server's replay window anyway.
  const trimmed = fixes.slice(-MAX_QUEUE);
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(trimmed)).catch(() => undefined);
}

export async function getStoredSession(): Promise<StoredSession | null> {
  try {
    const raw = await AsyncStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as StoredSession) : null;
  } catch {
    return null;
  }
}

/**
 * The background task. Runs headless, so it must never throw: an unhandled
 * error here gets the task killed by the OS and the trail stops silently.
 */
TaskManager.defineTask(SHIFT_TRACKING_TASK, async ({ data, error }) => {
  if (error) return;

  const session = await getStoredSession();
  if (!session) {
    // No open shift. Stop ourselves rather than collecting anything.
    await stopShiftTracking().catch(() => undefined);
    return;
  }

  const locations = (data as { locations?: Location.LocationObject[] })?.locations ?? [];
  if (locations.length === 0) return;

  let batteryPct: number | undefined;
  try {
    batteryPct = Math.round((await Battery.getBatteryLevelAsync()) * 100);
  } catch {
    batteryPct = undefined;
  }

  const queue = await readQueue();
  for (const loc of locations) {
    queue.push({
      latitude: loc.coords.latitude,
      longitude: loc.coords.longitude,
      accuracyM: loc.coords.accuracy != null ? Math.round(loc.coords.accuracy) : undefined,
      speedMps: loc.coords.speed != null && loc.coords.speed >= 0 ? loc.coords.speed : undefined,
      batteryPct,
      // Android only; undefined on iOS, which is treated as "unknown", not "clean".
      mocked: (loc as { mocked?: boolean }).mocked,
      capturedAt: new Date(loc.timestamp).toISOString(),
    });
  }
  await writeQueue(queue);
});

export interface PermissionOutcome {
  granted: boolean;
  /** 'denied' | 'foreground-only' | 'granted' — foreground-only still allows punching. */
  level: 'denied' | 'foreground-only' | 'granted';
}

/**
 * Asks for foreground first, then background, which is the order both stores
 * expect. Ask for background only after the user has seen why it is needed.
 */
export async function requestTrackingPermissions(): Promise<PermissionOutcome> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') return { granted: false, level: 'denied' };

  const bg = await Location.requestBackgroundPermissionsAsync();
  if (bg.status !== 'granted') return { granted: false, level: 'foreground-only' };

  return { granted: true, level: 'granted' };
}

/** A single fix for a punch. Never cached: a punch must be a fresh reading. */
export async function getCurrentFix(): Promise<QueuedFix> {
  const loc = await Location.getCurrentPositionAsync({
    accuracy: Location.Accuracy.High,
    mayShowUserSettingsDialog: true,
  });

  let batteryPct: number | undefined;
  try {
    batteryPct = Math.round((await Battery.getBatteryLevelAsync()) * 100);
  } catch {
    batteryPct = undefined;
  }

  return {
    latitude: loc.coords.latitude,
    longitude: loc.coords.longitude,
    accuracyM: loc.coords.accuracy != null ? Math.round(loc.coords.accuracy) : undefined,
    batteryPct,
    mocked: (loc as { mocked?: boolean }).mocked,
    capturedAt: new Date(loc.timestamp).toISOString(),
  };
}

export async function startShiftTracking(
  sessionId: string,
  intervalMinutes: number,
): Promise<void> {
  await AsyncStorage.setItem(SESSION_KEY, JSON.stringify({ sessionId, intervalMinutes }));

  const alreadyRunning = await Location.hasStartedLocationUpdatesAsync(SHIFT_TRACKING_TASK);
  if (alreadyRunning) return;

  const intervalMs = Math.max(intervalMinutes, 5) * 60_000;

  await Location.startLocationUpdatesAsync(SHIFT_TRACKING_TASK, {
    // Balanced is accurate to ~100 m and costs a fraction of High in battery.
    // Hourly presence does not need metre-level precision.
    accuracy: Location.Accuracy.Balanced,
    timeInterval: intervalMs,
    distanceInterval: 0,
    // iOS: batch rather than wake the app each time.
    deferredUpdatesInterval: intervalMs,
    pausesUpdatesAutomatically: false,
    activityType: Location.ActivityType.Other,
    showsBackgroundLocationIndicator: true, // iOS: the blue bar stays visible
    foregroundService: {
      notificationTitle: 'Shift in progress',
      notificationBody: 'Your location is recorded until you punch out.',
      notificationColor: '#10202B',
    },
  });
}

export async function stopShiftTracking(): Promise<void> {
  await AsyncStorage.removeItem(SESSION_KEY).catch(() => undefined);
  try {
    if (await Location.hasStartedLocationUpdatesAsync(SHIFT_TRACKING_TASK)) {
      await Location.stopLocationUpdatesAsync(SHIFT_TRACKING_TASK);
    }
  } catch {
    // Already stopped, or the task was never registered. Either is fine.
  }
}

/**
 * Uploads whatever is queued. Called on app foreground, after a punch, and on
 * a timer. Fixes are only dropped from the queue once the server has them, so
 * a failed upload is retried rather than lost.
 */
export async function flushQueue(
  post: (body: { sessionId: string; pings: QueuedFix[] }) => Promise<unknown>,
): Promise<{ sent: number }> {
  const session = await getStoredSession();
  const queue = await readQueue();
  if (!session || queue.length === 0) return { sent: 0 };

  const batch = queue.slice(0, 200);
  try {
    await post({ sessionId: session.sessionId, pings: batch });
  } catch {
    return { sent: 0 }; // keep the queue; try again next time
  }

  await writeQueue(queue.slice(batch.length));
  return { sent: batch.length };
}

/** Called after punch-out so nothing from the last shift lingers on the device. */
export async function clearQueue(): Promise<void> {
  await AsyncStorage.removeItem(QUEUE_KEY).catch(() => undefined);
}
