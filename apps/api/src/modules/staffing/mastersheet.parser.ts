/**
 * Reads a client mastersheet — the spreadsheet staffing teams actually keep —
 * into clean sites and people, and says plainly what it could not make sense
 * of. Pure: no database, so it can be tested against real sheets.
 *
 * Expected tabs (names matched loosely):
 *  - Candidate synopsis: Sr No, Emp Code, Full name, Location, Designation, DOJ,
 *    Status, Phone, Emergency No, Email, CTC, KYC, Reason for Exit, LWD
 *  - Location Map (optional): Sheet Location, City, Mall Name
 *  - Dashboard (optional): Location, Required, Selected, YTJ, Active, Pending, Status
 */

export type PersonStatus = 'PRE_JOINING' | 'ACTIVE' | 'ON_LEAVE' | 'NOTICE_PERIOD' | 'EXITED';

export interface Problem {
  severity: 'error' | 'warning';
  /** Spreadsheet row number as the user sees it (header = 1). */
  row?: number;
  sheet: string;
  message: string;
}

export interface ParsedSite {
  key: string;
  name: string;
  city: string | null;
  mallName: string | null;
  required: number | null;
  statusNote: string | null;
  /** What the dashboard tab claims, to compare with the people actually listed. */
  claimed: { selected: number | null; ytj: number | null; active: number | null } | null;
}

export interface ParsedPerson {
  row: number;
  code: string | null;
  codeGenerated: boolean;
  firstName: string;
  lastName: string;
  siteKey: string | null;
  designation: string | null;
  dateOfJoining: string | null;
  status: PersonStatus;
  mobile: string | null;
  altMobile: string | null;
  emergencyContact: string | null;
  email: string | null;
  monthlyCtc: number | null;
  kycStatus: string | null;
  exitReason: string | null;
  dateOfLeaving: string | null;
  absconded: boolean;
}

export interface ParsedSheet {
  sites: ParsedSite[];
  people: ParsedPerson[];
  problems: Problem[];
  /** Raw site names that were mapped to a site, and to which. */
  siteMatches: Array<{ raw: string; siteKey: string | null; how: 'exact' | 'alias' | 'contains' | 'none' | 'no-site' }>;
  /** Designation spellings merged into one. */
  designationMerges: Array<{ from: string; to: string }>;
}

export interface ParseInput {
  synopsis: string[][];
  locationMap?: string[][];
  dashboard?: string[][];
  /** User fixes from the dry run: raw location text -> site name. */
  aliases?: Record<string, string>;
}

const SYNOPSIS = 'Candidate synopsis';
const DASHBOARD = 'Dashboard';
const NO_SITE = new Set(['wfh', 'work from home', 'head office', 'ho', 'office', 'remote']);

// ---------------------------------------------------------------- small helpers

export const norm = (s: unknown): string =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const clean = (s: unknown): string => String(s ?? '').replace(/\s+/g, ' ').trim();

const tokens = (s: string): string[] => norm(s).split(' ').filter(Boolean);

/** dd/mm/yyyy, dd-mm-yyyy, dd.mm.yyyy and mixtures like 01/12.2026. Also yyyy-mm-dd. */
export function parseDate(raw: unknown): string | null {
  const s = clean(raw);
  if (!s) return null;
  let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  let y: number, mo: number, d: number;
  if (m) {
    d = +m[1];
    mo = +m[2];
    y = +m[3];
  } else if ((m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s))) {
    y = +m[1];
    mo = +m[2];
    d = +m[3];
  } else {
    return null;
  }
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

/** Indian mobile numbers: keeps the last 10 digits of each number found. */
export function parsePhones(raw: unknown): { numbers: string[]; bad: boolean } {
  const s = clean(raw);
  if (!s) return { numbers: [], bad: false };
  const parts = s.split(/[/,;|]| or /i).map((p) => p.replace(/\D/g, '')).filter(Boolean);
  const numbers: string[] = [];
  let bad = false;
  for (const p of parts) {
    const n = p.length > 10 && (p.startsWith('91') || p.startsWith('0')) ? p.slice(-10) : p;
    if (/^[6-9]\d{9}$/.test(n)) numbers.push(n);
    else bad = true;
  }
  return { numbers, bad };
}

/** "20,000", "20000", "20K", "₹20,000.00", "25 Inhand" -> 20000 etc. */
export function parseMoney(raw: unknown): number | null {
  const s = clean(raw).toLowerCase().replace(/₹|rs\.?|inr|in ?hand/g, '').trim();
  if (!s) return null;
  const k = /^(\d+(?:\.\d+)?)\s*k$/.exec(s);
  if (k) return Math.round(parseFloat(k[1]) * 1000);
  const n = parseFloat(s.replace(/,/g, ''));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n < 1000 ? n * 1000 : n); // "25" in a salary column means 25k
}

