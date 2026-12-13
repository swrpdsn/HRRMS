# Staffing — the client mastersheet, kept by the system

Replaces the per-client mastersheet (Dashboard, Candidate synopsis, Location
Map tabs) that staffing teams keep by hand. Daily presence lives in the
deployment module (docs/DEPLOYMENT.md).

## Dashboard

`GET /staffing/dashboard` — one row per site:

| Column | Meaning |
| --- | --- |
| Required | Current `SiteRequirement.requiredHeadcount` |
| Yet to join | People at the site with status `PRE_JOINING` |
| Active | `ACTIVE` + `NOTICE_PERIOD` (still working) |
| Selected | Active + yet to join |
| Open | Required − active − yet to join |
| On break | `ON_LEAVE` or `SUSPENDED` ("Break" in the sheet) |
| Left this month | `EXITED` with a leaving date this month; absconded counted apart |
| Status | `Location.statusNote`, free text, editable by HR |

The hand-kept sheet often disagrees with itself (a dashboard saying 13 active
when the synopsis lists 12). Here the numbers come from the people, so they
cannot.

## Import

`POST /staffing/import/mastersheet` with the .xlsx as base64. **Dry run by
default**: it reports what would change and every problem it found, and
writes nothing. `dryRun: false` applies it in one transaction.

What it handles, from real sheets:

- **Site names written loosely.** Exact name first, then a site whose name,
  city and mall together contain every word typed ("MALL OF FARIDABAD" → "The
  Mall of Faridabad"). When a name fits several sites ("Kozhikode", "Kochi")
  it does not guess: the user picks in the dry run, sent back as `aliases`.
  "WFH" / "Head office" means no site.
- **Statuses:** Active, Left, Break, Notice Period, YTJ / Selected. "Abscond"
  in the exit reason sets `absconded`.
- **Dates** dd/mm/yyyy and slips like 01/12.2026; real Excel date cells.
- **Phones** with spaces, +91, two numbers in a cell (second goes to `altMobile`).
- **Salary** "20,000", "20K", "25 Inhand".
- **Designation typos** (Robot Opretor, Robot oprater, Robotic Operator) merged
  into the most common spelling, listed in the report.
- **Missing Emp Code:** reuses the code of a person already on file with the
  same mobile or email, otherwise the next number in the sheet's series
  (KD136 → KD137). Re-importing never creates twins.
- **Skipped and reported:** empty rows, rows without a name, duplicate codes,
  statuses it cannot read.

Changes are effective-dated: a site change closes the old assignment and opens
a new one from the import date; a headcount change closes the old requirement.
Fields blank in the sheet never wipe what is on file.

Not imported: the Bank Details tab. Account numbers need encrypted storage and
restricted access first; until then they should not move into another system.

## Presence by site leads

`DeploymentPolicy.leadMarksPresence` (on by default): a site lead may mark
people Present or Half-day, and `POST /deployment/marks/all-present` marks
everyone still unreported at a site present. Turn it off once staff punch in
with selfies; lead marks then stop counting as presence.
