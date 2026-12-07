# Architecture

## Shape

A modular monolith. One NestJS process, one PostgreSQL database, modules that
talk through services rather than HTTP. This is the right shape until a single
module needs to scale independently — in this product that will be attendance
ingestion first, because punch traffic spikes hard at shift change. When that
happens, attendance leaves first and the rest stays put.

```
Next.js (browser)
      │  JSON over HTTPS, bearer token
      ▼
  nginx  ──►  NestJS API  ──►  PostgreSQL
                    │
                    ├──►  Redis        (sessions, rate limits, job queue)
                    └──►  S3-compatible (documents, certificates)
```

## The four decisions that are expensive to reverse

### 1. Tenant isolation: shared schema, enforced in the data layer

One database, one schema, `tenantId` on every tenant-owned table. Rejected
alternatives: schema-per-tenant (migration cost grows linearly with customers)
and database-per-tenant (operationally heavy before you have the customers to
justify it). Both remain reachable later for a large customer who demands
physical separation.

The risk of a shared schema is a forgotten `where` clause. That is handled by
making it impossible to forget: `PrismaService.forTenant(tenantId)` returns a
client where reads get a tenant filter injected, writes get stamped, and
unique-key reads are verified after the fact and rejected on mismatch. The
rewrite logic is a pure function in `tenant-scope.ts` with its own tests.

Postgres row-level security is the intended second layer. It is written in
`prisma/rls/` but **not applied**, because it needs a non-owner database role
and `SET LOCAL app.tenant_id` per transaction. Do not describe the second layer
as present until the integration test in that README exists.

### 2. Effective dating instead of in-place updates

`EmployeeAssignment` carries `effectiveFrom` / `effectiveTo`. A transfer closes
the open row the day before the new one starts and inserts a new row. Nothing is
edited in place.

This costs a join on every read. It buys correctness on the things that
otherwise become unfixable: a headcount report as on 31 March that still
reconciles after an April transfer backdated to February, retrospective
increments, and arrears. Payroll cannot be written correctly on top of a model
that lacks this, so it goes in before payroll, not after.

### 3. One generic approval chain

`ApprovalStep` is polymorphic (`entityType` + `entityId`, no foreign key to any
one table). Leave uses it today. Attendance regularisation, expense claims,
offer approvals and manpower requisitions plug into the same table.

The alternative — each module growing its own approval logic — is the single
most common way an HRMS becomes unmaintainable, because delegation, escalation
and matrix configuration then have to be built once per module.

What exists today is the table and a single-step chain. The engine (delegation,
SLA escalation, parallel steps, configurable matrices) is a Phase 2 module.

### 4. Audit as an interceptor, not a service call

`@Audit('Employee')` on a handler is enough. The interceptor writes actor,
action, entity, before/after and request context. Audit writes are fire-and-
forget and never break the request; a failed audit write is a monitoring
concern, not a user-facing error.

Every payload passes through `redact()` first, so passwords, Aadhaar, PAN, bank
details and tokens cannot reach the audit table or the logs.

## Data model

```mermaid
erDiagram
    Tenant ||--o{ LegalEntity : "registers"
    Tenant ||--o{ User : "has"
    Tenant ||--o{ Role : "defines"
    Tenant ||--o{ Employee : "employs"
    Tenant ||--o{ Location : "operates"
    Tenant ||--o{ AuditLog : "records"

    User ||--o{ UserRole : "holds"
    Role ||--o{ UserRole : "granted via"
    Role ||--o{ RolePermission : "grants"
    Permission ||--o{ RolePermission : "granted by"
    User ||--o{ RefreshToken : "issues"
    User |o--o| Employee : "signs in as"

    Employee ||--o{ EmployeeAssignment : "placed by"
    Employee ||--o{ LeaveRequest : "applies"
    Employee ||--o{ LeaveBalance : "accrues"
    Employee ||--o{ EmployeeCertification : "holds"
    Employee ||--o{ Document : "files"
    LegalEntity ||--o{ Employee : "employs under"

    Department ||--o{ EmployeeAssignment : "scopes"
    Designation ||--o{ EmployeeAssignment : "grades"
    Location ||--o{ EmployeeAssignment : "sites"

    LeaveType ||--o{ LeaveRequest : "typed by"
    LeaveType ||--o{ LeaveBalance : "measured in"
    Certification ||--o{ EmployeeCertification : "issued as"
```

`ApprovalStep` is deliberately absent from this diagram's relationships: it has
no foreign key to any entity, by design (decision 3).

### Why `LegalEntity` exists

PF codes, ESIC codes, PAN, TAN and professional-tax registrations belong to a
registered company, not to a customer account. A group running three companies
under one HR team is the normal case in EPC and marine, and payroll cannot be
built without this separation. It is cheap now and very expensive to retrofit.

### Why `Location.state` matters

Professional tax slabs, labour welfare fund, Shops and Establishments rules and
minimum wages are all state-level. Under the Labour Codes notified in November
2025, states must still notify their own rules, so state-level variation gets
wider before it gets narrower. Every statutory calculation must resolve through
the employee's location on the relevant date — which is another reason
assignments are effective-dated.

## Security posture

| Control | State |
| --- | --- |
| Password hashing | Argon2id, 19 MiB memory cost |
| Access tokens | JWT, 15 minutes, permissions embedded |
| Refresh tokens | Hashed at rest, rotated, family revoked on reuse |
| Brute force | 5 failures then a 15-minute lock, plus per-IP throttling |
| Transport headers | helmet, nginx security headers |
| Input validation | Global whitelist pipe, unknown fields rejected |
| Sensitive data in logs | Redacted at the boundary |
| Aadhaar | Last four digits plus salted hash only, never the full number |
| MFA | Schema is ready, flow is not built |
| Encryption at rest | Deferred to the managed database and object store |

See [SECURITY.md](SECURITY.md) for the handling rules and what is still open.

## Known architectural debt

- Refresh tokens live in `localStorage` on the client. Move to an httpOnly,
  SameSite=Strict cookie with a CSRF token before any production use.
- No background job runner yet. Redis and BullMQ are in the compose file and the
  dependency list but nothing is queued; certification status refresh is written
  as a service method waiting for a scheduler.
- No structured logging or tracing. Add OpenTelemetry and a request-id header
  before the first customer, not after.
- Holiday calendars and rotational shift patterns are not modelled, so
  `countLeaveDays` currently assumes a five-day week. This is fine for head
  office and wrong for a 14/14 offshore rotation.
