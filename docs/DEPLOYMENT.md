# Deployment — daily site-wise headcount

Answers one question at a set time each day: of everyone deployed, who is on
site, on week-off, on leave or absent — split site by site, with names. Built
for staffing agencies running people at many client sites (first user: a
manpower supplier with ~130 staff across 15+ malls).

## The day

Each deployed person gets exactly one status per date. First match wins:

| Order | Status | Comes from |
| --- | --- | --- |
| 1 | `HALF_DAY` | Punch-in before cutoff **and** a site lead's half-day mark |
| 2 | `PRESENT` | Punch-in before cutoff |
| 3 | `LEAVE` | Approved leave request covering the date |
| 4 | `WEEK_OFF` | Rostered week-off |
| 5 | `ABSENT` | Site lead's absent mark (reason required) |
| 6 | `NOT_REPORTED` | Nothing at all |

The rules live in `apps/api/src/modules/deployment/deployment.rules.ts` and are
unit tested there.

Three decisions worth knowing:

- **A site lead can never make someone present.** Presence comes only from a
  punch. A half-day mark without a punch stays `NOT_REPORTED`, so the gap is
  visible and HR decides. This is the whole point: proxy attendance by a
  friendly lead is the failure this module exists to stop.
- **A punch on a rostered week-off is `PRESENT`** and sets `workedOnWeekOff`,
  which is the comp-off credit.
- **The day freezes at the cutoff (default 12:30, tenant time zone).** Before
  it, the view is computed live. After it, one `DaySnapshot` row per person
  is written and becomes the record. The freeze runs on the first read after
  the cutoff, so it does not depend on a scheduler; `POST /deployment/freeze`
  does the same for a cron. Freezing is idempotent. After the freeze only
  `deployment.manage` can change a status, with a reason, and the change is
  audited.

"Deployed at a site" means an `EmployeeAssignment` with that `locationId`
effective on the date, for an employee who has joined and not exited.

## Access

| Permission | Who | Sees |
| --- | --- | --- |
| `deployment.view_all` | Owner, HR | Every site |
| `deployment.lead` | Site lead | Only sites where a `SiteLead` row names them on that date |
| `deployment.manage` | Owner, HR admin | Site setup, freeze, corrections |

## Tables

`DeploymentPolicy`, `SiteRequirement` (effective-dated headcount and minimum
on site), `SiteLead` (effective-dated, many-to-many), `WeekOff`, `DayMark`,
`DaySnapshot`. Migration `20261213000000_deployment` also enables RLS and
revokes PostgREST grants on all six, matching the rest of the schema.

## API

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/deployment/day?date=` | Totals and site-wise split |
| GET | `/deployment/day/sites/:locationId?date=` | One site with names |
| GET | `/deployment/week?date=` | Mon–Sun, on site / deployed per site |
| GET | `/deployment/alerts?date=` | Unreported, below minimum, possible abscond |
| POST | `/deployment/marks` | Absent / half-day / clear, before cutoff only |
| GET, PUT | `/deployment/week-offs` | Roster grid; refuses a week that leaves a day below the site minimum |
| POST | `/deployment/freeze?date=` | Manual or scheduled freeze |
| PATCH | `/deployment/day/:employeeId` | HR correction after freeze |
| POST | `/deployment/sites/:id/requirement` | Effective-dated headcount |
| POST, DELETE | `/deployment/sites/:id/leads` | Add or end a site lead |

## Not built yet

- Selfie on punch-in (needs Supabase Storage and a retention rule)
- Site lead mobile screens, week-off roster and week view in the web console
- WhatsApp alerts — alerts are an API list until the notification service exists
- Monthly man-days export for billing