export function parseStatus(raw: unknown): PersonStatus | null {
  const s = norm(raw);
  if (!s) return null;
  if (s === 'active' || s === 'working' || s === 'joined') return 'ACTIVE';
  if (s === 'left' || s === 'exit' || s === 'exited' || s === 'resigned' || s === 'terminated' || s === 'abscond' || s === 'absconded')
    return 'EXITED';
  if (s === 'break' || s === 'on break' || s === 'leave' || s === 'on leave') return 'ON_LEAVE';
  if (s.startsWith('notice')) return 'NOTICE_PERIOD';
  if (s === 'ytj' || s === 'yet to join' || s === 'selected' || s === 'offered') return 'PRE_JOINING';
  return null;
}

export function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

const toTitle = (s: string) => s.replace(/\b([a-z])([a-z]*)/gi, (_, f: string, r: string) => f.toUpperCase() + r.toLowerCase());

/** Column index by header, matched loosely. */
function columns(header: string[], wanted: Record<string, string[]>): Record<string, number> {
  const h = header.map(norm);
  const out: Record<string, number> = {};
  for (const [key, names] of Object.entries(wanted)) {
    out[key] = h.findIndex((x) => names.some((n) => x === n || x.startsWith(n)));
  }
  return out;
}

// ---------------------------------------------------------------- the parse

