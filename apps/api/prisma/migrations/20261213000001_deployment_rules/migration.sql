-- Deployment rules: default week-off day, weekend full house, one roster
-- submission per site per week, and the punch-in selfie.

ALTER TABLE "Employee" ADD COLUMN "defaultWeekOffDay" INTEGER;
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_defaultWeekOffDay_check"
    CHECK ("defaultWeekOffDay" IS NULL OR ("defaultWeekOffDay" BETWEEN 0 AND 6));

ALTER TABLE "SiteRequirement" ADD COLUMN "weekendFullHouse" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "DeploymentPolicy" ADD COLUMN "selfieRequired" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AttendanceSession" ADD COLUMN "punchInSelfiePath" TEXT;

CREATE TABLE "RosterWeek" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenantId" UUID NOT NULL,
    "locationId" UUID NOT NULL,
    "weekStart" DATE NOT NULL,
    "submittedBy" UUID,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RosterWeek_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "RosterWeek_locationId_weekStart_key" ON "RosterWeek"("locationId", "weekStart");
CREATE INDEX "RosterWeek_tenantId_weekStart_idx" ON "RosterWeek"("tenantId", "weekStart");

ALTER TABLE public."RosterWeek" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public."RosterWeek" FROM anon, authenticated;
  END IF;
END $$;

-- Private bucket for punch-in selfies (Supabase only; skipped on plain Postgres).
-- Only the API's service role reads or writes it; viewers get short-lived signed URLs.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'buckets') THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES ('attendance-selfies', 'attendance-selfies', false, 1048576, ARRAY['image/jpeg', 'image/png', 'image/webp'])
    ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;
