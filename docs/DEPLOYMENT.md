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

Decisions worth knowing:

- **A site lead can never make someone present.** Presence comes only from a
  punch. A half-day mark without a punch stays `NOT_REPORTED`, so the gap is
  visible and HR decides. This is the whole point: proxy attendance by a
  friendly lead is the failure this module exists to stop.
- **A punch on a rostered week-off is `PRESENT`** and sets `workedOnWeekOff`,
  which is the comp-off credit.
- **Week-offs: usual day first, roster on top.** Each person can have a usual
  week-off day (`Employee.defaultWeekOffDay`, 0 = Monday). Until a site lead
  sets a week's roster for the site (`RosterWeek`), the usual days apply.
  Once set, only that week's `WeekOff` rows count. When a lead first sets a
  week, days already under way keep their usual-day week-offs, written down
  as rows, so nothing changes under anyone's feet.
- **Weekends are full house** (`SiteRequirement.weekendFullHouse`, on by
  default). Malls are busiest on Saturday and Sunday, so no week-offs then,
  a usual week-off day cannot be Saturday or Sunday, and anyone not on site
  (leave included) makes the site short. Turn it off per site if a site works
  differently.
- **One lead per site.** Naming a new lead ends the previous lead's term the
  day before; the old lead loses the site from that date.
- **Selfie on punch-in** when `DeploymentPolicy.selfieRequired` is on. The
  photo (JPEG, PNG or WebP, up to 1 MB, checked by its bytes, not its label)
  goes to the private `attendance-selfies` bucket before the punch is written;
  if the punch is then refused, the photo is deleted. Viewers get signed links
  that expire after 15 minutes. Needs `SUPABASE_URL` and
  `SUPABASE_SERVICE_ROLE_KEY` on the API; the policy cannot be switched on
  without them.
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

`DeploymentPolicy`, `SiteRequirement` (effective-dated headcount, minimum on
site, weekend full house), `SiteLead` (effective-dated, one per site at a
time), `RosterWeek`, `WeekOff`, `DayMark`, `DaySnapshot`; plus
`Employee.defaultWeekOffDay` and `AttendanceSession.punchInSelfiePath`.
Migrations `20261213000000_deployment` and `20261213000001_deployment_rules`
enable RLS and revoke PostgREST grants on the new tables, and create the
private selfie bucket when run on Supabase.

## API

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/deployment/day?date=` | Totals and site-wise split |
| GET | `/deployment/day/sites/:locationId?date=` | One site with names |
| GET | `/deployment/week?date=` | Mon–Sun, on site / deployed per site |
| GET | `/deployment/alerts?date=` | Unreported, below minimum, possible abscond |
| POST | `/deployment/marks` | Absent / half-day / clear, before cutoff only |
| GET, PUT | `/deployment/week-offs` | Roster grid; refuses a week that leaves a day below the site minimum |
| PUT | `/deployment/employees/:id/default-week-off` | Usual week-off day; lead for own sites, or HR |
| PUT | `/deployment/policy` | Cutoff time, abscond streak, selfie required |
| POST | `/deployment/freeze?date=` | Manual or scheduled freeze |
| PATCH | `/deployment/day/:employeeId` | HR correction after freeze |
| POST | `/deployment/sites/:id/requirement` | Effective-dated headcount |
| POST, DELETE | `/deployment/sites/:id/leads` | Add or end a site lead |

## Not built yet

- Selfie retention: photos are kept until a purge job exists; decide how long (90 days suggested)
- Site lead mobile screens, week-off roster and week view in the web console
- WhatsApp alerts — alerts are an API list until the notification service exists
- Monthly man-days export for billing
