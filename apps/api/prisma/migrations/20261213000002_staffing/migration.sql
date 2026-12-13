-- Staffing: the fields the client mastersheet keeps, and presence marked by site leads.

ALTER TABLE "Employee" ADD COLUMN "altMobile" TEXT;
ALTER TABLE "Employee" ADD COLUMN "emergencyContact" TEXT;
ALTER TABLE "Employee" ADD COLUMN "monthlyCtc" INTEGER;
ALTER TABLE "Employee" ADD COLUMN "kycStatus" TEXT;
ALTER TABLE "Employee" ADD COLUMN "exitReason" TEXT;
ALTER TABLE "Employee" ADD COLUMN "absconded" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Location" ADD COLUMN "mallName" TEXT;
ALTER TABLE "Location" ADD COLUMN "statusNote" TEXT;

ALTER TYPE "DayMarkType" ADD VALUE IF NOT EXISTS 'PRESENT' BEFORE 'ABSENT';

ALTER TABLE "DeploymentPolicy" ADD COLUMN "leadMarksPresence" BOOLEAN NOT NULL DEFAULT true;
