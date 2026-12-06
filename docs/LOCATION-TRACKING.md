# Location tracking

Geotagged punches and session-bound background location for field, site and
offshore workforces.

## The rule the design is built on

**Tracking exists only inside an open attendance session.** Punch in, it
starts. Punch out, it stops. There is no "always on" setting, and the server
discards any fix that arrives without an open session, so a buggy or tampered
app cannot produce an unauthorised trail.

This is not a courtesy to employees. It is what makes the feature defensible
when a client's works committee, a union, or a Data Protection Board asks what
the purpose was and whether the collection was proportionate to it.

## What is captured

| Event | Captured |
| --- | --- |
| Punch in | Fix, accuracy, distance to site, inside/outside fence, device, app version |
| During shift | A fix every `pingIntervalMinutes` (default 60) |
| Punch out | Fix, accuracy, distance, worked minutes |
| Never | Anything outside an open session. Anything after consent is withdrawn. |

## Platform limits, stated plainly

**Hourly tracking is not possible in a browser.** Once a tab is backgrounded or
the phone locks, browsers suspend geolocation. This is deliberate on Chrome and
Safari's part and there is no workaround. The web app can geotag a punch,
because the user is on screen at that moment; it cannot track a shift. That is
why the field app is React Native.

**iOS treats the interval as a floor, not a promise.** iOS coalesces and defers
background location to protect battery. "Hourly" means "roughly hourly, and
sometimes later". Gaps in a trail are normal and must never be read as absence
or as evidence of anything. Android with a foreground service is far closer to
the requested interval.

**Mock-location detection is Android-only.** Android reports whether a fix came
from a mock provider, and the server rejects those punches. iOS does not expose
this, so the absence of the flag proves nothing. Mock-location apps are free and
your site workforce will find them; treat the flag as one signal among several,
not as proof.

**Offshore and inside steel, GPS is poor.** Accuracy of 50-100 m is routine near
fabrication, inside a hull, or on a rig. The fence logic accounts for this (see
below) because the alternative is marking present people absent.

## Decisions worth knowing about

**An off-site punch is recorded and flagged, never refused.** A refused punch
means an unpaid day, and GPS fails in ways that are not the employee's fault.
Off-site and borderline punches land in a review queue for a supervisor.

**Reported accuracy is forgiven, up to a cap.** A fix that says "within 60 m of
here" cannot prove someone is outside a 100 m fence, so the accuracy radius is
added to the fence before anyone is called off-site. `accuracyAllowanceM`
(default 100 m) caps the benefit of the doubt, so a deliberately vague fix
cannot pass from any distance.

**Forgotten punch-outs close themselves.** A session open past
`maxSessionHours` (default 16) is auto-closed, tracking stops, and worked time
is credited to the *last fix*, not to the moment it was noticed. Without this,
one forgotten punch-out becomes overnight tracking of someone at home.

**Consent is versioned.** Bumping `policyVersion` re-asks everyone. A consent
given to a 2026 policy does not cover a 2027 one that collects more.

**Withdrawing consent closes the open session immediately.** The employee keeps
the right to withdraw; the employer keeps the attendance record already made.

**Pings expire, attendance does not.** `pingRetentionDays` (default 90) purges
the breadcrumb trail. Sessions survive, because hours worked is a payroll record
and the trail is not. Keeping location data indefinitely creates liability with
no operational benefit.

**Seeing a trail needs its own permission.** `location.view` is separate from
`employee.read`. A manager who can see someone's record should not automatically
be able to replay their day. Trail views are audited; pings are not, because a
row per hour per employee would bury the audit trail.

## Before you switch this on for a client

- [ ] Written tracking policy issued to employees, in Hindi or Marathi as well
      as English where the workforce needs it
- [ ] Consent collected per employee, per policy version, before first punch
- [ ] `locationTracked` set true only for field and site roles, never company-wide
- [ ] Geofence coordinates and radius configured per site, verified on the ground
- [ ] Retention period agreed and written into the client contract
- [ ] `location.view` granted to a named few, reviewed quarterly
- [ ] Android foreground-service notification text reviewed — the workforce
      should be able to see that tracking is on at a glance
- [ ] Play Store and App Store background-location justification prepared; both
      stores reject apps that cannot justify it, and "employee monitoring" needs
      a demonstrable consent flow in the submission video

## Open items

- Dwell detection, so a worker who leaves a site mid-shift is flagged rather
  than only recorded
- Offline punch with a signed device timestamp, for sites with no signal at all
  (the queue handles pings, but a punch currently needs connectivity)
- Device binding, so one phone cannot punch for several employees
- Supervisor map view in the web console, replaying a session trail
- Shift-window gating, so a ping outside the rostered window is flagged even
  within an open session
