# HRMS

HR platform for Indian organisations, aimed first at project-based workforces —
EPC, marine, offshore, aviation — where people move between sites and
certificates decide who can be deployed.

## What works

Every endpoint reaches the database, validates its input, checks permissions
and writes an audit row. There are no mock responses or hardcoded fixtures.

| Area | State |
| --- | --- |
| Multi-tenant isolation | Enforced in the Prisma layer, unit tested |
| Auth | Argon2id, JWT, refresh rotation with reuse detection, lockout |
| RBAC | 18 permissions, 5 seeded roles, per-endpoint guard |
| Audit | Before/after diffs with sensitive-field redaction |
| Employee master | Effective-dated assignments, as-on-date queries, transfers |
| Leave | Balances, overlap checks, approval chain, transactional deduction |
| Certification | Expiry tracking, renewal windows, deployment gating |
| Attendance | Geo-tagged punches, geofencing, consent, retention |
| Staffing | Client mastersheet in the system: required / selected / YTJ / active per site, Excel import with dry run — see [docs/STAFFING.md](docs/STAFFING.md) |
| Onboarding | Joining links: the joiner fills details and uploads documents on their phone (Hindi/English); HR approves — see [docs/ONBOARDING.md](docs/ONBOARDING.md) |
| Deployment | Daily site-wise headcount frozen at 12:30, week-off roster, site-lead marks — see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) |
| Database | Supabase Postgres 17, Mumbai, 25 tables, API exposure closed |
| API docs | OpenAPI at `/api/docs` |

Verified: Prisma schema valid, both apps typecheck clean under strict mode,
30 unit tests pass, API compiles, web builds all 7 routes.

Not built yet: payroll, statutory compliance, recruitment. See
[docs/GAPS.md](docs/GAPS.md) for what is missing and why, and
[docs/ROADMAP.md](docs/ROADMAP.md) for the order to build it in.

## Running it

Requires Node 22. The database is already provisioned on Supabase — see
[docs/SUPABASE.md](docs/SUPABASE.md) for the connection details and the two
traps worth knowing about.

```bash
cp .env.example .env
# Fill in DATABASE_URL and DIRECT_URL from the Supabase dashboard,
# then generate the two secrets:
#   openssl rand -base64 48   -> JWT_SECRET
#   openssl rand -hex 32      -> AADHAAR_HASH_SALT

npm install

cd apps/api
npx prisma generate

# The schema is already applied to Supabase, so tell Prisma that rather than
# letting it try to re-run the migrations and fail on existing types.
npx prisma migrate resolve --applied 20260101000000_init
npx prisma migrate resolve --applied 20261205000000_attendance_geo
npx prisma migrate resolve --applied 20261206000000_revoke_public_api_grants
npx prisma migrate resolve --applied 20261206000001_enable_rls_deny_by_default

# New since then — this one is NOT on Supabase yet, so deploy it:
npx prisma migrate deploy

npm run seed
npm run start:dev          # http://localhost:4000/api/docs

cd ../web
npm run dev                # http://localhost:3000
```

### Checking it works

In order, so a failure tells you where the problem is:

1. `http://localhost:4000/api/v1/health` returns `"status":"ok"` and
   `"database":"up"`. If the database says down, it is almost certainly the
   IPv6 issue in [docs/SUPABASE.md](docs/SUPABASE.md) — use the pooler on 6543.
2. The Supabase table editor now shows rows in `Tenant` and `Employee`.
3. Sign in at `http://localhost:3000`.

### Signing in

| Field | Value |
| --- | --- |
| Workspace | `demo-marine` |
| Work email | `anita.rao@demo.example` (HR admin — sees everything) |
| Password | whatever you set as `SEED_PASSWORD` |

Other seeded accounts, same password:
`rakesh.pillai@demo.example` (manager — has the leave approval inbox and the
attendance review queue), `salim.shaikh@demo.example` and
`priya.menon@demo.example` (employees, both enrolled in location tracking).

Running a local Postgres instead of Supabase: `docker compose up -d postgres`,
point `DATABASE_URL` and `DIRECT_URL` at it, and use `prisma migrate deploy`
rather than the `resolve` commands above.

## Layout

```
apps/api                   NestJS modular monolith
  prisma/schema.prisma     Data model, 25 models
  prisma/migrations/       Applied to Supabase
  prisma/seed.ts           Permissions, roles, org, leave, certifications, geofences
  prisma/rls/              Tenant-isolation RLS, prepared but not wired
  src/common/prisma        Tenant isolation — read this first
  src/modules              auth, employees, leave, certifications, attendance, deployment, staffing, onboarding, audit, health
apps/web                   Next.js App Router console
apps/mobile/lib            Background location for the field app
docs/                      Architecture, security, Supabase, tracking, gaps, roadmap
infra/nginx.conf           Reverse proxy
```

## Attendance and location tracking

The design rule: **tracking exists only inside an open shift.** Punch in starts
it, punch out stops it, and the server discards any location that arrives
without an open session — so a buggy or tampered client cannot produce an
unauthorised trail.

Three decisions worth knowing before changing anything:

- **An off-site punch is recorded and flagged, never refused.** A refused punch
  means an unpaid day, and GPS fails for reasons that are not the worker's
  fault — 50-100 m error is routine inside a hull or near fabrication steel.
- **Reported GPS accuracy is forgiven, up to 100 m.** A fix that says "within
  60 m of here" cannot prove someone is outside a 100 m fence. The cap stops a
  deliberately vague fix passing from any distance.
- **A forgotten punch-out auto-closes at 16 hours** and credits work to the
  last known fix, not to the moment it was noticed. Without this, one forgotten
  punch-out becomes overnight tracking of someone at home.

Hourly tracking **cannot** be done in a browser — mobile browsers suspend
geolocation once the tab is backgrounded. That is why `apps/mobile/lib` is a
React Native library rather than a web implementation.
[docs/LOCATION-TRACKING.md](docs/LOCATION-TRACKING.md) covers the platform
limits honestly, including that iOS treats the interval as a floor and that
mock-location detection is Android-only.

## Security

[docs/SECURITY.md](docs/SECURITY.md) has the handling rules and the open items.
Two things to know up front:

**The Supabase API exposure is closed.** Supabase serves every table in the
`public` schema over PostgREST using the anon key, which ships inside browser
bundles. On a fresh project its linter reported 25 tables at ERROR level, all
externally facing, including password hashes and employee PII. Two migrations
revoke every anon grant and enable RLS with no policies. The linter now reports
"RLS Enabled No Policy" at INFO level on all 25 tables — **that is the intended
state.** Adding policies there would undo the lockdown.

**Dependency advisories.** `npm audit` reports 0 critical and 11 high. The
highs are all in the NestJS 10 dependency tree and their fixes are
semver-major, needing a coordinated NestJS 12 migration. Next.js was upgraded
from 14.2.20 to 16.5.1, which clears a critical authorisation-bypass advisory
(CVSS 9.1) along with a set of SSRF and cache-poisoning issues. That app used
no middleware, `next/image` or Server Actions, so it was not exposed in
practice, but it was one `middleware.ts` away from being so.

## Conventions

- Money is `Decimal(18,2)`. Never a float.
- Nothing is hard-deleted. `deletedAt` retires a row; a retention job purges.
- Anything an auditor could ask "what was true on date X" about is effective-dated.
- Services never write `tenantId` into a where clause. The Prisma extension does.
- Passwords, Aadhaar, PAN, bank details and tokens never reach logs or audit rows.