export function parseMastersheet(input: ParseInput): ParsedSheet {
  const problems: Problem[] = [];
  const sites = new Map<string, ParsedSite>();
  const keyOf = (name: string) => norm(name);

  const addSite = (name: string, extra: Partial<ParsedSite> = {}) => {
    const key = keyOf(name);
    if (!key) return;
    const existing = sites.get(key);
    if (existing) {
      for (const [k, v] of Object.entries(extra)) if (v !== null && v !== undefined) (existing as any)[k] = v;
    } else {
      sites.set(key, {
        key,
        name: clean(name),
        city: null,
        mallName: null,
        required: null,
        statusNote: null,
        claimed: null,
        ...extra,
      });
    }
  };

  // Sites: location map first, then the dashboard.
  if (input.locationMap?.length) {
    const c = columns(input.locationMap[0], { name: ['sheet location', 'location'], city: ['city'], mall: ['mall'] });
    for (const r of input.locationMap.slice(1)) {
      const name = clean(r[c.name]);
      if (!name || NO_SITE.has(norm(name))) continue;
      addSite(name, { city: clean(r[c.city]) || null, mallName: clean(r[c.mall]) || null });
    }
  }
  if (input.dashboard?.length) {
    const c = columns(input.dashboard[0], {
      name: ['location'], required: ['required'], selected: ['selected'], ytj: ['ytj'], active: ['active'], note: ['status'],
    });
    input.dashboard.slice(1).forEach((r, i) => {
      const name = clean(r[c.name]);
      if (!name || norm(name) === 'total' || NO_SITE.has(norm(name))) return;
      const num = (idx: number) => (idx >= 0 && clean(r[idx]) !== '' && !isNaN(+clean(r[idx])) ? +clean(r[idx]) : null);
      const required = num(c.required);
      if (required === null) {
        problems.push({ severity: 'warning', sheet: DASHBOARD, row: i + 2, message: `${name}: no required headcount` });
      }
      addSite(name, {
        required,
        statusNote: c.note >= 0 ? clean(r[c.note]) || null : null,
        claimed: { selected: num(c.selected), ytj: num(c.ytj), active: num(c.active) },
      });
    });
  }

  // Matching raw location text from the synopsis to a site.
  const aliasMap = new Map(Object.entries(input.aliases ?? {}).map(([k, v]) => [norm(k), keyOf(v)]));
  const siteMatches = new Map<string, ParsedSheet['siteMatches'][number]>();
  const matchSite = (raw: string): string | null => {
    const n = norm(raw);
    if (siteMatches.has(n)) return siteMatches.get(n)!.siteKey;
    let result: ParsedSheet['siteMatches'][number];
    if (NO_SITE.has(n)) result = { raw: clean(raw), siteKey: null, how: 'no-site' };
    else if (aliasMap.has(n)) {
      const target = aliasMap.get(n)!;
      if (!sites.has(target)) addSite(input.aliases![Object.keys(input.aliases!).find((k) => norm(k) === n)!]);
      result = { raw: clean(raw), siteKey: target, how: 'alias' };
    } else if (sites.has(n)) result = { raw: clean(raw), siteKey: n, how: 'exact' };
    else {
      // A site whose name, city and mall together contain every word typed.
      const want = tokens(raw);
      const hits = [...sites.values()].filter((s) => {
        const have = new Set([...tokens(s.name), ...tokens(s.city ?? ''), ...tokens(s.mallName ?? '')]);
        return want.every((w) => have.has(w));
      });
      result = hits.length === 1
        ? { raw: clean(raw), siteKey: hits[0].key, how: 'contains' }
        : { raw: clean(raw), siteKey: null, how: 'none' };
      if (hits.length > 1) {
        problems.push({
          severity: 'error',
          sheet: SYNOPSIS,
          message: `"${clean(raw)}" could be any of: ${hits.map((h) => h.name).join(', ')}. Pick one.`,
        });
      } else if (hits.length === 0) {
        problems.push({ severity: 'error', sheet: SYNOPSIS, message: `"${clean(raw)}" is not a known site. Map it to one.` });
      }
    }
    siteMatches.set(n, result);
    return result.siteKey;
  };

  // People.
  const rows = input.synopsis ?? [];
  if (rows.length === 0) {
    problems.push({ severity: 'error', sheet: SYNOPSIS, message: 'The candidate synopsis tab is empty or missing.' });
    return { sites: [...sites.values()], people: [], problems, siteMatches: [], designationMerges: [] };
  }
  const c = columns(rows[0], {
    code: ['emp code', 'employee code', 'code'],
    name: ['full name', 'name', 'candidate name'],
    location: ['location'],
    designation: ['designation', 'position'],
    doj: ['doj', 'date of joining'],
    status: ['status'],
    phone: ['phone', 'contact', 'mobile'],
    emergency: ['emergency'],
    email: ['email'],
    ctc: ['ctc', 'salary', 'gross'],
    kyc: ['kyc'],
    exit: ['reason for exit', 'reason'],
    lwd: ['lwd', 'last working'],
  });
  for (const req of ['name', 'location', 'status'] as const) {
    if (c[req] < 0) problems.push({ severity: 'error', sheet: SYNOPSIS, message: `No "${req}" column found in the header row.` });
  }

  const people: ParsedPerson[] = [];
  const seenCodes = new Map<string, number>();
  const cell = (r: string[], idx: number) => (idx >= 0 ? clean(r[idx]) : '');

  rows.slice(1).forEach((r, i) => {
    const row = i + 2;
    const name = cell(r, c.name);
    const rawCode = cell(r, c.code).toUpperCase();
    const rawLoc = cell(r, c.location);
    if (!name && !rawLoc) {
      if (rawCode) problems.push({ severity: 'warning', sheet: SYNOPSIS, row, message: `${rawCode}: empty row, skipped` });
      return;
    }
    if (!name) {
      problems.push({ severity: 'error', sheet: SYNOPSIS, row, message: `${rawCode || 'Row'}: no name, skipped` });
      return;
    }
    const status = parseStatus(cell(r, c.status));
    if (!status) {
      problems.push({ severity: 'error', sheet: SYNOPSIS, row, message: `${name}: status "${cell(r, c.status)}" not understood, skipped` });
      return;
    }
    if (rawCode) {
      if (seenCodes.has(rawCode)) {
        problems.push({ severity: 'error', sheet: SYNOPSIS, row, message: `${name}: code ${rawCode} already used on row ${seenCodes.get(rawCode)}, skipped` });
        return;
      }
      seenCodes.set(rawCode, row);
    }

    const siteKey = rawLoc ? matchSite(rawLoc) : null;
    if (!rawLoc && status !== 'EXITED') {
      problems.push({ severity: 'warning', sheet: SYNOPSIS, row, message: `${name}: no location` });
    }

    const rawDoj = cell(r, c.doj);
    const doj = parseDate(rawDoj);
    if (!doj && status !== 'EXITED') {
      problems.push({
        severity: 'warning', sheet: SYNOPSIS, row,
        message: rawDoj ? `${name}: joining date "${rawDoj}" not understood` : `${name}: no joining date`,
      });
    }

    const phones = parsePhones(cell(r, c.phone));
    if (phones.bad) problems.push({ severity: 'warning', sheet: SYNOPSIS, row, message: `${name}: phone "${cell(r, c.phone)}" looks wrong` });
    const emergency = parsePhones(cell(r, c.emergency));

    const rawEmail = cell(r, c.email).toLowerCase();
    const email = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(rawEmail) ? rawEmail : null;
    if (rawEmail && !email && norm(rawEmail) !== 'left') {
      problems.push({ severity: 'warning', sheet: SYNOPSIS, row, message: `${name}: email "${rawEmail}" looks wrong` });
    }

    const rawCtc = cell(r, c.ctc);
    const ctc = parseMoney(rawCtc);
    if (rawCtc && ctc === null) problems.push({ severity: 'warning', sheet: SYNOPSIS, row, message: `${name}: CTC "${rawCtc}" not understood` });

    const exitReason = cell(r, c.exit) || null;
    const parts = name.split(' ');
    people.push({
      row,
      code: rawCode || null,
      codeGenerated: false,
      firstName: toTitle(parts[0]),
      lastName: toTitle(parts.slice(1).join(' ')),
      siteKey,
      designation: cell(r, c.designation) || null,
      dateOfJoining: doj,
      status,
      mobile: phones.numbers[0] ?? null,
      altMobile: phones.numbers[1] ?? null,
      emergencyContact: emergency.numbers[0] ?? null,
      email,
      monthlyCtc: ctc,
      kycStatus: cell(r, c.kyc) || null,
      exitReason,
      dateOfLeaving: parseDate(cell(r, c.lwd)),
      absconded: /abscond/i.test(exitReason ?? ''),
    });
  });

  // Designations: merge spelling slips into the most common spelling.
  const designationMerges: Array<{ from: string; to: string }> = [];
  const counts = new Map<string, { label: string; n: number }>();
  for (const p of people) {
    if (!p.designation) continue;
    const k = norm(p.designation);
    const e = counts.get(k) ?? { label: toTitle(clean(p.designation)), n: 0 };
    e.n += 1;
    counts.set(k, e);
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1].n - a[1].n);
  const canonical = new Map<string, string>();
  for (const [k, v] of ranked) {
    const near = [...canonical.entries()].find(([ck]) => ck !== k && levenshtein(ck, k) <= Math.max(2, Math.floor(ck.length / 5)));
    if (near) {
      canonical.set(k, near[1]);
      designationMerges.push({ from: v.label, to: near[1] });
    } else canonical.set(k, v.label);
  }
  for (const p of people) if (p.designation) p.designation = canonical.get(norm(p.designation)) ?? p.designation;

  // Compare the dashboard's claims with the people listed.
  for (const s of sites.values()) {
    if (!s.claimed) continue;
    const here = people.filter((p) => p.siteKey === s.key);
    const active = here.filter((p) => p.status === 'ACTIVE' || p.status === 'NOTICE_PERIOD').length;
    const ytj = here.filter((p) => p.status === 'PRE_JOINING').length;
    if (s.claimed.active !== null && s.claimed.active !== active) {
      problems.push({ severity: 'warning', sheet: DASHBOARD, message: `${s.name}: dashboard says ${s.claimed.active} active, synopsis lists ${active}` });
    }
    if (s.claimed.ytj && s.claimed.ytj !== ytj) {
      problems.push({ severity: 'warning', sheet: DASHBOARD, message: `${s.name}: dashboard says ${s.claimed.ytj} yet to join, synopsis lists ${ytj} — add them to the synopsis` });
    }
  }

  return { sites: [...sites.values()], people, problems, siteMatches: [...siteMatches.values()], designationMerges };
}

