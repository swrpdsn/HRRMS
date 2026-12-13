# Onboarding — joining links

HR sends a new joiner a link. The joiner, on their phone, in Hindi or English,
fills in their details and uploads documents. HR reviews and approves; only
then does anything enter the employee record.

## Flow

1. **HR creates a link** (`POST /onboarding/invites`): name, mobile, site,
   joining date, CTC. The response carries the link, the 6-digit code (manual
   mode) and a `wa.me` URL that opens WhatsApp with the message ready. The
   link and code are shown **once**; only their sha256 hashes are stored.
2. **Joiner opens the link** (`/join/<token>` in the web app) and enters the
   code. Five wrong tries lock the code. A correct code opens a 3-hour session.
3. **Joiner fills the form**, section by section, saved as they go:
   about you, address and emergency contact, ID (Aadhaar, PAN, UAN, ESIC),
   bank. Then documents: photo, Aadhaar front and back, bank proof required;
   PAN, education and others optional.
4. **Submit** checks every required field and document and says what is missing.
5. **HR reviews** (`/onboarding` page): details, document previews through
   15-minute signed links. **Approve**, **send back** with a note (the joiner
   sees it and can fix and resubmit with the same link and code), or **revoke**.
6. **Approve** creates the employee — or completes one already on file with
   the same mobile, such as someone imported from the mastersheet as yet to
   join — with the next code in the series, their site from the joining date,
   the salary account and the documents. The link stops working.

## What protects the joiner's data

| Data | How it is kept |
| --- | --- |
| Link token, code, session | sha256 hashes only; compared in constant time |
| Aadhaar number | Checked with the Verhoeff checksum, then reduced to last 4 + salted hash (same rule as the rest of the system). Never stored whole. |
| Bank account number | AES-256-GCM with `FIELD_ENCRYPTION_KEY`; last 4 kept readable. No link can be created until the key is set. |
| Documents | Private bucket `onboarding-docs`, path per company and per joiner. File type checked by its bytes (a script renamed .jpg is refused). |
| Logs and errors | Link tokens replaced by `[token]` in logged and returned paths; Aadhaar, account, IFSC, PAN, codes and file contents redacted. |

The form suggests a **masked Aadhaar** (downloadable from UIDAI). A full
Aadhaar image is still accepted because most joiners will not have one; decide
whether to require masked copies once the team is used to it.

## Code delivery

`JOIN_CODE_DELIVERY`:

- `manual` (default) — no provider. HR sends link and code on WhatsApp.
- `msg91` — SMS. Needs `MSG91_AUTH_KEY` and a DLT-approved `MSG91_OTP_TEMPLATE_ID`.
- `whatsapp` — WhatsApp Cloud API. Needs `WHATSAPP_TOKEN`,
  `WHATSAPP_PHONE_NUMBER_ID` and an approved authentication template
  `WHATSAPP_OTP_TEMPLATE`.

The SMS and WhatsApp senders follow the providers' documented APIs but have not
been run against the live services from this codebase: test each once with a
real number before relying on it.

## Environment

| Variable | Needed for |
| --- | --- |
| `FIELD_ENCRYPTION_KEY` | Bank accounts. 32 random bytes, base64. **Back it up**: losing it loses every stored account number. |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Document storage |
| `WEB_URL` | The address joiners open, e.g. `https://hr.credenceone.in` |
| `AADHAAR_HASH_SALT` | Already required elsewhere |
| `JOIN_LINK_DAYS` | Link lifetime, default 7 |

## Not built yet

- Expiring stored documents of people who never joined (retention rule needed).
- Showing an approved person's documents on their employee page.
- Reading account numbers back for payroll export (the decrypt helper exists;
  the export and who may run it is a decision to make first).
