-- Attendance sessions, consent-gated background location, retention.

CREATE TYPE "SessionStatus" AS ENUM ('OPEN', 'CLOSED', 'AUTO_CLOSED');
CREATE TYPE "PunchSource" AS ENUM ('MOBILE_APP', 'WEB', 'KIOSK', 'BIOMETRIC', 'MANUAL_HR');
CREATE TYPE "ReviewStatus" AS ENUM ('NONE', 'PENDING', 'APPROVED', 'REJECTED');

ALTER TABLE "Employee" ADD COLUMN "locationTracked" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "TrackingPolicy" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenantId" UUID NOT NULL,
    "pingIntervalMinutes" INTEGER NOT NULL DEFAULT 60,
    "maxSessionHours" INTEGER NOT NULL DEFAULT 16,
    "pingRetentionDays" INTEGER NOT NULL DEFAULT 90,
    "requireConsent" BOOLEAN NOT NULL DEFAULT true,
    "policyVersion" TEXT NOT NULL DEFAULT '1.0',
    "accuracyAllowanceM" INTEGER NOT NULL DEFAULT 100,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TrackingPolicy_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TrackingPolicy_tenantId_key" ON "TrackingPolicy"("tenantId");

CREATE TABLE "TrackingConsent" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenantId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "policyVersion" TEXT NOT NULL,
    "consentedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "ip" TEXT,
    "deviceId" TEXT,
    "userAgent" TEXT,
    CONSTRAINT "TrackingConsent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "TrackingConsent_tenantId_employeeId_policyVersion_idx"
    ON "TrackingConsent"("tenantId", "employeeId", "policyVersion");

CREATE TABLE "AttendanceSession" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenantId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "locationId" UUID,
    "projectCode" TEXT,
    "punchInAt" TIMESTAMP(3) NOT NULL,
    "punchInLat" DECIMAL(10,7) NOT NULL,
    "punchInLng" DECIMAL(10,7) NOT NULL,
    "punchInAccuracyM" INTEGER,
    "punchInDistanceM" INTEGER,
    "punchInWithinFence" BOOLEAN NOT NULL DEFAULT false,
    "punchInBorderline" BOOLEAN NOT NULL DEFAULT false,
    "punchOutAt" TIMESTAMP(3),
    "punchOutLat" DECIMAL(10,7),
    "punchOutLng" DECIMAL(10,7),
    "punchOutAccuracyM" INTEGER,
    "punchOutDistanceM" INTEGER,
    "punchOutWithinFence" BOOLEAN,
    "status" "SessionStatus" NOT NULL DEFAULT 'OPEN',
    "source" "PunchSource" NOT NULL DEFAULT 'MOBILE_APP',
    "deviceId" TEXT,
    "appVersion" TEXT,
    "reviewStatus" "ReviewStatus" NOT NULL DEFAULT 'NONE',
    "reviewedBy" UUID,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "workedMinutes" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AttendanceSession_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AttendanceSession_tenantId_employeeId_punchInAt_idx"
    ON "AttendanceSession"("tenantId", "employeeId", "punchInAt");
CREATE INDEX "AttendanceSession_tenantId_status_idx" ON "AttendanceSession"("tenantId", "status");
CREATE INDEX "AttendanceSession_tenantId_reviewStatus_idx" ON "AttendanceSession"("tenantId", "reviewStatus");

-- Only one open session per employee, enforced by the database rather than by
-- a check in the service, so a double punch-in cannot race through.
CREATE UNIQUE INDEX "AttendanceSession_one_open_per_employee"
    ON "AttendanceSession"("employeeId") WHERE "status" = 'OPEN';

CREATE TABLE "LocationPing" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenantId" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "latitude" DECIMAL(10,7) NOT NULL,
    "longitude" DECIMAL(10,7) NOT NULL,
    "accuracyM" INTEGER,
    "speedMps" DECIMAL(6,2),
    "batteryPct" INTEGER,
    "mocked" BOOLEAN NOT NULL DEFAULT false,
    "withinFence" BOOLEAN,
    "distanceM" INTEGER,
    "deferred" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "LocationPing_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "LocationPing_sessionId_capturedAt_key" ON "LocationPing"("sessionId", "capturedAt");
CREATE INDEX "LocationPing_tenantId_employeeId_capturedAt_idx"
    ON "LocationPing"("tenantId", "employeeId", "capturedAt");
CREATE INDEX "LocationPing_tenantId_capturedAt_idx" ON "LocationPing"("tenantId", "capturedAt");

ALTER TABLE "TrackingPolicy" ADD CONSTRAINT "TrackingPolicy_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TrackingConsent" ADD CONSTRAINT "TrackingConsent_employeeId_fkey"
    FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AttendanceSession" ADD CONSTRAINT "AttendanceSession_employeeId_fkey"
    FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LocationPing" ADD CONSTRAINT "LocationPing_sessionId_fkey"
    FOREIGN KEY ("sessionId") REFERENCES "AttendanceSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Permissions for the new surface. location.view is separate from
-- employee.read so seeing someone's record does not mean replaying their day.
INSERT INTO "Permission" ("id", "key", "module", "description") VALUES
  (gen_random_uuid(), 'attendance.punch', 'attendance', 'Punch in and out'),
  (gen_random_uuid(), 'attendance.review', 'attendance', 'Review flagged punches'),
  (gen_random_uuid(), 'attendance.configure', 'attendance', 'Configure tracking policy and geofences'),
  (gen_random_uuid(), 'location.view', 'attendance', 'View an employee location trail')
ON CONFLICT ("key") DO NOTHING;
