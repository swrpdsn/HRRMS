-- Supabase-specific hardening. Safe to run on any Postgres: the DO block
-- tolerates the anon and authenticated roles not existing.
--
-- Supabase serves every table in an exposed schema over PostgREST using the
-- anon key, which is public by design and ships inside browser bundles. This
-- application reaches Postgres only through Prisma, as the table owner, and
-- never uses PostgREST. So anon and authenticated must reach nothing at all:
-- otherwise the employee master, password hashes and location trails are
-- readable by anyone holding a key that was never meant to be a secret.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated;
    REVOKE USAGE ON SCHEMA public FROM anon, authenticated;

    -- Future tables must not be exposed either. Without this, the next
    -- migration silently re-opens whatever it creates.
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;
  END IF;
END $$;
