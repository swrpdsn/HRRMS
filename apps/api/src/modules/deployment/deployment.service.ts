import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EmployeeStatus, RequestStatus } from '@prisma/client';
import { PrismaService, TenantClient } from '../../common/prisma/prisma.service';
import { AuthUser } from '../../common/decorators';
import {
  absenceStreak,
  addDays,
  assertDate,
  countStatuses,
  dbDate,
  DayStatusKey,
  fromDbDate,
  isWeekOff,
  localDate,
  requiredOnSite,
  WEEKDAY_NAMES,
  weekdayIndex,
  onSite,
  resolveDay,
  rosterShortfalls,
  StatusCounts,
  weekStart as mondayOf,
  zonedInstant,
} from './deployment.rules';
import { SelfieStorageService } from '../../common/storage/selfie-storage.service';
import {
  AddLeadDto, BulkMarkDto, CorrectDayDto, DefaultWeekOffDto, MarkDayDto, SaveWeekOffsDto, SetPolicyDto, SetRequirementDto,
} from './deployment.dto';

const DEFAULT_POLICY = {
  cutoffTime: '12:30',
  timezone: 'Asia/Kolkata',
  abscondStreakDays: 3,
  selfieRequired: false,
  leadMarksPresence: true,
};
type Policy = typeof DEFAULT_POLICY;

/** One person's line for one day. */
export interface PersonDay {
  employeeId: string;
  employeeCode: string;
  name: string;
  locationId: string;
  status: DayStatusKey;
  workedOnWeekOff: boolean;
  punchInAt: string | null;
  /** Storage path of the punch-in selfie; turned into a signed URL for viewers. */
  selfiePath?: string | null;
  markReason: string | null;
  note: string | null;
}

interface SiteDay {
  locationId: string;
  code: string;
  name: string;
  city: string | null;
  requiredHeadcount: number | null;
  minOnSite: number | null;
  weekendFullHouse: boolean;
  /** Minimum on site for this date: everyone on a full-house weekend, else minOnSite. */
  neededOnSiteToday: number | null;
  leads: Array<{ employeeId: string; name: string }>;
  counts: StatusCounts;
  onSite: number;
  /** Required minus deployed. Positive means vacancies to fill. */
  vacancies: number | null;
  /** Below the day's minimum on site. */
  belowMinimum: boolean;
}

const has = (user: AuthUser, key: string) =>
  user.permissions.includes(key) || user.permissions.includes('*');

const fullName = (e: { firstName: string; lastName: string }) => `${e.firstName} ${e.lastName}`.trim();

const effectiveOn = (d: Date) => ({
  effectiveFrom: { lte: d },
  OR: [{ effectiveTo: null }, { effectiveTo: { gte: d } }],
});

