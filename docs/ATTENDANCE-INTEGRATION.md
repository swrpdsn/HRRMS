# Dropping this into the HRMS repo

Six steps. Nothing here is verified against the repo yet — it was written while
the working copy was unavailable, so typecheck before trusting it.

## 1. Schema

Append the models in `api/prisma/schema-additions.prisma` to
`apps/api/prisma/schema.prisma`, and make the two edits marked EDIT at the top
of that file (`Employee.locationTracked` plus relations, `Tenant.trackingPolicy`).

## 2. Migration

Copy `api/prisma/migrations/20261205000000_attendance_geo/` into
`apps/api/prisma/migrations/`, then:

    npx prisma migrate deploy
    npx prisma generate

## 3. Module

Copy `api/src/modules/attendance/` into `apps/api/src/modules/`, then register
it in `apps/api/src/app.module.ts`:

    import { AttendanceModule } from './modules/attendance/attendance.module';
    // ...add AttendanceModule to the imports array

## 4. Seed

Add the new permissions to the role matrix in `apps/api/prisma/seed.ts`:

- `HR_ADMIN` gains `attendance.review`, `attendance.configure`, `location.view`
- `MANAGER` gains `attendance.review` only — not `location.view`
- `EMPLOYEE` gains `attendance.punch`

Seed a `TrackingPolicy` row for the demo tenant and set `geofenceRadiusM`,
`latitude` and `longitude` on the seeded sites, otherwise every punch records a
distance of zero and judges nothing.

## 5. Scheduled jobs

Two jobs need a runner (BullMQ is already a dependency, nothing is queued yet):

- `autoCloseStaleSessions(tenantId)` — every 15 minutes
- `purgeExpiredPings(tenantId)` — daily, off-peak

Until the runner exists, both are callable by hand. Do not ship to a customer
without the purge job: retention that nothing enforces is not retention.

## 6. Verify

    npx tsc --noEmit
    npx jest          # geo.util.spec.ts adds 20 cases

The geofence maths in `geo.util.ts` was verified independently against known
distances (Gateway of India to CST, one degree of latitude, one degree of
longitude at the equator and at 60 degrees north) before the spec was written.

## Mobile app

`mobile/lib/tracking.ts` is the background-location module and is the piece
that could not be written as a web app. It needs an Expo project around it:

    npx create-expo-app@latest hrms-field --template tabs
    npx expo install expo-location expo-task-manager expo-battery \
        @react-native-async-storage/async-storage

`app.json` needs:

    "plugins": [["expo-location", {
      "locationAlwaysAndWhenInUsePermission":
        "Used to record your location while you are punched in to a shift, and never outside it.",
      "isAndroidBackgroundLocationEnabled": true,
      "isAndroidForegroundServiceEnabled": true
    }]]

and for iOS, `UIBackgroundModes: ["location"]`.

Import `./lib/tracking` once at app root so the TaskManager task is registered
before the OS tries to run it headless. Registering it inside a screen
component is the most common way background tracking silently never fires.

Read `docs/LOCATION-TRACKING.md` before configuring this for a client. The
store-submission notes in there matter: both Google and Apple reject background
location without a demonstrable consent flow in the review video.
