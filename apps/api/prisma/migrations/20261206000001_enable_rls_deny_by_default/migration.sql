-- Second, independent layer behind the grant revocation.
--
-- RLS enabled with no policies means no row passes, for every role except the
-- table owner. Prisma connects as the owner, so the application is unaffected;
-- anything arriving over a public API gets an empty result instead of the
-- employee master. Two layers, because one of them failing quietly is how PII
-- ends up readable.
--
-- Supabase's linter reports this as "RLS Enabled No Policy" at INFO level.
-- That is the intended state here, not an oversight: this schema is owned by
-- Prisma and is not meant to be queryable over PostgREST.
--
-- Tenant isolation is a separate concern, enforced in the Prisma client
-- extension (src/common/prisma/tenant-scope.ts). See prisma/rls/ for moving
-- that down into Postgres too, which needs a dedicated non-owner role.

DO $$
DECLARE
  t text;
BEGIN
  FOR t IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
      AND c.relname <> '_prisma_migrations'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
