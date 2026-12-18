# Credence Attendance (site-lead app)

An installable web app (PWA) for Kody site leads to mark daily attendance from their phones, on Android and iPhone.

- **Frontend:** `web/` is plain HTML and JS with no build step, and supabase-js 2.120.1 vendored as `web/supabase.js`.
- **Backend:** the Supabase project `hrms`, using the `crm_*` tables in `supabase/001_crm_attendance.sql`. These tables are separate from the Prisma HRMS tables.
- **Access:** enforced by row-level security. A lead reads and marks only the sites linked to them, for today and the two days before. Admins and the owner see every site. Salary and personal details live in `crm_staff_private`, which only admins can read.
- **Sign-in:** phone number and password. Accounts are created by the owner in the app, under Site leads. No SMS or email is sent. The login email is `<10-digit phone>@leads.credenceone.in`.
- **First run:** while no owner exists, the sign-in screen offers a one-time owner setup.
- **Hosting:** the contents of `web/` are published from the `gh-pages` branch at https://swrpdsn.github.io/HRRMS/ (the path is case-sensitive).

## Install on a phone
- **Android (Chrome):** open the link, then tap the menu and **Add to Home screen** (or **Install app**).
- **iPhone (Safari):** open the link, tap **Share**, then **Add to Home Screen**.
