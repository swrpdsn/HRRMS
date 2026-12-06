# HRMS

AI-powered HR platform for Indian organisations, aimed first at project-based
workforces — EPC, marine, offshore, aviation — where people move between sites
and certificates decide who can be deployed.

## Status: partial repository

This commit contains the **geo-tagged attendance module** and the **Supabase
database setup**. The main application (auth, employee master, leave,
certifications, the Next.js console) exists and is tested but is not yet in
this repo — see *What is missing* below.

| | State |
| --- | --- |
| Supabase Postgres, Mumbai | Live, schema applied, 25 tables |
| Public API exposure | Closed — RLS on all tables, anon grants revoked |
| Attendance / geo-tracking module | In this repo |
| Mobile background tracking library | In this repo |
| Auth, employees, leave, certifications | Built and tested, **not yet pushed** |
| Next.js web console | Built, **not yet pushed** |

## What is here

    apps/api/prisma/migrations/   Database migrations, applied to Supabase
    apps/api/prisma/schema-additions.prisma
                                  Models to merge into schema.prisma
    apps/api/src/modules/attendance/
                                  Punch in/out, geofencing, consent, retention
    apps/mobile/lib/tracking.ts   Background location for an open shift
    docs/SUPABASE.md              Database, connection, and the exposure fix
    docs/LOCATION-TRACKING.md     Privacy model, platform limits, rollout checklist
    docs/ATTENDANCE-INTEGRATION.md
                                  How to wire the module into the API

## Attendance and location tracking

The design rule: **tracking exists only inside an open shift.** Punch in starts
it, punch out stops it, and the server discards any location that arrives
without an open session — so a buggy or tampered app cannot produce an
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
geolocation once the tab is backgrounded. That is why there is a React Native
library rather than a web implementation. `docs/LOCATION-TRACKING.md` covers
the platform limits honestly, including that iOS treats the interval as a floor
and that mock-location detection is Android-only.

The geofence maths in `geo.util.ts` was verified against independently known
distances before its tests were written, because that code decides whether
someone is marked absent.

## What is missing

The main application source was lost when the build environment was reset
before it had been pushed. It is intact in the `hrms.zip` archive produced
earlier in development and will be added in a follow-up commit rather than
retyped, which would risk silent divergence.

That archive contains the employee master with effective-dated assignments,
leave with transactional balance handling, certification expiry and deployment
gating, the auth module, the Next.js console, Docker and CI configuration, and
the initial database migration referenced by `migrations/20260101000000_init/`.

Until it lands, this repo documents and provisions the database but cannot be
run on its own.

## Roadmap and known gaps

`docs/` in the archive carries the full gap analysis. The short version of what
this product still needs, in dependency order:

1. Approval workflow engine — delegation, escalation, configurable matrices
2. Statutory compliance rules engine — PF, ESIC, PT, LWF, TDS, gratuity, state
   versioned and effective-dated, because the four Labour Codes are still
   landing state by state
3. Payroll, which must be built on top of that engine rather than beside it
4. Contract labour — CLRA, ISMW, BOCW — which for EPC and marine clients
   matters more than generic payroll
5. Data migration tooling, which gates every sale
