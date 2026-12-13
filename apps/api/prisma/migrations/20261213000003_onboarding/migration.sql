-- Onboarding: joining links, the documents uploaded through them, and
-- encrypted salary accounts.

CREATE TYPE "InviteStatus" AS ENUM ('SENT', 'VERIFIED', 'SUBMITTED', 'RETURNED', 'APPROVED', 'REVOKED');

CREATE TABLE "OnboardingInvite" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenantId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mobile" TEXT NOT NULL,
    "locationId" UUID,
    "designationId" UUID,
    "expectedJoining" DATE,
    "monthlyCtc" INTEGER,
    "status" "InviteStatus" NOT NULL DEFAULT 'SENT',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "codeHash" TEXT,
    "codeExpiresAt" TIMESTAMP(3),
    "codeAttempts" INTEGER NOT NULL DEFAULT 0,
    "codesSent" INTEGER NOT NULL DEFAULT 0,
    "sessionHash" TEXT,
    "sessionExpiresAt" TIMESTAMP(3),
    "data" JSONB,
    "submittedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "reviewedBy" UUID,
    "reviewedAt" TIMESTAMP(3),
    "employeeId" UUID,
    "createdBy" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "OnboardingInvite_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "OnboardingInvite_tokenHash_key" ON "OnboardingInvite"("tokenHash");
CREATE INDEX "OnboardingInvite_tenantId_status_idx" ON "OnboardingInvite"("tenantId", "status");

CREATE TABLE "OnboardingDocument" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenantId" UUID NOT NULL,
    "inviteId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "storagePath" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OnboardingDocument_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "OnboardingDocument_tenantId_inviteId_idx" ON "OnboardingDocument"("tenantId", "inviteId");
ALTER TABLE "OnboardingDocument" ADD CONSTRAINT "OnboardingDocument_inviteId_fkey"
    FOREIGN KEY ("inviteId") REFERENCES "OnboardingInvite"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "EmployeeBankAccount" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenantId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "holderName" TEXT NOT NULL,
    "bankName" TEXT,
    "ifsc" TEXT NOT NULL,
    "accountLast4" TEXT NOT NULL,
    "accountEncrypted" TEXT NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" UUID,
    CONSTRAINT "EmployeeBankAccount_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "EmployeeBankAccount_tenantId_employeeId_idx" ON "EmployeeBankAccount"("tenantId", "employeeId");
ALTER TABLE "EmployeeBankAccount" ADD CONSTRAINT "EmployeeBankAccount_employeeId_fkey"
    FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['OnboardingInvite','OnboardingDocument','EmployeeBankAccount']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    END IF;
  END LOOP;
END $$;

-- Private bucket for joining documents (Supabase only).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'buckets') THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES ('onboarding-docs', 'onboarding-docs', false, 2097152, ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
    ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;

-- What the joining form collects beyond the existing employee fields.
ALTER TABLE "Employee" ADD COLUMN "fatherName" TEXT;
ALTER TABLE "Employee" ADD COLUMN "currentAddress" TEXT;
ALTER TABLE "Employee" ADD COLUMN "permanentAddress" TEXT;
ALTER TABLE "Employee" ADD COLUMN "emergencyContactName" TEXT;
ALTER TABLE "Employee" ADD COLUMN "emergencyRelation" TEXT;
ALTER TABLE "Employee" ADD COLUMN "qualification" TEXT;
