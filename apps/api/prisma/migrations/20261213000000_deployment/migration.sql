-- Deployment: site headcount, site leads, week-off roster, site-lead marks and
-- the daily frozen snapshot. See docs/DEPLOYMENT.md.

CREATE TYPE "DayMarkType" AS ENUM ('ABSENT', 'HALF_DAY');
CREATE TYPE "DayStatus" AS ENUM ('PRESENT', 'HALF_DAY', 'LEAVE', 'WEEK_OFF', 'ABSENT', 'NOT_REPORTED');

CREATE TABLE "DeploymentPolicy" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenantId" UUID NOT NULL,
    "cutoffTime" TEXT NOT NULL DEFAULT '12:30',
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "abscondStreakDays" INTEGER NOT NULL DEFAULT 3,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DeploymentPolicy_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DeploymentPolicy_tenantId_key" ON "DeploymentPolicy"("tenantId");

CREATE TABLE "SiteRequirement" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenantId" UUID NOT NULL,
    "locationId" UUID NOT NULL,
    "requiredHeadcount" INTEGER NOT NULL,
    "minOnSite" INTEGER NOT NULL DEFAULT 0,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" UUID,
    CONSTRAINT "SiteRequirement_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SiteRequirement_tenantId_locationId_effectiveFrom_idx"
    ON "SiteRequirement"("tenantId", "locationId", "effectiveFrom");

CREATE TABLE "SiteLead" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenantId" UUID NOT NULL,
    "locationId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SiteLead_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SiteLead_tenantId_employeeId_idx" ON "SiteLead"("tenantId", "employeeId");
CREATE INDEX "SiteLead_tenantId_locationId_idx" ON "SiteLead"("tenantId", "locationId");

CREATE TABLE "WeekOff" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenantId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "locationId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" UUID,
    CONSTRAINT "WeekOff_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WeekOff_employeeId_date_key" ON "WeekOff"("employeeId", "date");
CREATE INDEX "WeekOff_tenantId_locationId_date_idx" ON "WeekOff"("tenantId", "locationId", "date");

CREATE TABLE "DayMark" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenantId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "locationId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "mark" "DayMarkType" NOT NULL,
    "reason" TEXT,
    "markedBy" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DayMark_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DayMark_employeeId_date_key" ON "DayMark"("employeeId", "date");
CREATE INDEX "DayMark_tenantId_locationId_date_idx" ON "DayMark"("tenantId", "locationId", "date");

CREATE TABLE "DaySnapshot" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenantId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "locationId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "status" "DayStatus" NOT NULL,
    "workedOnWeekOff" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "frozenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "correctedBy" UUID,
    "correctedAt" TIMESTAMP(3),
    CONSTRAINT "DaySnapshot_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DaySnapshot_employeeId_date_key" ON "DaySnapshot"("employeeId", "date");
CREATE INDEX "DaySnapshot_tenantId_date_idx" ON "DaySnapshot"("tenantId", "date");
CREATE INDEX "DaySnapshot_tenantId_locationId_date_idx" ON "DaySnapshot"("tenantId", "locationId", "date");

ALTER TABLE "DeploymentPolicy" ADD CONSTRAINT "DeploymentPolicy_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SiteRequirement" ADD CONSTRAINT "SiteRequirement_locationId_fkey"
    FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SiteLead" ADD CONSTRAINT "SiteLead_locationId_fkey"
    FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SiteLead" ADD CONSTRAINT "SiteLead_employeeId_fkey"
    FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WeekOff" ADD CONSTRAINT "WeekOff_employeeId_fkey"
    FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DayMark" ADD CONSTRAINT "DayMark_employeeId_fkey"
    FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DaySnapshot" ADD CONSTRAINT "DaySnapshot_employeeId_fkey"
    FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Same lockdown as every other table: no PostgREST access, RLS on with no policies.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['DeploymentPolicy','SiteRequirement','SiteLead','WeekOff','DayMark','DaySnapshot']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    END IF;
  END LOOP;
END $$;
