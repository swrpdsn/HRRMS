# Security and data handling

## Data classified as never-logged

`redact()` in `src/common/redact.ts` strips these before anything reaches a log
line, an audit row or an error response. The list is enforced, not advisory:

passwords and hashes, Aadhaar in any form, bank account numbers and IFSC,
PAN, access and refresh tokens, authorization headers, MFA secrets, OTPs.

Adding a sensitive field to the schema means adding it to that list in the same
change.

## Aadhaar

An organisation that is not an authorised authentication or KYC user agency
cannot lawfully store full Aadhaar numbers. This build stores:

- `aadhaarLast4` for identification on screen and in support conversations
- `aadhaarHash`, a salted SHA-256 digest, for duplicate detection only

The API never returns the hash. Rotating `AADHAAR_HASH_SALT` invalidates
duplicate detection across previously stored records, so treat it as permanent.

Where full Aadhaar is genuinely required, use offline eKYC XML with the
employee's share code rather than storing the number.

## Authentication

- Argon2id, 19 MiB memory cost, time cost 2. Not bcrypt, not PBKDF2.
- Access tokens are JWTs valid for fifteen minutes with permissions embedded, so
  the guard does not hit the database on every request. The cost is that a
  revoked permission survives up to fifteen minutes; that is the accepted
  trade-off and it is why the access TTL is short.
- Refresh tokens are stored hashed, rotated on every use, and grouped into a
  family. Presenting an already-revoked token revokes the whole family, because
  that is what a stolen token looks like.
- Five consecutive failures lock the account for fifteen minutes. Login attempts
  are additionally throttled per IP.
- Failed login responses are identical whether or not the account exists, and a
  hash is computed even for unknown users so response timing does not leak
  account existence.

## Authorisation

Two independent checks on every request:

1. `PermissionsGuard` — does this user hold the permission the endpoint declares?
2. `PrismaService.forTenant` — is this row in the caller's tenant?

Neither substitutes for the other. A correct permission on the wrong tenant's
row still fails.

## Open items before production

- [ ] Move refresh tokens from `localStorage` to an httpOnly, SameSite=Strict
      cookie with a CSRF token. This is the highest-priority item on the list.
- [ ] Wire and test Postgres row-level security (`prisma/rls/`)
- [ ] Build the MFA enrolment and challenge flow; the schema is ready
- [ ] Password reset with single-use, expiring, hashed tokens
- [ ] Virus scanning on uploads before they reach object storage
- [ ] Presigned, short-lived, permission-checked document URLs
- [ ] Structured logging with request IDs, and error reporting with scrubbing
- [ ] Retention and purge job driven by a per-tenant policy
- [ ] Penetration test focused on cross-tenant access before the first customer