@Injectable()
export class DeploymentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly selfies: SelfieStorageService,
  ) {}

  // ------------------------------------------------------------ policy & scope

  private async policy(db: TenantClient): Promise<Policy> {
    const stored = await db.deploymentPolicy.findFirst({});
    return stored
      ? {
          cutoffTime: stored.cutoffTime,
          timezone: stored.timezone,
          abscondStreakDays: stored.abscondStreakDays,
          selfieRequired: stored.selfieRequired,
          leadMarksPresence: stored.leadMarksPresence,
        }
      : DEFAULT_POLICY;
  }

  today(policy: Policy, now = new Date()): string {
    return localDate(now, policy.timezone);
  }

  /** Today's date in the tenant's time zone. */
  async todayFor(tenantId: string): Promise<string> {
    return this.today(await this.policy(this.prisma.forTenant(tenantId)));
  }

  private valid(date: string): string {
    try {
      return assertDate(date);
    } catch {
      throw new BadRequestException(`"${date}" is not a date. Use YYYY-MM-DD.`);
    }
  }

  /**
   * Sites this user may see on a date: null means every site. A site lead
   * sees only the sites they lead on that date.
   */
  private async scope(db: TenantClient, user: AuthUser, date: string): Promise<string[] | null> {
    if (has(user, 'deployment.view_all')) return null;
    if (!has(user, 'deployment.lead') || !user.employeeId) {
      throw new ForbiddenException('You do not have access to deployment.');
    }
    const leads = await db.siteLead.findMany({
      where: { employeeId: user.employeeId, ...effectiveOn(dbDate(date)) },
      select: { locationId: true },
    });
    return [...new Set(leads.map((l) => l.locationId))];
  }

  private assertInScope(scope: string[] | null, locationId: string) {
    if (scope && !scope.includes(locationId)) {
      throw new ForbiddenException('You are not the lead for this site.');
    }
  }

  // ------------------------------------------------------------ the day

  /** Who is deployed where on a date, from effective-dated assignments. */
  private async deployed(db: TenantClient, date: string, scope: string[] | null) {
    const d = dbDate(date);
    const rows = await db.employeeAssignment.findMany({
      where: {
        ...effectiveOn(d),
        locationId: scope ? { in: scope } : { not: null },
        employee: {
          deletedAt: null,
          dateOfJoining: { lte: d },
          status: { notIn: [EmployeeStatus.EXITED, EmployeeStatus.PRE_JOINING] },
        },
      },
      orderBy: { effectiveFrom: 'desc' },
      select: {
        locationId: true,
        employee: {
          select: { id: true, employeeCode: true, firstName: true, lastName: true, defaultWeekOffDay: true },
        },
      },
    });
    // Overlapping assignments: the most recent one wins.
    const byEmployee = new Map<string, (typeof rows)[number]>();
    for (const r of rows) if (!byEmployee.has(r.employee.id)) byEmployee.set(r.employee.id, r);
    return [...byEmployee.values()];
  }

  /** Works the day out from punches, leave, roster and marks. Writes nothing. */
  private async computeDay(
    db: TenantClient,
    policy: Policy,
    date: string,
    scope: string[] | null,
  ): Promise<PersonDay[]> {
    const people = await this.deployed(db, date, scope);
    if (people.length === 0) return [];
    const ids = people.map((p) => p.employee.id);
    const d = dbDate(date);
    const dayStart = zonedInstant(date, '00:00', policy.timezone);
    const cutoff = zonedInstant(date, policy.cutoffTime, policy.timezone);

    const [sessions, leaves, weekOffs, marks] = await Promise.all([
      db.attendanceSession.findMany({
        where: { employeeId: { in: ids }, punchInAt: { gte: dayStart, lt: cutoff } },
        orderBy: { punchInAt: 'asc' },
        select: { employeeId: true, punchInAt: true, punchInSelfiePath: true },
      }),
      db.leaveRequest.findMany({
        where: {
          employeeId: { in: ids },
          status: RequestStatus.APPROVED,
          fromDate: { lte: d },
          toDate: { gte: d },
        },
        select: { employeeId: true },
      }),
      db.weekOff.findMany({ where: { employeeId: { in: ids }, date: d }, select: { employeeId: true } }),
      db.dayMark.findMany({
        where: { employeeId: { in: ids }, date: d },
        select: { employeeId: true, mark: true, reason: true },
      }),
    ]);

    const firstPunch = new Map<string, (typeof sessions)[number]>();
    for (const s of sessions) if (!firstPunch.has(s.employeeId)) firstPunch.set(s.employeeId, s);
    const onLeave = new Set(leaves.map((l) => l.employeeId));
    const rostered = new Set(weekOffs.map((w) => w.employeeId));
    const markOf = new Map(marks.map((m) => [m.employeeId, m]));
    const rules = await this.weekRules(db, date, [...new Set(people.map((p) => p.locationId!))]);

    return people.map(({ employee, locationId }) => {
      const mark = markOf.get(employee.id);
      const session = firstPunch.get(employee.id) ?? null;
      const punch = session?.punchInAt ?? null;
      const site = rules.get(locationId!);
      const r = resolveDay({
        punched: punch !== null,
        mark: mark?.mark ?? null,
        leadVouches: policy.leadMarksPresence,
        onLeave: onLeave.has(employee.id),
        weekOff: isWeekOff({
          date,
          rosterSet: site?.rosterSet ?? false,
          rostered: rostered.has(employee.id),
          defaultDay: employee.defaultWeekOffDay,
          weekendFullHouse: site?.weekendFullHouse ?? false,
        }),
      });
      return {
        employeeId: employee.id,
        employeeCode: employee.employeeCode,
        name: fullName(employee),
        locationId: locationId!,
        status: r.status,
        workedOnWeekOff: r.workedOnWeekOff,
        punchInAt: punch ? punch.toISOString() : null,
        selfiePath: session?.punchInSelfiePath ?? null,
        markReason: mark?.reason ?? null,
        note: null,
      };
    });
  }

  /**
   * Per site, for the week containing a date: has the lead set the roster,
   * and is the weekend full house?
   */
  private async weekRules(db: TenantClient, date: string, locationIds: string[]) {
    const [rosters, reqs] = await Promise.all([
      db.rosterWeek.findMany({
        where: { locationId: { in: locationIds }, weekStart: dbDate(mondayOf(date)) },
        select: { locationId: true },
      }),
      db.siteRequirement.findMany({
        where: { locationId: { in: locationIds }, ...effectiveOn(dbDate(date)) },
        orderBy: { effectiveFrom: 'desc' },
        select: { locationId: true, weekendFullHouse: true, minOnSite: true },
      }),
    ]);
    const set = new Set(rosters.map((r) => r.locationId));
    const out = new Map<string, { rosterSet: boolean; weekendFullHouse: boolean; minOnSite: number }>();
    for (const id of locationIds) {
      const req = reqs.find((r) => r.locationId === id);
      out.set(id, {
        rosterSet: set.has(id),
        weekendFullHouse: req?.weekendFullHouse ?? false,
        minOnSite: req?.minOnSite ?? 0,
      });
    }
    return out;
  }

  private async isFrozen(db: TenantClient, date: string): Promise<boolean> {
    return (await db.daySnapshot.count({ where: { date: dbDate(date) } })) > 0;
  }

  /**
   * Freezes a day: writes one snapshot row per deployed person. Idempotent —
   * running it twice, or two requests racing, leaves the first values in place.
   */
  async freeze(tenantId: string, date: string, now = new Date()) {
    this.valid(date);
    const db = this.prisma.forTenant(tenantId);
    const policy = await this.policy(db);
    const cutoff = zonedInstant(date, policy.cutoffTime, policy.timezone);
    if (now < cutoff) {
      throw new BadRequestException(`This day cannot be frozen before ${policy.cutoffTime}.`);
    }
    const rows = await this.computeDay(db, policy, date, null);
    const result = await db.daySnapshot.createMany({
      data: rows.map((r) => ({
        tenantId,
        employeeId: r.employeeId,
        locationId: r.locationId,
        date: dbDate(date),
        status: r.status,
        workedOnWeekOff: r.workedOnWeekOff,
        note: r.markReason,
      })),
      skipDuplicates: true,
    });
    return { date, frozen: result.count };
  }

  /** The day for a user: frozen snapshot after the cutoff, live before it. */
  private async peopleForDay(user: AuthUser, date: string) {
    this.valid(date);
    const db = this.prisma.forTenant(user.tenantId);
    const policy = await this.policy(db);
    const scope = await this.scope(db, user, date);
    const cutoffAt = zonedInstant(date, policy.cutoffTime, policy.timezone);

    let frozen = await this.isFrozen(db, date);
    if (!frozen && new Date() >= cutoffAt) {
      // First read after the cutoff freezes the day, so it happens even
      // without a scheduler. A scheduled call to POST /freeze does the same.
      await this.freeze(user.tenantId, date);
      frozen = true;
    }

    let people: PersonDay[];
    if (frozen) {
      const snaps = await db.daySnapshot.findMany({
        where: { date: dbDate(date), ...(scope ? { locationId: { in: scope } } : {}) },
        select: {
          employeeId: true, locationId: true, status: true, workedOnWeekOff: true, note: true,
          employee: { select: { employeeCode: true, firstName: true, lastName: true } },
        },
      });
      const sessions = await db.attendanceSession.findMany({
        where: {
          employeeId: { in: snaps.map((s) => s.employeeId) },
          punchInAt: { gte: zonedInstant(date, '00:00', policy.timezone), lt: cutoffAt },
        },
        orderBy: { punchInAt: 'asc' },
        select: { employeeId: true, punchInAt: true, punchInSelfiePath: true },
      });
      const firstPunch = new Map<string, (typeof sessions)[number]>();
      for (const s of sessions) if (!firstPunch.has(s.employeeId)) firstPunch.set(s.employeeId, s);
      people = snaps.map((s) => ({
        employeeId: s.employeeId,
        employeeCode: s.employee.employeeCode,
        name: fullName(s.employee),
        locationId: s.locationId,
        status: s.status as DayStatusKey,
        workedOnWeekOff: s.workedOnWeekOff,
        punchInAt: firstPunch.get(s.employeeId)?.punchInAt.toISOString() ?? null,
        selfiePath: firstPunch.get(s.employeeId)?.punchInSelfiePath ?? null,
        markReason: null,
        note: s.note,
      }));
    } else {
      people = await this.computeDay(db, policy, date, scope);
    }

    return { db, policy, scope, date, cutoffAt, mode: frozen ? ('FROZEN' as const) : ('LIVE' as const), people };
  }

  /** Site metadata — required headcount, minimum, leads — for a date. */
  private async sites(db: TenantClient, date: string, locationIds: string[]) {
    const d = dbDate(date);
    const [locations, reqs, leads] = await Promise.all([
      db.location.findMany({
        where: { id: { in: locationIds }, deletedAt: null },
        select: { id: true, code: true, name: true, city: true },
      }),
      db.siteRequirement.findMany({
        where: { locationId: { in: locationIds }, ...effectiveOn(d) },
        orderBy: { effectiveFrom: 'desc' },
      }),
      db.siteLead.findMany({
        where: { locationId: { in: locationIds }, ...effectiveOn(d) },
        select: { locationId: true, employee: { select: { id: true, firstName: true, lastName: true } } },
      }),
    ]);
    const reqOf = new Map<string, (typeof reqs)[number]>();
    for (const r of reqs) if (!reqOf.has(r.locationId)) reqOf.set(r.locationId, r);
    return locations.map((l) => ({
      ...l,
      requirement: reqOf.get(l.id) ?? null,
      leads: leads
        .filter((x) => x.locationId === l.id)
        .map((x) => ({ employeeId: x.employee.id, name: fullName(x.employee) })),
    }));
  }

  /** Every site the user can see on a date, including staffed-but-unconfigured ones. */
  private async siteIdsFor(db: TenantClient, scope: string[] | null, date: string, people: PersonDay[]) {
    if (scope) return scope;
    const d = dbDate(date);
    const configured = await db.siteRequirement.findMany({ where: effectiveOn(d), select: { locationId: true } });
    return [...new Set([...people.map((p) => p.locationId), ...configured.map((c) => c.locationId)])];
  }

  private summarise(
    date: string,
    meta: Awaited<ReturnType<DeploymentService['sites']>>,
    people: PersonDay[],
  ): SiteDay[] {
    return meta
      .map((site) => {
        const counts = countStatuses(people.filter((p) => p.locationId === site.id).map((p) => p.status));
        const req = site.requirement;
        const present = onSite(counts);
        const needToday = req ? requiredOnSite(date, counts.deployed, req.minOnSite, req.weekendFullHouse) : 0;
        return {
          locationId: site.id,
          code: site.code,
          name: site.name,
          city: site.city,
          requiredHeadcount: req?.requiredHeadcount ?? null,
          minOnSite: req?.minOnSite ?? null,
          weekendFullHouse: req?.weekendFullHouse ?? false,
          neededOnSiteToday: req ? needToday : null,
          leads: site.leads,
          counts,
          onSite: present,
          vacancies: req ? req.requiredHeadcount - counts.deployed : null,
          belowMinimum: req ? needToday > 0 && present < needToday : false,
        };
      })
      .sort((a, b) => (b.vacancies ?? 0) - (a.vacancies ?? 0) || a.name.localeCompare(b.name));
  }

  /** Today page: totals plus the site-wise split. */
  async day(user: AuthUser, date: string) {
    const { db, people, scope, mode, cutoffAt, policy } = await this.peopleForDay(user, date);
    const ids = await this.siteIdsFor(db, scope, date, people);
    const sites = this.summarise(date, await this.sites(db, date, ids), people);
    const totals = countStatuses(people.map((p) => p.status));
    return {
      date,
      mode,
      cutoffTime: policy.cutoffTime,
      cutoffAt: cutoffAt.toISOString(),
      totals,
      onSite: onSite(totals),
      requiredHeadcount: sites.reduce((n, s) => n + (s.requiredHeadcount ?? 0), 0),
      sites,
    };
  }

  /** One site's day, with names. */
  async siteDay(user: AuthUser, locationId: string, date: string) {
    const { db, people, scope, mode, cutoffAt, policy } = await this.peopleForDay(user, date);
    this.assertInScope(scope, locationId);
    const [site] = this.summarise(date, await this.sites(db, date, [locationId]), people);
    if (!site) throw new NotFoundException('Site not found.');
    const mine = people.filter((p) => p.locationId === locationId);
    const urls = await this.selfies.signedUrls(mine.map((p) => p.selfiePath).filter((x): x is string => !!x));
    const order: DayStatusKey[] = ['NOT_REPORTED', 'ABSENT', 'HALF_DAY', 'LEAVE', 'WEEK_OFF', 'PRESENT'];
    return {
      date,
      mode,
      cutoffTime: policy.cutoffTime,
      cutoffAt: cutoffAt.toISOString(),
      site,
      people: mine
        .map(({ selfiePath, ...p }) => ({ ...p, selfieUrl: selfiePath ? urls.get(selfiePath) ?? null : null }))
        .sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || a.name.localeCompare(b.name)),
    };
  }

  /** Week view: on-site / deployed per site per day, Monday to Sunday. */
  async week(user: AuthUser, anyDate: string) {
    this.valid(anyDate);
    const start = mondayOf(anyDate);
    const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
    const results = [];
    for (const date of days) results.push(await this.day(user, date));
    const siteIndex = new Map<string, { locationId: string; name: string; days: Record<string, unknown> }>();
    results.forEach((r) => {
      for (const s of r.sites) {
        if (!siteIndex.has(s.locationId)) siteIndex.set(s.locationId, { locationId: s.locationId, name: s.name, days: {} });
        siteIndex.get(s.locationId)!.days[r.date] = {
          mode: r.mode, deployed: s.counts.deployed, onSite: s.onSite,
          weekOff: s.counts.WEEK_OFF, leave: s.counts.LEAVE, belowMinimum: s.belowMinimum,
        };
      }
    });
    return { weekStart: start, days, sites: [...siteIndex.values()] };
  }

  // ------------------------------------------------------------ site lead actions

  private async locationOf(db: TenantClient, employeeId: string, date: string) {
    const a = await db.employeeAssignment.findFirst({
      where: { employeeId, locationId: { not: null }, ...effectiveOn(dbDate(date)) },
      orderBy: { effectiveFrom: 'desc' },
      select: { locationId: true },
    });
    if (!a?.locationId) throw new BadRequestException('This person is not deployed at any site on that date.');
    return a.locationId;
  }

  /** Absent or half-day. Before the cutoff only; after it, HR corrects the snapshot. */
  async mark(user: AuthUser, dto: MarkDayDto) {
    const db = this.prisma.forTenant(user.tenantId);
    const policy = await this.policy(db);
    const scope = await this.scope(db, user, dto.date);
    const locationId = await this.locationOf(db, dto.employeeId, dto.date);
    this.assertInScope(scope, locationId);

    const cutoff = zonedInstant(dto.date, policy.cutoffTime, policy.timezone);
    if (new Date() >= cutoff || (await this.isFrozen(db, dto.date))) {
      throw new ForbiddenException(`This day was frozen at ${policy.cutoffTime}. Ask HR to correct it.`);
    }
    if (dto.mark === 'PRESENT' && !policy.leadMarksPresence) {
      throw new ForbiddenException('Presence comes from punch-in at this company; leads cannot mark it.');
    }
    if (dto.mark === 'ABSENT' && !dto.reason?.trim()) {
      throw new BadRequestException('Give a reason when marking someone absent.');
    }

    const where = { employeeId_date: { employeeId: dto.employeeId, date: dbDate(dto.date) } };
    if (dto.mark === 'CLEAR') {
      await db.dayMark.deleteMany({ where: { employeeId: dto.employeeId, date: dbDate(dto.date) } });
      return { cleared: true };
    }
    return db.dayMark.upsert({
      where,
      create: {
        tenantId: user.tenantId,
        employeeId: dto.employeeId,
        locationId,
        date: dbDate(dto.date),
        mark: dto.mark,
        reason: dto.reason,
        markedBy: user.userId,
      },
      update: { mark: dto.mark, reason: dto.reason, markedBy: user.userId, locationId },
    });
  }

  /**
   * Marks everyone at a site who has no status yet as present. Leaves alone
   * anyone already present, on leave, on week-off or marked by the lead.
   */
  async markAllPresent(user: AuthUser, dto: BulkMarkDto) {
    const db = this.prisma.forTenant(user.tenantId);
    const policy = await this.policy(db);
    if (!policy.leadMarksPresence) {
      throw new ForbiddenException('Presence comes from punch-in at this company; leads cannot mark it.');
    }
    const scope = await this.scope(db, user, dto.date);
    this.assertInScope(scope, dto.locationId);
    const cutoff = zonedInstant(dto.date, policy.cutoffTime, policy.timezone);
    if (new Date() >= cutoff || (await this.isFrozen(db, dto.date))) {
      throw new ForbiddenException(`This day was frozen at ${policy.cutoffTime}. Ask HR to correct it.`);
    }
    const people = await this.computeDay(db, policy, dto.date, [dto.locationId]);
    const todo = people.filter((p) => p.status === 'NOT_REPORTED');
    await db.dayMark.createMany({
      data: todo.map((p) => ({
        tenantId: user.tenantId,
        employeeId: p.employeeId,
        locationId: dto.locationId,
        date: dbDate(dto.date),
        mark: 'PRESENT' as const,
        markedBy: user.userId,
      })),
      skipDuplicates: true,
    });
    return { marked: todo.length };
  }

  /**
   * The roster grid for one site and one week. If the lead has not set the
   * week yet, it comes pre-filled from each person's usual week-off day.
   */
  async weekOffs(user: AuthUser, locationId: string, anyDate: string) {
    this.valid(anyDate);
    const db = this.prisma.forTenant(user.tenantId);
    const start = mondayOf(anyDate);
    const scope = await this.scope(db, user, start);
    this.assertInScope(scope, locationId);
    const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));

    const people = await this.deployed(db, start, [locationId]);
    const [rows, meta, rules] = await Promise.all([
      db.weekOff.findMany({
        where: { locationId, date: { gte: dbDate(days[0]), lte: dbDate(days[6]) } },
        select: { employeeId: true, date: true },
      }),
      this.sites(db, start, [locationId]),
      this.weekRules(db, start, [locationId]),
    ]);
    if (!meta[0]) throw new NotFoundException('Site not found.');
    const rule = rules.get(locationId)!;
    const deployedCount = people.length;

    const grid = people
      .map((p) => {
        const saved = new Set(rows.filter((r) => r.employeeId === p.employee.id).map((r) => fromDbDate(r.date)));
        return {
          employeeId: p.employee.id,
          employeeCode: p.employee.employeeCode,
          name: fullName(p.employee),
          defaultWeekOffDay: p.employee.defaultWeekOffDay,
          weekOffs: days.filter((date) =>
            isWeekOff({
              date,
              rosterSet: rule.rosterSet,
              rostered: saved.has(date),
              defaultDay: p.employee.defaultWeekOffDay,
              weekendFullHouse: rule.weekendFullHouse,
            }),
          ),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    return {
      locationId,
      siteName: meta[0].name,
      weekStart: start,
      /** false: not set by the lead yet, so the grid shows usual week-off days. */
      rosterSet: rule.rosterSet,
      weekendFullHouse: rule.weekendFullHouse,
      minOnSite: rule.minOnSite,
      days: days.map((date) => ({
        date,
        weekday: WEEKDAY_NAMES[weekdayIndex(date)],
        weekOffAllowed: !(rule.weekendFullHouse && weekdayIndex(date) >= 5),
        neededOnSite: requiredOnSite(date, deployedCount, rule.minOnSite, rule.weekendFullHouse),
        off: grid.filter((g) => g.weekOffs.includes(date)).length,
      })),
      people: grid,
    };
  }

  /**
   * Sets the week's roster for a site. Refused if any day would leave fewer
   * people on site than needed, which on a full-house weekend means anyone
   * off at all. Site leads cannot change days that have already started; HR can.
   */
  async saveWeekOffs(user: AuthUser, dto: SaveWeekOffsDto) {
    const db = this.prisma.forTenant(user.tenantId);
    const policy = await this.policy(db);
    if (mondayOf(dto.weekStart) !== dto.weekStart) {
      throw new BadRequestException('weekStart must be a Monday.');
    }
    const scope = await this.scope(db, user, dto.weekStart);
    this.assertInScope(scope, dto.locationId);

    const days = Array.from({ length: 7 }, (_, i) => addDays(dto.weekStart, i));
    const today = this.today(policy);
    const editable = has(user, 'deployment.manage') ? days : days.filter((d) => d > today);
    const rule = (await this.weekRules(db, dto.weekStart, [dto.locationId])).get(dto.locationId)!;

    const people = await this.deployed(db, dto.weekStart, [dto.locationId]);
    const deployedIds = new Set(people.map((p) => p.employee.id));
    const rows: Array<{ employeeId: string; date: string }> = [];

    for (const entry of dto.entries) {
      if (!deployedIds.has(entry.employeeId)) {
        throw new BadRequestException('Someone in the roster is not deployed at this site that week.');
      }
      for (const date of new Set(entry.dates)) {
        if (!days.includes(date)) throw new BadRequestException(`${date} is not in the week of ${dto.weekStart}.`);
        if (!editable.includes(date)) {
          throw new ForbiddenException(`${date} has already started. Ask HR to change it.`);
        }
        if (rule.weekendFullHouse && weekdayIndex(date) >= 5) {
          throw new BadRequestException(
            `${WEEKDAY_NAMES[weekdayIndex(date)]} ${date} is a full-house day at this site: no week-offs on Saturday or Sunday.`,
          );
        }
        rows.push({ employeeId: entry.employeeId, date });
      }
    }

    // Days the lead can no longer change keep what they had. If the roster
    // was never set, that was each person's usual day: write it down now, so
    // setting the roster does not quietly change days already under way.
    const lockedDays = days.filter((d) => !editable.includes(d));
    const existing = await db.weekOff.findMany({
      where: { locationId: dto.locationId, date: { in: lockedDays.map(dbDate) } },
      select: { employeeId: true, date: true },
    });
    const keep: Array<{ employeeId: string; date: string }> = rule.rosterSet
      ? existing.map((e) => ({ employeeId: e.employeeId, date: fromDbDate(e.date) }))
      : people.flatMap((p) =>
          lockedDays
            .filter((date) =>
              isWeekOff({
                date,
                rosterSet: false,
                rostered: false,
                defaultDay: p.employee.defaultWeekOffDay,
                weekendFullHouse: rule.weekendFullHouse,
              }),
            )
            .map((date) => ({ employeeId: p.employee.id, date })),
        );

    const offByDate = new Map<string, number>();
    for (const r of [...keep, ...rows]) offByDate.set(r.date, (offByDate.get(r.date) ?? 0) + 1);
    const short = rosterShortfalls(days, people.length, rule.minOnSite, rule.weekendFullHouse, offByDate);
    if (short.length > 0) {
      throw new BadRequestException({
        message: `Too many week-offs on ${short.map((s) => s.date).join(', ')}: fewer than ${short[0].minOnSite} would be on site.`,
        shortfalls: short,
      });
    }

    return db.$transaction(async (tx) => {
      await tx.weekOff.deleteMany({
        where: { locationId: dto.locationId, date: { gte: dbDate(days[0]), lte: dbDate(days[6]) } },
      });
      await tx.weekOff.createMany({
        data: [...keep, ...rows].map((r) => ({
          tenantId: user.tenantId,
          employeeId: r.employeeId,
          locationId: dto.locationId,
          date: dbDate(r.date),
          createdBy: user.userId,
        })),
        skipDuplicates: true,
      });
      await tx.rosterWeek.upsert({
        where: { locationId_weekStart: { locationId: dto.locationId, weekStart: dbDate(dto.weekStart) } },
        create: {
          tenantId: user.tenantId,
          locationId: dto.locationId,
          weekStart: dbDate(dto.weekStart),
          submittedBy: user.userId,
        },
        update: { submittedBy: user.userId, submittedAt: new Date() },
      });
      return { weekStart: dto.weekStart, saved: rows.length };
    });
  }

  /** A person's usual week-off day. Site lead for their own sites, or HR. */
  async setDefaultWeekOff(user: AuthUser, employeeId: string, dto: DefaultWeekOffDto) {
    const db = this.prisma.forTenant(user.tenantId);
    const policy = await this.policy(db);
    const today = this.today(policy);
    const scope = await this.scope(db, user, today);
    const locationId = await this.locationOf(db, employeeId, today);
    this.assertInScope(scope, locationId);
    if (dto.weekday !== null && dto.weekday >= 5) {
      const rule = (await this.weekRules(db, today, [locationId])).get(locationId)!;
      if (rule.weekendFullHouse) {
        throw new BadRequestException('This site is full house on weekends. Pick a weekday, Monday to Friday.');
      }
    }
    return db.employee.update({
      where: { id: employeeId },
      data: { defaultWeekOffDay: dto.weekday },
      select: { id: true, defaultWeekOffDay: true },
    });
  }

  // ------------------------------------------------------------ HR actions

  async correct(user: AuthUser, employeeId: string, dto: CorrectDayDto) {
    const db = this.prisma.forTenant(user.tenantId);
    const snap = await db.daySnapshot.findFirst({ where: { employeeId, date: dbDate(dto.date) } });
    if (!snap) throw new NotFoundException('That day has not been frozen for this person yet.');
    return db.daySnapshot.update({
      where: { id: snap.id },
      data: { status: dto.status, note: dto.note, correctedBy: user.userId, correctedAt: new Date() },
    });
  }

  async setRequirement(user: AuthUser, locationId: string, dto: SetRequirementDto) {
    const db = this.prisma.forTenant(user.tenantId);
    const loc = await db.location.findFirst({ where: { id: locationId, deletedAt: null } });
    if (!loc) throw new NotFoundException('Site not found.');
    if ((dto.minOnSite ?? 0) > dto.requiredHeadcount) {
      throw new BadRequestException('The minimum on site cannot be more than the required headcount.');
    }
    const from = dbDate(dto.effectiveFrom);
    return db.$transaction(async (tx) => {
      await tx.siteRequirement.deleteMany({ where: { locationId, effectiveFrom: from } });
      await tx.siteRequirement.updateMany({
        where: { locationId, effectiveFrom: { lt: from }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: from } }] },
        data: { effectiveTo: dbDate(addDays(dto.effectiveFrom, -1)) },
      });
      return tx.siteRequirement.create({
        data: {
          tenantId: user.tenantId,
          locationId,
          requiredHeadcount: dto.requiredHeadcount,
          minOnSite: dto.minOnSite ?? 0,
          weekendFullHouse: dto.weekendFullHouse ?? true,
          effectiveFrom: from,
          createdBy: user.userId,
        },
      });
    });
  }

  /**
   * Names the site's lead from a date. Each site has one lead: naming a new
   * one ends the previous lead's term the day before.
   */
  async addLead(user: AuthUser, locationId: string, dto: AddLeadDto) {
    const db = this.prisma.forTenant(user.tenantId);
    const [loc, emp] = await Promise.all([
      db.location.findFirst({ where: { id: locationId, deletedAt: null } }),
      db.employee.findFirst({ where: { id: dto.employeeId, deletedAt: null } }),
    ]);
    if (!loc) throw new NotFoundException('Site not found.');
    if (!emp) throw new NotFoundException('Employee not found.');
    const from = dbDate(dto.effectiveFrom);
    return db.$transaction(async (tx) => {
      await tx.siteLead.deleteMany({ where: { locationId, effectiveFrom: { gte: from } } });
      await tx.siteLead.updateMany({
        where: { locationId, OR: [{ effectiveTo: null }, { effectiveTo: { gte: from } }] },
        data: { effectiveTo: dbDate(addDays(dto.effectiveFrom, -1)) },
      });
      return tx.siteLead.create({
        data: { tenantId: user.tenantId, locationId, employeeId: dto.employeeId, effectiveFrom: from },
      });
    });
  }

  async setPolicy(user: AuthUser, dto: SetPolicyDto) {
    const db = this.prisma.forTenant(user.tenantId);
    const data = {
      ...(dto.cutoffTime !== undefined ? { cutoffTime: dto.cutoffTime } : {}),
      ...(dto.abscondStreakDays !== undefined ? { abscondStreakDays: dto.abscondStreakDays } : {}),
      ...(dto.selfieRequired !== undefined ? { selfieRequired: dto.selfieRequired } : {}),
      ...(dto.leadMarksPresence !== undefined ? { leadMarksPresence: dto.leadMarksPresence } : {}),
    };
    if (dto.selfieRequired && !this.selfies.enabled) {
      throw new BadRequestException('Selfie storage is not set up on the server yet (SUPABASE_URL and key).');
    }
    const existing = await db.deploymentPolicy.findFirst({});
    return existing
      ? db.deploymentPolicy.update({ where: { id: existing.id }, data })
      : db.deploymentPolicy.create({ data: { tenantId: user.tenantId, ...data } });
  }

  async removeLead(user: AuthUser, locationId: string, employeeId: string, date: string) {
    this.valid(date);
    const db = this.prisma.forTenant(user.tenantId);
    const res = await db.siteLead.updateMany({
      where: { locationId, employeeId, effectiveTo: null },
      data: { effectiveTo: dbDate(date) },
    });
    return { ended: res.count };
  }

  // ------------------------------------------------------------ alerts

  /**
   * What needs attention on a date: sites with people unreported, sites below
   * their minimum, and people absent or unreported several days running.
   */
  async alerts(user: AuthUser, date: string) {
    const today = await this.day(user, date);
    const db = this.prisma.forTenant(user.tenantId);
    const policy = await this.policy(db);
    const scope = await this.scope(db, user, date);

    const alerts: Array<{ kind: string; locationId?: string; employeeId?: string; message: string }> = [];
    for (const s of today.sites) {
      if (today.mode === 'LIVE' && s.counts.NOT_REPORTED > 0) {
        alerts.push({ kind: 'NOT_REPORTED', locationId: s.locationId, message: `${s.name}: ${s.counts.NOT_REPORTED} not reported yet` });
      }
      if (s.belowMinimum) {
        alerts.push({ kind: 'BELOW_MINIMUM', locationId: s.locationId, message: `${s.name}: ${s.onSite} on site, minimum ${s.minOnSite}` });
      }
    }

    const lookback = policy.abscondStreakDays + 7;
    const snaps = await db.daySnapshot.findMany({
      where: {
        date: { gte: dbDate(addDays(date, -lookback)), lte: dbDate(date) },
        ...(scope ? { locationId: { in: scope } } : {}),
      },
      orderBy: { date: 'asc' },
      select: { employeeId: true, locationId: true, status: true, employee: { select: { firstName: true, lastName: true } } },
    });
    const byEmployee = new Map<string, typeof snaps>();
    for (const s of snaps) {
      if (!byEmployee.has(s.employeeId)) byEmployee.set(s.employeeId, []);
      byEmployee.get(s.employeeId)!.push(s);
    }
    for (const [employeeId, list] of byEmployee) {
      const streak = absenceStreak(list.map((l) => l.status as DayStatusKey));
      if (streak >= policy.abscondStreakDays) {
        alerts.push({
          kind: 'POSSIBLE_ABSCOND',
          employeeId,
          locationId: list[list.length - 1].locationId,
          message: `${fullName(list[0].employee)}: absent or unreported ${streak} days running`,
        });
      }
    }
    // At the weekend, warn about next week's rosters still on usual days.
    if (weekdayIndex(date) >= 5) {
      const nextWeek = addDays(mondayOf(date), 7);
      const ids = today.sites.map((s) => s.locationId);
      const rules = await this.weekRules(db, nextWeek, ids);
      for (const s of today.sites) {
        if (!rules.get(s.locationId)?.rosterSet) {
          alerts.push({
            kind: 'ROSTER_NOT_SET',
            locationId: s.locationId,
            message: `${s.name}: week-offs for the week of ${nextWeek} not set; usual days will apply`,
          });
        }
      }
    }
    return { date, mode: today.mode, alerts };
  }
}