/**
 * Gives people without a code the next free codes after the highest in use,
 * keeping the sheet's prefix (KD32 -> KD137). Codes already known for the
 * same mobile or email are reused, so re-importing does not create twins.
 */
export function assignCodes(
  people: ParsedPerson[],
  existing: Array<{ code: string; mobile: string | null; email: string | null }>,
  problems: Problem[],
): void {
  const all = [...existing.map((e) => e.code), ...people.map((p) => p.code).filter(Boolean)] as string[];
  // The prefix most codes use, and the highest number under it.
  const byPrefix = new Map<string, { n: number; max: number }>();
  for (const code of all) {
    const m = /^([A-Z]+)-?(\d+)$/.exec(code);
    if (!m) continue;
    const e = byPrefix.get(m[1]) ?? { n: 0, max: 0 };
    e.n += 1;
    e.max = Math.max(e.max, +m[2]);
    byPrefix.set(m[1], e);
  }
  const top = [...byPrefix.entries()].sort((x, y) => y[1].n - x[1].n)[0];
  const best = { prefix: top?.[0] ?? 'EMP', max: top?.[1].max ?? 0 };
  let next = best.max;
  for (const p of people) {
    if (p.code) continue;
    const known = existing.find((e) => (p.mobile && e.mobile === p.mobile) || (p.email && e.email === p.email));
    if (known) {
      p.code = known.code;
      continue;
    }
    next += 1;
    p.code = `${best.prefix}${next}`;
    p.codeGenerated = true;
    problems.push({ severity: 'warning', sheet: SYNOPSIS, row: p.row, message: `${p.firstName} ${p.lastName}: no Emp Code, given ${p.code}` });
  }
}
