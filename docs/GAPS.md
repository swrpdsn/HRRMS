# Gaps

What the specification does not cover, ordered by how much damage the omission
does. Everything here is out of scope for Phase 1 and in scope for the product.

## 1. Statutory compliance is one bullet and it is forty per cent of the build

"Payroll & Compliance" as a single module understates the work by an order of
magnitude. Not specified anywhere:

- Provident fund, including EPFO ECR file generation and UAN handling
- ESIC, including wage-ceiling entry and exit rules
- Professional tax — state-wise slabs, different in every state you operate in
- Labour Welfare Fund — state-wise, different deduction months
- TDS: Section 192 computation, old versus new regime declarations, proof of
  investment collection windows and verification, Form 16, quarterly 24Q
- Gratuity and Payment of Bonus Act
- Minimum wages — central and state, skill-category-wise, revised twice yearly
  with variable dearness allowance

### The ground has just moved

The four Labour Codes (Wages 2019, Industrial Relations 2020, Social Security
2020, Occupational Safety Health and Working Conditions 2020) were notified
together on 21 November 2025, repealing twenty-nine central labour laws. Draft
central rules followed on 30 December 2025. As of May 2026 more than thirty
states had notified rules for at least one code, but a common pan-India
commencement date had not been announced — labour is a Concurrent List subject,
so both Centre and state must notify before a code is fully operational in that
state.

For the product this has one hard consequence: **the compliance rules engine
must be state-versioned and effective-dated from the first line of code.** A
single national rule set will be wrong within a quarter. Rules need
`state`, `effectiveFrom`, `effectiveTo`, and payroll must resolve them through
the employee's assignment on the pay period date.

### The question nobody asks until year two

Who owns keeping statutory rules current, permanently? PT slabs change, minimum
wage VDA revises half-yearly, code rules are still landing state by state. That
is a staffed, recurring cost, and it is the main reason incumbents like greytHR
and Keka are hard to displace. Decide now whether you staff it, buy a rules feed,
or partner.

## 2. Contract labour, which for these verticals matters more than payroll

The specification names EPC, marine, offshore and infrastructure but contains
nothing on:

- Contract Labour (Regulation and Abolition) Act — contractor registration,
  licences, principal employer liability, Form registers
- Inter-State Migrant Workmen Act — displacement allowance, journey allowance,
  home-state reporting
- Building and Other Construction Workers Act and cess

There is also no contractor or manpower-agency entity in the model at all, so
there is currently no way to represent a workforce you do not directly employ.
On a multi-state project workforce this is where notices actually come from.

## 3. No approval workflow engine

Phase 1 ships a generic `ApprovalStep` table and a single-step chain. A real
engine needs configurable matrices by entity and amount, delegation when an
approver is on leave, SLA-based escalation, parallel and sequential steps, and
withdrawal handling. Build it as a module before the fourth entity type needs
approvals, not after.

## 4. Data protection under the DPDP Act 2023

The specification's security section lists technical controls only. An HRMS is a
pure personal-data processor and needs, as product features:

- Consent capture and consent history
- Data principal rights: access, correction, erasure, grievance redressal
- Breach notification workflow and timelines
- Retention schedule and an automated purge job
- Data residency commitments
- Processor agreements with every sub-processor

Also: full Aadhaar cannot lawfully be stored by a non-authorised entity. This
build stores the last four digits plus a salted hash and nothing more.

## 5. The AI copilot is one bullet with no design

Needed before any code: PII redaction before anything crosses the trust
boundary, retrieval over the customer's own policy documents rather than model
recall, human-in-the-loop as a hard constraint (no automated rejection of a
candidate or an employee request), an audit trail for every AI-influenced
decision, a stated position on bias in resume screening, and a per-tenant
opt-out. If the product is ever sold into the EU, employment AI is classified
high-risk and carries documentation obligations.

## 6. Data migration, which is the number one sales blocker

Nobody adopts an HRMS greenfield. Required and unspecified:

- Bulk import with validation, dry-run and a rejected-rows report
- Legacy leave balance reconciliation as at cutover date
- Historical assignment import so effective dating is not empty at go-live
- Three months of parallel payroll running against the incumbent system
- Golden-file regression tests on payroll output — non-negotiable

## 7. Integrations, none listed

- Biometric and access devices: ESSL, Matrix, Realtime, via push API
- Accounting: Tally, SAP, Oracle, Zoho Books, for GL and cost-centre posting
- Banking: host-to-host payment files for ICICI, HDFC, SBI; NEFT and RTGS formats
- Government portals: EPFO, ESIC, TRACES
- Recruitment: Naukri, LinkedIn, Indeed; background verification vendors;
  assessment platforms
- Communication: WhatsApp Business API, which for a blue-collar field workforce
  matters more than email; SMS requires DLT registration

## 8. Modules the specification omits entirely

- Letter template engine: offer, appointment, confirmation, transfer, warning,
  transfer, relieving, experience. Constant work in Indian HR.
- Electronic signature, including Aadhaar eSign
- Manpower requisition and headcount budgeting — recruitment starts here, before
  the ATS, and the ATS is meaningless without it
- Helpdesk and ticketing
- Travel and expense
- Asset issue and recovery, which "HR Administration" only gestures at
- Holiday calendars and shift patterns, including rotational rosters
  (14/14, 28/28) that marine and offshore customers need
- Localisation: Hindi and Marathi at minimum for field staff

## 9. Non-functional requirements are absent

No availability target, no RPO or RTO, no backup and restore drill, no data
retention policy, no observability plan, no feature flags, no per-tenant rate
limits, and no performance targets. The specific load characteristic to design
for is the attendance punch spike at shift change — a few thousand writes in a
few minutes, concentrated, predictable, and the thing that will fall over first.

## 10. The strategic gap

"AI-powered HRMS for Indian organisations" is a crowded position — Darwinbox,
Keka, greytHR, ZingHR, PeopleStrong, HROne, Zoho People below, SAP SuccessFactors
and Workday above. Feature parity with any of them is a multi-year race you would
be starting late.

The defensible position is the vertical: certification-gated deployment, crew
rotation, mobilisation and demobilisation, CLRA and ISMW, project-site workforce
management. None of the generalists do this well because the market is too small
for them and too specific.

Phase 1 leans into that already — the certificate expiry board and the
deployability gate exist, and the seeded certification list is BOSIET, STCW,
DGCA licences and offshore medicals rather than generic training records. The
recommendation is to keep narrowing: be unbeatable for marine, offshore and EPC
first, and let the generic modules be merely adequate.
