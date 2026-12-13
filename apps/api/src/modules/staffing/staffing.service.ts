import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { EmployeeStatus, EmploymentType, LocationType } from '@prisma/client';
import * as ExcelJS from 'exceljs';
import { PrismaService, TenantClient } from '../../common/prisma/prisma.service';
import { AuthUser } from '../../common/decorators';
import { addDays, dbDate, localDate } from '../deployment/deployment.rules';
import { assignCodes, norm, parseMastersheet, ParsedPerson, ParsedSheet } from './mastersheet.parser';

const has = (user: AuthUser, key: string) => user.permissions.includes(key) || user.permissions.includes('*');

const today = () => localDate(new Date(), 'Asia/Kolkata');

const effectiveOn = (d: Date) => ({
  effectiveFrom: { lte: d },
  OR: [{ effectiveTo: null }, { effectiveTo: { gte: d } }],
});

/** A cell as the user sees it: dates as dd/mm/yyyy, formulas as their result. */
function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    const d = String(v.getUTCDate()).padStart(2, '0');
    const m = String(v.getUTCMonth() + 1).padStart(2, '0');
    return `${d}/${m}/${v.getUTCFullYear()}`;
  }
  if (typeof v === 'object') {
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue);
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('text' in v) return String(v.text);
    if ('error' in v) return '';
  }
  return String(v);
}

function sheetRows(ws: ExcelJS.Worksheet | undefined): string[][] {
  if (!ws) return [];
  const rows: string[][] = [];
  ws.eachRow({ includeEmpty: true }, (row, n) => {
    const out: string[] = [];
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      out[col - 1] = cellText(cell.value);
    });
    rows[n - 1] = Array.from(out, (x) => x ?? '');
  });
  return Array.from(rows, (r) => r ?? []);
}

const slug = (s: string) =>
  s.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'SITE';

export interface ImportPlan {
  dryRun: boolean;
  counts: {
    sitesNew: number;
    sitesUpdated: number;
    headcountChanges: number;
    peopleNew: number;
    peopleUpdated: number;
    transfers: number;
    peopleUnchanged: number;
    skipped: number;
  };
  problems: ParsedSheet['problems'];
  /** Site names in the sheet that need the user to say which site they mean. */
  unresolved: string[];
  siteNames: string[];
  siteMatches: ParsedSheet['siteMatches'];
  designationMerges: ParsedSheet['designationMerges'];
  people: Array<{ row: number; code: string; name: string; site: string | null; status: string; action: string }>;
}

@Injectable()
export class StaffingService {
  constructor(private readonly prisma: PrismaService) {}

  // ------------------------------------------------------------ import

