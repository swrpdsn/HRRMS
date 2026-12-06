# Supabase

The database is a Supabase Postgres 17 project in Mumbai (`ap-south-1`).

| | |
| --- | --- |
| Project ref | `znbwfmqfzmuglakdejlu` |
| API URL | `https://znbwfmqfzmuglakdejlu.supabase.co` |
| Region | `ap-south-1` (Mumbai) |
| Postgres | 17 |

Mumbai is deliberate. An HRMS processes employee personal data for Indian
employers, so keeping it in-country removes a question every enterprise client
and every DPDP review will otherwise ask.

## Supabase is used as managed Postgres, nothing more

This is worth being explicit about, because Supabase invites the opposite
assumption:

- **Supabase Auth is not used.** The application has its own authentication —
  Argon2id hashing, JWT access tokens, refresh-token rotation with reuse
  detection, account lockout. Moving to Supabase Auth would mean giving up the
  per-tenant user model (`User.tenantId` + email is unique *per tenant*,
  because the same person can exist in two client organisations) and rebuilding
  the permission system. Not worth it.
- **PostgREST is not used.** The browser never talks to Supabase. All traffic
  goes through the NestJS API, which holds the only database credentials.
- **Supabase Storage is not used yet.** Documents and certificate scans are
  modelled with a `storageKey` so Supabase Storage is a natural fit later.

What Supabase provides: a managed Postgres in the right region, backups,
connection pooling, and a dashboard — without running a database server.

## The exposure that had to be closed

Supabase serves every table in an exposed schema over its REST API using the
`anon` key. That key is public by design and ships inside browser bundles.

On a fresh project the linter reported **25 tables at ERROR level, all
externally facing** — `User` with password hashes, `Employee` with PII and
masked Aadhaar, `AuditLog`, `LocationPing` with employee location trails. All
readable by anyone holding a key that was never meant to be a secret.

Two migrations close it, and both are in `prisma/migrations/`:

1. `20261206000000_revoke_public_api_grants` — revokes every privilege from
   `anon` and `authenticated`, including `USAGE` on the schema, and changes the
   default privileges so future migrations cannot silently re-open what they
   create. This took anon table grants from 350 to 0.
2. `20261206000001_enable_rls_deny_by_default` — enables row-level security on
   all 25 tables with no policies. No policy means no row passes for any role
   except the table owner. Prisma connects as the owner, so the application is
   unaffected.

After both, the linter's ERROR findings are gone. It now reports *"RLS Enabled
No Policy"* at **INFO** level on all 25 tables. **That is the intended state,
not an oversight.** The lint assumes you want PostgREST access and have
forgotten the policies; here the schema is Prisma-owned and deliberately not
queryable over the public API. Do not "fix" it by adding permissive policies —
that would undo the lockdown.

Tenant isolation is a separate concern and lives in the Prisma client extension
(`src/common/prisma/tenant-scope.ts`), with `prisma/rls/` holding the plan to
push it into Postgres as well. That needs a dedicated non-owner role, because
owners bypass RLS.

## Connecting

Get the exact connection strings from **Dashboard → Project Settings →
Database → Connection string**. Copy them rather than typing them; the pooler
hostname varies by region and project.

There are two, and the difference matters:

| | Port | Use for |
| --- | --- | --- |
| Direct connection | 5432 | Migrations, and a long-lived server on IPv6 |
| Transaction pooler | 6543 | Serverless, and anything on an IPv4-only host |

For a long-running NestJS server, the direct connection is simplest — Prisma
manages its own pool. Two traps:

- **Supabase direct connections are IPv6-only** unless the project has the IPv4
  add-on. Many hosts and CI runners are IPv4-only, and the failure looks like a
  network timeout rather than a configuration error. The pooler is IPv4, so if
  the direct connection times out from your host, that is almost certainly why.
- **Migrations need the direct or session connection.** Prisma Migrate uses
  advisory locks and prepared statements, which the transaction pooler does not
  support. Running `migrate deploy` through port 6543 fails in confusing ways.

So in `.env`:

    # Runtime — pooled, works on IPv4
    DATABASE_URL="postgresql://postgres.znbwfmqfzmuglakdejlu:PASSWORD@HOST:6543/postgres?pgbouncer=true&connection_limit=1"

    # Migrations only — direct
    DIRECT_URL="postgresql://postgres:PASSWORD@db.znbwfmqfzmuglakdejlu.supabase.co:5432/postgres"

and in `schema.prisma`:

    datasource db {
      provider  = "postgresql"
      url       = env("DATABASE_URL")
      directUrl = env("DIRECT_URL")
    }

If you deploy on a plain VM with IPv6, drop the pooler and point both at 5432.

The database password is not in this repo and is not recoverable from the
dashboard — reset it under Project Settings → Database if you do not have it.

## Migration state

The schema was applied to this project directly, so Prisma's
`_prisma_migrations` table does not know about it. Before the first
`migrate deploy`, mark the existing migrations as already applied, or Prisma
will try to re-run them and fail on existing types:

    npx prisma migrate resolve --applied 20260101000000_init
    npx prisma migrate resolve --applied 20261205000000_attendance_geo
    npx prisma migrate resolve --applied 20261206000000_revoke_public_api_grants
    npx prisma migrate resolve --applied 20261206000001_enable_rls_deny_by_default

One known divergence: on this project, `Employee.locationTracked` was created
as part of the init migration rather than by the attendance migration that adds
it in this repo. The final schema is identical either way, and a fresh database
built from these migrations matches what is live.

## Drift warning

`AttendanceSession` has a **partial unique index** that Prisma's schema
language cannot express:

    CREATE UNIQUE INDEX "AttendanceSession_one_open_per_employee"
      ON "AttendanceSession"("employeeId") WHERE "status" = 'OPEN';

This is what stops a double punch-in racing through — the database refuses a
second open session rather than the service checking and hoping. Because
`schema.prisma` cannot describe it, `prisma migrate dev` will see drift and
offer to drop it. Do not accept that. Keep it in migration SQL only, and if a
reset is ever needed, re-apply it afterwards.

## State as applied

Verified against the live database:

- 25 tables
- 25 with RLS enabled, 0 policies
- 0 table grants to `anon` or `authenticated` (was 350)
- 4 attendance permissions seeded (`attendance.punch`, `attendance.review`,
  `attendance.configure`, `location.view`)
- No tenant, user or employee rows — the seed has not been run

## Before a client's data goes in

- [ ] Reset the database password and store it in a secrets manager, not `.env`
- [ ] Confirm point-in-time recovery is on (needs a paid plan; the free tier has
      daily backups only, which for payroll data is not enough)
- [ ] Decide the retention and purge schedule, and schedule `purgeExpiredPings`
- [ ] Re-run the security advisor after every migration that creates a table
- [ ] Move the tenant-isolation RLS in `prisma/rls/` from prepared to applied,
      with the integration test that proves it
