# Roadmap

Phase 1 is in the repository. The rest is sequenced by dependency, not by demand
— building these out of order means rewriting the ones underneath.

## Phase 1 — Foundation (built)

Tenancy, auth, RBAC, audit, employee master with effective dating, leave,
certification management.

## Phase 2 — Workforce spine

The things everything else depends on. Nothing above this line should start
until these exist.

- Approval workflow engine: matrices, delegation, escalation, parallel steps
- Holiday calendars and shift patterns, including rotational rosters
- Attendance: device integration, geo-fenced mobile punch, offline queueing,
  regularisation
- Document service: presigned URLs, virus scanning, expiry-driven reminders
- Notification service: in-app, email, WhatsApp; DLT-registered SMS
- Background job runner (BullMQ) and a scheduler for certification refresh and
  accrual

## Phase 3 — Compliance rules engine

The hardest module and the one that decides whether the product is sellable.

- State-versioned, effective-dated rule storage
- PF, ESIC, PT, LWF, TDS, gratuity, bonus, minimum wages
- Statutory registers and returns: ECR, 24Q, Form 16
- Contract labour: CLRA, ISMW, BOCW registers and contractor model

Do not start payroll before this. Payroll is a consumer of the rules engine, not
the owner of the rules.

## Phase 4 — Payroll

- Pay component and formula engine with effective-dated structures
- Arrears and retrospective calculation
- Off-cycle runs, payroll freeze and lock, reconciliation
- Flexible benefit plan declarations, proof of investment windows, tax projection
- Loans, advances, reimbursements
- Full and final settlement
- Bank payment file generation and GL posting
- Golden-file regression suite and a three-month parallel run capability

## Phase 5 — Talent

- Manpower requisition and headcount budget (recruitment starts here)
- ATS, offer management, digital onboarding
- Performance management, competency and skill matrix
- Training and LMS

## Phase 6 — Intelligence

- Reporting and analytics over the shared model
- AI copilot, with the guardrails in GAPS.md item 5 designed first

## Cross-cutting, starting now

- Data migration tooling — this gates every sale, so it cannot be last
- Letter template engine and e-signature
- Localisation: Hindi, Marathi
- Observability, feature flags, per-tenant rate limits
- Retention and purge, DPDP data principal rights

## Sequencing advice

The vertical differentiators — certification-gated deployment, crew rotation,
mobilisation and demobilisation, contract labour — should be pulled forward
ahead of generic modules wherever the dependency graph allows. They are the
reason a marine or EPC customer would choose this over an incumbent, and they
are cheap to build relative to payroll. Certification gating already exists in
Phase 1 for exactly this reason.