  async readWorkbook(base64: string): Promise<{ synopsis: string[][]; locationMap: string[][]; dashboard: string[][] }> {
    const buf = Buffer.from(base64.replace(/^data:[^,]+,/, ''), 'base64');
    if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
      throw new BadRequestException('That is not an .xlsx file. In Google Sheets: File → Download → Microsoft Excel.');
    }
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(buf as unknown as ArrayBuffer);
    } catch {
      throw new BadRequestException('The Excel file could not be read.');
    }
    const find = (...names: string[]) =>
      wb.worksheets.find((w) => names.some((n) => norm(w.name).includes(n)));
    const synopsisSheet = find('candidate synopsis', 'synopsis', 'employees', 'master');
    if (!synopsisSheet) {
      throw new BadRequestException(
        `No "Candidate synopsis" tab found. Tabs in the file: ${wb.worksheets.map((w) => w.name).join(', ')}`,
      );
    }
    return {
      synopsis: sheetRows(synopsisSheet),
      locationMap: sheetRows(find('location map')),
      dashboard: sheetRows(find('dashboard')),
    };
  }

  /**
   * Imports a mastersheet. With dryRun it only reports what would change and
   * what it could not understand; nothing is written.
   */
  async importMastersheet(
    user: AuthUser,
    sheets: { synopsis: string[][]; locationMap?: string[][]; dashboard?: string[][] },
    aliases: Record<string, string>,
    dryRun: boolean,
  ): Promise<ImportPlan> {
    if (!has(user, 'deployment.manage')) throw new ForbiddenException('Only HR can import the mastersheet.');
    const db = this.prisma.forTenant(user.tenantId);
    const parsed = parseMastersheet({ ...sheets, aliases });

    const existingPeople = await db.employee.findMany({
      where: { deletedAt: null },
      select: {
        id: true, employeeCode: true, mobile: true, personalEmail: true, status: true, firstName: true, lastName: true,
        altMobile: true, emergencyContact: true, monthlyCtc: true, kycStatus: true, exitReason: true, absconded: true,
        dateOfJoining: true, dateOfLeaving: true,
      },
    });
    assignCodes(
      parsed.people,
      existingPeople.map((e) => ({ code: e.employeeCode, mobile: e.mobile, email: e.personalEmail })),
      parsed.problems,
    );

    const date = today();
    const d = dbDate(date);
    const [locations, requirements, designations, assignments] = await Promise.all([
      db.location.findMany({ where: { deletedAt: null } }),
      db.siteRequirement.findMany({ where: effectiveOn(d), orderBy: { effectiveFrom: 'desc' } }),
      db.designation.findMany({ where: { deletedAt: null } }),
      db.employeeAssignment.findMany({ where: { effectiveTo: null }, orderBy: { effectiveFrom: 'desc' } }),
    ]);
    const locByKey = new Map(locations.map((l) => [norm(l.name), l]));
    const reqOf = (locationId: string) => requirements.find((r) => r.locationId === locationId);
    const currentAssignment = (employeeId: string) => assignments.find((a) => a.employeeId === employeeId);
    const byCode = new Map(existingPeople.map((e) => [e.employeeCode.toUpperCase(), e]));
    const siteByKey = new Map(parsed.sites.map((s) => [s.key, s]));

    const counts = { sitesNew: 0, sitesUpdated: 0, headcountChanges: 0, peopleNew: 0, peopleUpdated: 0, transfers: 0, peopleUnchanged: 0, skipped: 0 };
    for (const s of parsed.sites) {
      const loc = locByKey.get(s.key);
      if (!loc) counts.sitesNew += 1;
      else if ((s.city && s.city !== loc.city) || (s.mallName && s.mallName !== loc.mallName) || (s.statusNote ?? null) !== (loc.statusNote ?? null))
        counts.sitesUpdated += 1;
      if (s.required !== null && (!loc || reqOf(loc.id)?.requiredHeadcount !== s.required)) counts.headcountChanges += 1;
    }

    const planPeople: ImportPlan['people'] = [];
    const changes = (p: ParsedPerson, e: (typeof existingPeople)[number]) =>
      e.status !== p.status ||
      e.firstName !== p.firstName ||
      e.lastName !== p.lastName ||
      (p.mobile && p.mobile !== e.mobile) ||
      (p.altMobile && p.altMobile !== e.altMobile) ||
      (p.emergencyContact && p.emergencyContact !== e.emergencyContact) ||
      (p.email && p.email !== e.personalEmail) ||
      (p.monthlyCtc && p.monthlyCtc !== e.monthlyCtc) ||
      (p.kycStatus && p.kycStatus !== e.kycStatus) ||
      (p.exitReason && p.exitReason !== e.exitReason) ||
      p.absconded !== e.absconded ||
      (p.dateOfLeaving && p.dateOfLeaving !== e.dateOfLeaving?.toISOString().slice(0, 10));
    for (const p of parsed.people) {
      const e = byCode.get(p.code!.toUpperCase());
      const siteName = p.siteKey ? siteByKey.get(p.siteKey)?.name ?? null : null;
      let action: string;
      if (!e) {
        action = 'new';
        counts.peopleNew += 1;
      } else {
        const cur = currentAssignment(e.id);
        const loc = p.siteKey ? locByKey.get(p.siteKey) : undefined;
        const moved = p.siteKey && (!loc || cur?.locationId !== loc.id);
        if (moved) {
          action = 'transfer';
          counts.transfers += 1;
        } else if (changes(p, e)) {
          action = 'update';
          counts.peopleUpdated += 1;
        } else {
          action = 'unchanged';
          counts.peopleUnchanged += 1;
        }
      }
      planPeople.push({ row: p.row, code: p.code!, name: `${p.firstName} ${p.lastName}`.trim(), site: siteName, status: p.status, action });
    }
    counts.skipped = parsed.problems.filter((x) => x.message.endsWith('skipped')).length;

    const plan: ImportPlan = {
      dryRun,
      counts,
      problems: parsed.problems,
      unresolved: parsed.siteMatches.filter((m) => m.how === 'none').map((m) => m.raw),
      siteNames: parsed.sites.map((s) => s.name).sort(),
      siteMatches: parsed.siteMatches,
      designationMerges: parsed.designationMerges,
      people: planPeople,
    };
    if (dryRun) return plan;

    await db.$transaction(
      async (tx) => this.apply(tx as unknown as TenantClient, user, parsed, { locByKey, reqOf, byCode, designations, currentAssignment, date }),
      { timeout: 120_000, maxWait: 10_000 },
    );
    return plan;
  }

  private async apply(
    tx: TenantClient,
    user: AuthUser,
    parsed: ParsedSheet,
    ctx: {
      locByKey: Map<string, { id: string; name: string; city: string | null; mallName: string | null; statusNote: string | null }>;
      reqOf: (locationId: string) => { requiredHeadcount: number; minOnSite: number; weekendFullHouse: boolean; effectiveFrom: Date } | undefined;
      byCode: Map<string, { id: string }>;
      designations: Array<{ id: string; name: string; code: string }>;
      currentAssignment: (employeeId: string) => { id: string; locationId: string | null; designationId: string | null; effectiveFrom: Date } | undefined;
      date: string;
    },
  ) {
    const { tenantId, userId } = user;
    const d = dbDate(ctx.date);
    const usedCodes = new Set((await tx.location.findMany({ select: { code: true } })).map((l) => l.code));

    // Sites and their headcount.
    const siteId = new Map<string, string>();
    for (const s of parsed.sites) {
      let loc = ctx.locByKey.get(s.key);
      if (!loc) {
        let code = slug(s.name);
        for (let i = 2; usedCodes.has(code); i++) code = `${slug(s.name).slice(0, 29)}-${i}`;
        usedCodes.add(code);
        loc = await tx.location.create({
          data: { tenantId, code, name: s.name, type: LocationType.CLIENT_SITE, city: s.city, mallName: s.mallName, statusNote: s.statusNote },
        });
      } else {
        await tx.location.update({
          where: { id: loc.id },
          data: {
            ...(s.city ? { city: s.city } : {}),
            ...(s.mallName ? { mallName: s.mallName } : {}),
            ...(s.statusNote !== null ? { statusNote: s.statusNote } : {}),
          },
        });
      }
      siteId.set(s.key, loc.id);

      if (s.required !== null) {
        const req = ctx.reqOf(loc.id);
        if (!req) {
          const joins = parsed.people.filter((p) => p.siteKey === s.key && p.dateOfJoining).map((p) => p.dateOfJoining!).sort();
          await tx.siteRequirement.create({
            data: { tenantId, locationId: loc.id, requiredHeadcount: s.required, effectiveFrom: dbDate(joins[0] ?? ctx.date), createdBy: userId },
          });
        } else if (req.requiredHeadcount !== s.required) {
          // Same day: correct it. Otherwise close the old figure and start the new one today.
          if (req.effectiveFrom.getTime() === d.getTime()) {
            await tx.siteRequirement.updateMany({ where: { locationId: loc.id, effectiveFrom: d }, data: { requiredHeadcount: s.required } });
          } else {
            await tx.siteRequirement.updateMany({
              where: { locationId: loc.id, effectiveTo: null },
              data: { effectiveTo: dbDate(addDays(ctx.date, -1)) },
            });
            await tx.siteRequirement.create({
              data: {
                tenantId, locationId: loc.id, requiredHeadcount: s.required, minOnSite: req.minOnSite,
                weekendFullHouse: req.weekendFullHouse, effectiveFrom: d, createdBy: userId,
              },
            });
          }
        }
      }
    }

    // Designations.
    const designationId = new Map(ctx.designations.map((x) => [norm(x.name), x.id]));
    const usedDesig = new Set(ctx.designations.map((x) => x.code));
    for (const name of new Set(parsed.people.map((p) => p.designation).filter(Boolean) as string[])) {
      if (designationId.has(norm(name))) continue;
      let code = slug(name);
      for (let i = 2; usedDesig.has(code); i++) code = `${slug(name).slice(0, 29)}-${i}`;
      usedDesig.add(code);
      const created = await tx.designation.create({ data: { tenantId, code, name } });
      designationId.set(norm(name), created.id);
    }

    // People and where they work.
    for (const p of parsed.people) {
      const loc = p.siteKey ? siteId.get(p.siteKey) ?? null : null;
      const desig = p.designation ? designationId.get(norm(p.designation)) ?? null : null;
      const fields = {
        firstName: p.firstName,
        lastName: p.lastName,
        status: p.status as EmployeeStatus,
        absconded: p.absconded,
        ...(p.mobile ? { mobile: p.mobile } : {}),
        ...(p.altMobile ? { altMobile: p.altMobile } : {}),
        ...(p.emergencyContact ? { emergencyContact: p.emergencyContact } : {}),
        ...(p.email ? { personalEmail: p.email } : {}),
        ...(p.monthlyCtc ? { monthlyCtc: p.monthlyCtc } : {}),
        ...(p.kycStatus ? { kycStatus: p.kycStatus } : {}),
        ...(p.exitReason ? { exitReason: p.exitReason } : {}),
        ...(p.dateOfLeaving ? { dateOfLeaving: dbDate(p.dateOfLeaving) } : {}),
      };
      const existing = ctx.byCode.get(p.code!.toUpperCase());
      if (!existing) {
        const joined = p.dateOfJoining ?? ctx.date;
        const emp = await tx.employee.create({
          data: {
            tenantId,
            employeeCode: p.code!,
            dateOfJoining: dbDate(joined),
            employmentType: EmploymentType.CONTRACT,
            createdBy: userId,
            ...fields,
          },
        });
        if (loc || desig) {
          await tx.employeeAssignment.create({
            data: {
              tenantId, employeeId: emp.id, locationId: loc, designationId: desig, effectiveFrom: dbDate(joined),
              reason: 'Imported from mastersheet', createdBy: userId,
            },
          });
        }
        continue;
      }

      await tx.employee.update({ where: { id: existing.id }, data: { ...fields, updatedBy: userId } });
      if (!p.siteKey && !desig) continue; // nothing known about placement: leave it as it is
      const cur = ctx.currentAssignment(existing.id);
      const nextLoc = p.siteKey ? loc : cur?.locationId ?? null;
      const nextDesig = desig ?? cur?.designationId ?? null;
      if (cur && cur.locationId === nextLoc && cur.designationId === nextDesig) continue;
      if (cur && cur.effectiveFrom.getTime() >= d.getTime()) {
        await tx.employeeAssignment.update({ where: { id: cur.id }, data: { locationId: nextLoc, designationId: nextDesig } });
        continue;
      }
      if (cur) {
        await tx.employeeAssignment.update({ where: { id: cur.id }, data: { effectiveTo: dbDate(addDays(ctx.date, -1)) } });
      }
      await tx.employeeAssignment.create({
        data: {
          tenantId, employeeId: existing.id, locationId: nextLoc, designationId: nextDesig,
          effectiveFrom: cur ? d : dbDate(p.dateOfJoining ?? ctx.date),
          reason: 'Mastersheet import', createdBy: userId,
        },
      });
    }
  }

  // ------------------------------------------------------------ dashboard

  /**
   * The mastersheet dashboard, kept by the system: per site, required,
   * yet to join, active, on break, open positions, and this month's exits.
   */
  async dashboard(user: AuthUser) {
    const db = this.prisma.forTenant(user.tenantId);
    const date = today();
    const d = dbDate(date);
    let scope: string[] | null = null;
    if (!has(user, 'deployment.view_all')) {
      if (!has(user, 'deployment.lead') || !user.employeeId) throw new ForbiddenException('You do not have access to staffing.');
      scope = (await db.siteLead.findMany({ where: { employeeId: user.employeeId, ...effectiveOn(d) }, select: { locationId: true } })).map(
        (l) => l.locationId,
      );
    }
    const monthStart = dbDate(`${date.slice(0, 7)}-01`);
    const [reqs, assigns, leads] = await Promise.all([
      db.siteRequirement.findMany({ where: { ...effectiveOn(d), ...(scope ? { locationId: { in: scope } } : {}) } }),
      db.employeeAssignment.findMany({
        where: { effectiveTo: null, locationId: scope ? { in: scope } : { not: null }, employee: { deletedAt: null } },
        orderBy: { effectiveFrom: 'desc' },
        select: {
          employeeId: true, locationId: true,
          employee: { select: { status: true, absconded: true, dateOfLeaving: true } },
        },
      }),
      db.siteLead.findMany({
        where: { ...effectiveOn(d), ...(scope ? { locationId: { in: scope } } : {}) },
        select: { locationId: true, employee: { select: { firstName: true, lastName: true } } },
      }),
    ]);
    const ids = [...new Set([...reqs.map((r) => r.locationId), ...assigns.map((a) => a.locationId!)])];
    const locations = await db.location.findMany({
      where: { id: { in: ids }, deletedAt: null },
      select: { id: true, name: true, city: true, mallName: true, statusNote: true },
    });
    const seen = new Set<string>();
    const latest = assigns.filter((a) => (seen.has(a.employeeId) ? false : (seen.add(a.employeeId), true)));

    const rows = locations.map((l) => {
      const here = latest.filter((a) => a.locationId === l.id).map((a) => a.employee);
      const n = (f: (e: (typeof here)[number]) => boolean) => here.filter(f).length;
      const active = n((e) => e.status === 'ACTIVE' || e.status === 'NOTICE_PERIOD');
      const ytj = n((e) => e.status === 'PRE_JOINING');
      const required = reqs.find((r) => r.locationId === l.id)?.requiredHeadcount ?? null;
      const lead = leads.find((x) => x.locationId === l.id);
      return {
        locationId: l.id,
        name: l.name,
        city: l.city,
        mallName: l.mallName,
        lead: lead ? `${lead.employee.firstName} ${lead.employee.lastName}`.trim() : null,
        required,
        selected: active + ytj,
        ytj,
        active,
        onNotice: n((e) => e.status === 'NOTICE_PERIOD'),
        onBreak: n((e) => e.status === 'ON_LEAVE' || e.status === 'SUSPENDED'),
        open: required === null ? null : Math.max(0, required - active - ytj),
        leftThisMonth: n((e) => e.status === 'EXITED' && !!e.dateOfLeaving && e.dateOfLeaving >= monthStart),
        abscondedThisMonth: n((e) => e.status === 'EXITED' && e.absconded && !!e.dateOfLeaving && e.dateOfLeaving >= monthStart),
        statusNote: l.statusNote,
      };
    });
    rows.sort((a, b) => (b.open ?? 0) - (a.open ?? 0) || a.name.localeCompare(b.name));
    const sum = (k: 'required' | 'selected' | 'ytj' | 'active' | 'open' | 'onBreak' | 'leftThisMonth' | 'abscondedThisMonth') =>
      rows.reduce((t, r) => t + (r[k] ?? 0), 0);
    return {
      date,
      totals: {
        required: sum('required'), selected: sum('selected'), ytj: sum('ytj'), active: sum('active'),
        open: sum('open'), onBreak: sum('onBreak'), leftThisMonth: sum('leftThisMonth'), abscondedThisMonth: sum('abscondedThisMonth'),
      },
      sites: rows,
    };
  }

  async setStatusNote(user: AuthUser, locationId: string, note: string | null) {
    if (!has(user, 'deployment.manage')) throw new ForbiddenException('Only HR can edit site notes.');
    const db = this.prisma.forTenant(user.tenantId);
    const res = await db.location.updateMany({ where: { id: locationId, deletedAt: null }, data: { statusNote: note } });
    if (res.count === 0) throw new BadRequestException('Site not found.');
    return { locationId, statusNote: note };
  }
}
