import {
  BadRequestException, ConflictException, ForbiddenException, GoneException, Injectable, NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { EmployeeStatus, EmploymentType, Gender, InviteStatus, Prisma } from '@prisma/client';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'crypto';
import { PrismaService, TenantClient } from '../../common/prisma/prisma.service';
import { AuthUser } from '../../common/decorators';
import { SelfieStorageService, decodeFile } from '../../common/storage/selfie-storage.service';
import { encryptField, encryptionReady } from '../../common/crypto/field-crypto';
import { addDays, dbDate, localDate } from '../deployment/deployment.rules';
import { CodeSender } from './code-sender';
import {
  checkForm, DOC_KINDS, DocKind, JoinForm, mobileValid, REQUIRED_DOCS, tenDigits,
} from './onboarding.rules';

const BUCKET = process.env.ONBOARDING_BUCKET ?? 'onboarding-docs';
const LINK_DAYS = Number(process.env.JOIN_LINK_DAYS ?? 7);
const CODE_MINUTES_SENT = 10;
const MAX_CODE_ATTEMPTS = 5;
const MAX_CODES_SENT = 5;
const SESSION_HOURS = 3;
const MAX_DOC_BYTES = 1_400_000;

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const today = () => localDate(new Date(), 'Asia/Kolkata');
const has = (u: AuthUser, k: string) => u.permissions.includes(k) || u.permissions.includes('*');
const OPEN: InviteStatus[] = ['SENT', 'VERIFIED', 'SUBMITTED', 'RETURNED'];

/** What is kept in invite.data: the form minus raw Aadhaar and account numbers. */
interface Stored extends Omit<JoinForm, 'aadhaarNumber' | 'accountNumber' | 'accountNumberConfirm'> {
  aadhaarLast4?: string;
  aadhaarHash?: string;
  accountLast4?: string;
  accountEncrypted?: string;
}

const SIX = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

/** Next code in the series most codes use: KD136 -> KD137. */
export function nextEmployeeCode(codes: string[]): string {
  const byPrefix = new Map<string, { n: number; max: number }>();
  for (const c of codes) {
    const m = /^([A-Z]+)-?(\d+)$/.exec(c.toUpperCase());
    if (!m) continue;
    const e = byPrefix.get(m[1]) ?? { n: 0, max: 0 };
    e.n += 1;
    e.max = Math.max(e.max, +m[2]);
    byPrefix.set(m[1], e);
  }
  const top = [...byPrefix.entries()].sort((a, b) => b[1].n - a[1].n)[0];
  return top ? `${top[0]}${top[1].max + 1}` : 'EMP1';
}

@Injectable()
export class OnboardingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: SelfieStorageService,
    private readonly sender: CodeSender,
  ) {}

  private guard(user: AuthUser) {
    if (!has(user, 'onboarding.manage')) throw new ForbiddenException('Only HR can manage joining links.');
  }

  private webUrl() {
    return (process.env.WEB_URL ?? process.env.CORS_ORIGINS?.split(',')[0] ?? 'http://localhost:3000').replace(/\/$/, '');
  }

  // ================================================================ HR side

  async createInvite(
    user: AuthUser,
    dto: { name: string; mobile: string; locationId?: string; designationId?: string; expectedJoining?: string; monthlyCtc?: number },
  ) {
    this.guard(user);
    if (!encryptionReady()) {
      throw new BadRequestException('Bank details cannot be stored safely yet: FIELD_ENCRYPTION_KEY is not set on the server.');
    }
    if (!this.storage.enabled) throw new BadRequestException('Document storage is not set up on the server (SUPABASE_URL and key).');
    const mobile = tenDigits(dto.mobile);
    if (!mobileValid(mobile)) throw new BadRequestException('Enter a 10-digit mobile number.');
    const db = this.prisma.forTenant(user.tenantId);
    const open = await db.onboardingInvite.findFirst({ where: { mobile, status: { in: OPEN } } });
    if (open) throw new ConflictException(`${open.name} already has an open joining link for this number. Revoke it first.`);
    if (dto.locationId && !(await db.location.findFirst({ where: { id: dto.locationId, deletedAt: null } }))) {
      throw new BadRequestException('Site not found.');
    }

    const token = randomBytes(24).toString('base64url');
    const manual = this.sender.mode === 'manual';
    const code = manual ? SIX() : null;
    const expiresAt = new Date(Date.now() + LINK_DAYS * 86_400_000);
    const invite = await db.onboardingInvite.create({
      data: {
        tenantId: user.tenantId,
        tokenHash: sha(token),
        name: dto.name.trim(),
        mobile,
        locationId: dto.locationId ?? null,
        designationId: dto.designationId ?? null,
        expectedJoining: dto.expectedJoining ? dbDate(dto.expectedJoining) : null,
        monthlyCtc: dto.monthlyCtc ?? null,
        expiresAt,
        codeHash: code ? sha(code) : null,
        codeExpiresAt: code ? expiresAt : null,
        createdBy: user.userId,
      },
    });
    return { invite: this.summary(invite), ...this.share(invite.name, mobile, token, code) };
  }

  /** The link, the code (manual mode only) and a ready WhatsApp message. Shown once. */
  private share(name: string, mobile: string, token: string, code: string | null) {
    const link = `${this.webUrl()}/join/${token}`;
    const first = name.split(' ')[0];
    const text = code
      ? `Namaste ${first}, welcome! Please fill your joining details and upload your documents here: ${link}\nYour code: ${code}\nThe link works for ${LINK_DAYS} days. Do not share the code with anyone.`
      : `Namaste ${first}, welcome! Please fill your joining details and upload your documents here: ${link}\nYou will get a code on this number when you open it. The link works for ${LINK_DAYS} days.`;
    return {
      link,
      code,
      delivery: this.sender.mode,
      whatsappUrl: `https://wa.me/91${mobile}?text=${encodeURIComponent(text)}`,
      message: text,
    };
  }

  /** A new link and code for an open invite; the old link stops working. */
  async reissue(user: AuthUser, id: string) {
    this.guard(user);
    const db = this.prisma.forTenant(user.tenantId);
    const inv = await db.onboardingInvite.findFirst({ where: { id } });
    if (!inv) throw new NotFoundException('Joining link not found.');
    if (!OPEN.includes(inv.status)) throw new BadRequestException('This link is closed.');
    const token = randomBytes(24).toString('base64url');
    const code = this.sender.mode === 'manual' ? SIX() : null;
    const expiresAt = new Date(Date.now() + LINK_DAYS * 86_400_000);
    await db.onboardingInvite.update({
      where: { id },
      data: {
        tokenHash: sha(token), expiresAt, codeHash: code ? sha(code) : null, codeExpiresAt: code ? expiresAt : null,
        codeAttempts: 0, codesSent: 0, sessionHash: null, sessionExpiresAt: null,
      },
    });
    return this.share(inv.name, inv.mobile, token, code);
  }

  private summary(inv: { id: string; name: string; mobile: string; status: InviteStatus; expiresAt: Date; submittedAt: Date | null; createdAt: Date; locationId: string | null; expectedJoining: Date | null; employeeId: string | null; reviewNote: string | null }) {
    return {
      id: inv.id,
      name: inv.name,
      mobile: inv.mobile,
      status: inv.status,
      expired: OPEN.includes(inv.status) && inv.status !== 'SUBMITTED' && inv.expiresAt < new Date(),
      expiresAt: inv.expiresAt,
      submittedAt: inv.submittedAt,
      createdAt: inv.createdAt,
      locationId: inv.locationId,
      expectedJoining: inv.expectedJoining,
      employeeId: inv.employeeId,
      reviewNote: inv.reviewNote,
    };
  }

  async list(user: AuthUser) {
    this.guard(user);
    const db = this.prisma.forTenant(user.tenantId);
    const rows = await db.onboardingInvite.findMany({ orderBy: { createdAt: 'desc' }, take: 300 });
    const locs = await db.location.findMany({
      where: { id: { in: rows.map((r) => r.locationId).filter(Boolean) as string[] } },
      select: { id: true, name: true },
    });
    return rows.map((r) => ({ ...this.summary(r), siteName: locs.find((l) => l.id === r.locationId)?.name ?? null }));
  }

  /** Everything the joiner submitted, for review. Aadhaar and account show last 4 only. */
  async detail(user: AuthUser, id: string) {
    this.guard(user);
    const db = this.prisma.forTenant(user.tenantId);
    const inv = await db.onboardingInvite.findFirst({ where: { id }, include: { documents: true } });
    if (!inv) throw new NotFoundException('Joining link not found.');
    const urls = await this.storage.signedUrlsIn(BUCKET, inv.documents.map((d) => d.storagePath));
    const data = (inv.data ?? {}) as Stored;
    const { aadhaarHash: _h, accountEncrypted: _e, ...visible } = data;
    return {
      ...this.summary(inv),
      monthlyCtc: inv.monthlyCtc,
      designationId: inv.designationId,
      data: visible,
      documents: inv.documents.map((d) => ({
        id: d.id, kind: d.kind, fileName: d.fileName, mimeType: d.mimeType, sizeBytes: d.sizeBytes, url: urls.get(d.storagePath) ?? null,
      })),
    };
  }

  async returnToJoiner(user: AuthUser, id: string, note: string) {
    this.guard(user);
    if (!note?.trim()) throw new BadRequestException('Say what needs fixing.');
    const db = this.prisma.forTenant(user.tenantId);
    const inv = await db.onboardingInvite.findFirst({ where: { id } });
    if (!inv || inv.status !== 'SUBMITTED') throw new BadRequestException('Only a submitted form can be sent back.');
    return db.onboardingInvite.update({
      where: { id },
      data: {
        status: 'RETURNED', reviewNote: note.trim(), reviewedBy: user.userId, reviewedAt: new Date(),
        // Give them time to fix it.
        expiresAt: new Date(Math.max(inv.expiresAt.getTime(), Date.now() + 3 * 86_400_000)),
      },
      select: { id: true, status: true },
    });
  }

  async revoke(user: AuthUser, id: string) {
    this.guard(user);
    const db = this.prisma.forTenant(user.tenantId);
    const inv = await db.onboardingInvite.findFirst({ where: { id } });
    if (!inv) throw new NotFoundException('Joining link not found.');
    if (inv.status === 'APPROVED') throw new BadRequestException('Already approved.');
    return db.onboardingInvite.update({
      where: { id }, data: { status: 'REVOKED', sessionHash: null, codeHash: null }, select: { id: true, status: true },
    });
  }

  /**
   * Approves a submitted form into the employee record: creates the person
   * (or completes one already on file with the same mobile, e.g. imported as
   * yet-to-join), their salary account, documents and site.
   */
  async approve(user: AuthUser, id: string, dto: { employeeCode?: string; dateOfJoining?: string }) {
    this.guard(user);
    const db = this.prisma.forTenant(user.tenantId);
    const inv = await db.onboardingInvite.findFirst({ where: { id }, include: { documents: true } });
    if (!inv) throw new NotFoundException('Joining link not found.');
    if (inv.status !== 'SUBMITTED') throw new BadRequestException('Only a submitted form can be approved.');
    const f = (inv.data ?? {}) as Stored;
    const doj = dto.dateOfJoining ?? (inv.expectedJoining ? inv.expectedJoining.toISOString().slice(0, 10) : today());
    const names = (f.fullName ?? inv.name).trim().split(/\s+/);

    return db.$transaction(async (tx0) => {
      const tx = tx0 as unknown as TenantClient;
      const existing = await tx.employee.findFirst({ where: { mobile: inv.mobile, deletedAt: null } });
      if (dto.employeeCode) {
        const clash = await tx.employee.findFirst({ where: { employeeCode: dto.employeeCode } });
        if (clash && clash.id !== existing?.id) throw new ConflictException(`${dto.employeeCode} belongs to ${clash.firstName} ${clash.lastName}.`);
      }
      const fields = {
        firstName: names[0],
        lastName: names.slice(1).join(' '),
        fatherName: f.fatherName ?? null,
        dateOfBirth: f.dateOfBirth ? dbDate(f.dateOfBirth) : null,
        gender: (f.gender as Gender) ?? null,
        personalEmail: f.email?.trim().toLowerCase() || null,
        mobile: inv.mobile,
        altMobile: f.altMobile ? tenDigits(f.altMobile) : null,
        currentAddress: f.currentAddress ?? null,
        permanentAddress: f.permanentAddress ?? null,
        emergencyContactName: f.emergencyName ?? null,
        emergencyRelation: f.emergencyRelation ?? null,
        emergencyContact: f.emergencyMobile ? tenDigits(f.emergencyMobile) : null,
        qualification: f.qualification ?? null,
        aadhaarLast4: f.aadhaarLast4 ?? null,
        aadhaarHash: f.aadhaarHash ?? null,
        pan: f.pan ? f.pan.trim().toUpperCase() : null,
        uan: f.uan?.trim() || null,
        esicNumber: f.esicNumber?.trim() || null,
        kycStatus: 'Joining form approved',
        ...(inv.monthlyCtc ? { monthlyCtc: inv.monthlyCtc } : {}),
      };
      const status = doj > today() ? EmployeeStatus.PRE_JOINING : EmployeeStatus.ACTIVE;

      let employeeId: string;
      if (existing) {
        await tx.employee.update({
          where: { id: existing.id },
          data: {
            ...fields,
            ...(dto.employeeCode ? { employeeCode: dto.employeeCode } : {}),
            ...(existing.status === 'PRE_JOINING' ? { status, dateOfJoining: dbDate(doj) } : {}),
            updatedBy: user.userId,
          },
        });
        employeeId = existing.id;
      } else {
        const codes = (await tx.employee.findMany({ select: { employeeCode: true } })).map((e) => e.employeeCode);
        const created = await tx.employee.create({
          data: {
            tenantId: user.tenantId,
            employeeCode: dto.employeeCode ?? nextEmployeeCode(codes),
            dateOfJoining: dbDate(doj),
            employmentType: EmploymentType.CONTRACT,
            status,
            createdBy: user.userId,
            ...fields,
          },
        });
        employeeId = created.id;
      }

      if (inv.locationId || inv.designationId) {
        const cur = await tx.employeeAssignment.findFirst({ where: { employeeId, effectiveTo: null }, orderBy: { effectiveFrom: 'desc' } });
        const loc = inv.locationId ?? cur?.locationId ?? null;
        const des = inv.designationId ?? cur?.designationId ?? null;
        if (!cur) {
          await tx.employeeAssignment.create({
            data: { tenantId: user.tenantId, employeeId, locationId: loc, designationId: des, effectiveFrom: dbDate(doj), reason: 'Joining form', createdBy: user.userId },
          });
        } else if (cur.locationId !== loc || cur.designationId !== des) {
          await tx.employeeAssignment.update({ where: { id: cur.id }, data: { effectiveTo: dbDate(addDays(doj, -1)) } });
          await tx.employeeAssignment.create({
            data: { tenantId: user.tenantId, employeeId, locationId: loc, designationId: des, effectiveFrom: dbDate(doj), reason: 'Joining form', createdBy: user.userId },
          });
        }
      }

      if (f.accountEncrypted && f.accountLast4 && f.ifsc) {
        await tx.employeeBankAccount.updateMany({ where: { employeeId, effectiveTo: null }, data: { effectiveTo: dbDate(addDays(today(), -1)) } });
        await tx.employeeBankAccount.create({
          data: {
            tenantId: user.tenantId, employeeId,
            holderName: f.bankHolderName ?? `${fields.firstName} ${fields.lastName}`.trim(),
            bankName: f.bankName ?? null, ifsc: f.ifsc.toUpperCase(),
            accountLast4: f.accountLast4, accountEncrypted: f.accountEncrypted,
            effectiveFrom: dbDate(today()), createdBy: user.userId,
          },
        });
      }

      if (inv.documents.length) {
        await tx.document.createMany({
          data: inv.documents.map((d) => ({
            tenantId: user.tenantId, employeeId, category: d.kind, fileName: d.fileName,
            storageKey: `${BUCKET}/${d.storagePath}`, mimeType: d.mimeType, sizeBytes: d.sizeBytes, uploadedBy: user.userId,
          })),
        });
      }

      await tx.onboardingInvite.update({
        where: { id },
        data: { status: 'APPROVED', employeeId, reviewedBy: user.userId, reviewedAt: new Date(), sessionHash: null, codeHash: null },
      });
      const emp = await tx.employee.findFirst({ where: { id: employeeId }, select: { id: true, employeeCode: true, status: true } });
      return { employee: emp };
    }, { timeout: 30_000 });
  }

  // ================================================================ joiner side

  /** The invite behind a link, refusing closed or expired ones. */
  private async byToken(token: string) {
    if (!token || token.length < 20) throw new NotFoundException('This link is not valid.');
    const inv = await this.prisma.onboardingInvite.findUnique({ where: { tokenHash: sha(token) } });
    if (!inv || inv.status === 'REVOKED') throw new NotFoundException('This link is not valid. Ask HR for a new one.');
    if (inv.status === 'APPROVED') throw new GoneException('Your joining form has been approved. Nothing more to do.');
    if (inv.status !== 'SUBMITTED' && inv.expiresAt < new Date()) throw new GoneException('This link has expired. Ask HR for a new one.');
    return inv;
  }

  private async bySession(token: string, session: string | undefined) {
    const inv = await this.byToken(token);
    if (!session || !inv.sessionHash || !inv.sessionExpiresAt || inv.sessionExpiresAt < new Date() || !sameHash(sha(session), inv.sessionHash)) {
      throw new UnauthorizedException('Enter your code again.');
    }
    return inv;
  }

  private editable(inv: { status: InviteStatus }) {
    if (inv.status === 'SUBMITTED') throw new BadRequestException('Already submitted. HR will get back to you.');
  }

  async publicInfo(token: string) {
    const inv = await this.byToken(token);
    const tenant = await this.prisma.tenant.findUnique({ where: { id: inv.tenantId }, select: { name: true } });
    return {
      firstName: inv.name.split(' ')[0],
      company: tenant?.name ?? '',
      mobileEnding: inv.mobile.slice(-4),
      status: inv.status,
      delivery: this.sender.mode,
      expiresAt: inv.expiresAt,
      returnedNote: inv.status === 'RETURNED' ? inv.reviewNote : null,
    };
  }

  /** Sends a fresh code (SMS / WhatsApp modes). In manual mode HR already has it. */
  async sendCode(token: string) {
    const inv = await this.byToken(token);
    this.editable(inv);
    if (this.sender.mode === 'manual') return { delivery: 'manual' as const };
    if (inv.codesSent >= MAX_CODES_SENT) throw new ForbiddenException('Too many codes sent. Ask HR for a new link.');
    const code = SIX();
    await this.sender.send(inv.mobile, code);
    await this.prisma.onboardingInvite.update({
      where: { id: inv.id },
      data: {
        codeHash: sha(code), codeExpiresAt: new Date(Date.now() + CODE_MINUTES_SENT * 60_000),
        codeAttempts: 0, codesSent: { increment: 1 },
      },
    });
    return { delivery: this.sender.mode, sentTo: inv.mobile.slice(-4) };
  }

  /** Checks the code and opens a session for filling in the form. */
  async verify(token: string, code: string) {
    const inv = await this.byToken(token);
    this.editable(inv);
    if (!inv.codeHash || !inv.codeExpiresAt || inv.codeExpiresAt < new Date()) {
      throw new BadRequestException(this.sender.mode === 'manual' ? 'This code has expired. Ask HR for a new link.' : 'Code expired. Send a new one.');
    }
    if (inv.codeAttempts >= MAX_CODE_ATTEMPTS) {
      throw new ForbiddenException(this.sender.mode === 'manual' ? 'Too many wrong codes. Ask HR for a new link.' : 'Too many wrong codes. Send a new one.');
    }
    if (!/^\d{6}$/.test(code ?? '') || !sameHash(sha(code), inv.codeHash)) {
      await this.prisma.onboardingInvite.update({ where: { id: inv.id }, data: { codeAttempts: { increment: 1 } } });
      throw new BadRequestException(`Wrong code. ${MAX_CODE_ATTEMPTS - inv.codeAttempts - 1} tries left.`);
    }
    const session = randomBytes(24).toString('base64url');
    await this.prisma.onboardingInvite.update({
      where: { id: inv.id },
      data: {
        sessionHash: sha(session), sessionExpiresAt: new Date(Date.now() + SESSION_HOURS * 3_600_000), codeAttempts: 0,
        ...(inv.status === 'SENT' ? { status: 'VERIFIED' } : {}),
      },
    });
    return { session };
  }

  /** The form as saved so far. Aadhaar and account come back masked. */
  async getForm(token: string, session?: string) {
    const inv = await this.bySession(token, session);
    const docs = await this.prisma.onboardingDocument.findMany({
      where: { inviteId: inv.id }, select: { id: true, kind: true, fileName: true, sizeBytes: true }, orderBy: { createdAt: 'asc' },
    });
    const d = (inv.data ?? {}) as Stored;
    const { aadhaarHash: _a, accountEncrypted: _b, ...rest } = d;
    return {
      status: inv.status,
      returnedNote: inv.status === 'RETURNED' ? inv.reviewNote : null,
      form: { fullName: inv.name, ...rest },
      documents: docs,
    };
  }

  /** Saves a draft. Checks what is typed; required fields wait for submit. */
  async saveForm(token: string, session: string | undefined, form: JoinForm) {
    const inv = await this.bySession(token, session);
    this.editable(inv);
    const errors = checkForm(form, false, today());
    if (Object.keys(errors).length) throw new BadRequestException({ message: 'Some fields need fixing.', errors });
    const merged = this.merge((inv.data ?? {}) as Stored, form);
    await this.prisma.onboardingInvite.update({ where: { id: inv.id }, data: { data: merged as unknown as Prisma.InputJsonValue } });
    return { saved: true };
  }

  private merge(prev: Stored, f: JoinForm): Stored {
    const { aadhaarNumber, accountNumber, accountNumberConfirm: _c, ...plain } = f;
    const out: Stored = { ...prev };
    for (const [k, v] of Object.entries(plain)) {
      if (typeof v === 'string') (out as any)[k] = v.trim();
    }
    if (out.pan) out.pan = out.pan.toUpperCase();
    if (out.ifsc) out.ifsc = out.ifsc.toUpperCase();
    if (aadhaarNumber?.trim()) {
      const digits = aadhaarNumber.replace(/\D/g, '');
      out.aadhaarLast4 = digits.slice(-4);
      out.aadhaarHash = sha((process.env.AADHAAR_HASH_SALT ?? '') + digits);
    }
    if (accountNumber?.trim()) {
      const digits = accountNumber.replace(/\s/g, '');
      out.accountLast4 = digits.slice(-4);
      out.accountEncrypted = encryptField(digits);
    }
    return out;
  }

  async uploadDocument(token: string, session: string | undefined, kind: string, fileName: string, fileBase64: string) {
    const inv = await this.bySession(token, session);
    this.editable(inv);
    if (!DOC_KINDS.includes(kind as DocKind)) throw new BadRequestException('Unknown document type.');
    const { bytes, mime, ext } = decodeFile(fileBase64, { maxBytes: MAX_DOC_BYTES, allowPdf: true });
    const count = await this.prisma.onboardingDocument.count({ where: { inviteId: inv.id } });
    if (count >= 15) throw new BadRequestException('Too many files. Remove one first.');
    const path = `${inv.tenantId}/${inv.id}/${kind.toLowerCase()}-${randomBytes(8).toString('hex')}.${ext}`;
    await this.storage.put(BUCKET, path, bytes, mime);
    // One file per kind, except education and other.
    const replaced = kind === 'EDUCATION' || kind === 'OTHER'
      ? []
      : await this.prisma.onboardingDocument.findMany({ where: { inviteId: inv.id, kind } });
    const doc = await this.prisma.$transaction(async (tx) => {
      if (replaced.length) await tx.onboardingDocument.deleteMany({ where: { id: { in: replaced.map((r) => r.id) } } });
      return tx.onboardingDocument.create({
        data: {
          tenantId: inv.tenantId, inviteId: inv.id, kind,
          fileName: (fileName || `${kind.toLowerCase()}.${ext}`).slice(0, 120),
          storagePath: path, mimeType: mime, sizeBytes: bytes.length,
        },
        select: { id: true, kind: true, fileName: true, sizeBytes: true },
      });
    });
    if (replaced.length) await this.storage.removeFrom(BUCKET, replaced.map((r) => r.storagePath));
    return doc;
  }

  async deleteDocument(token: string, session: string | undefined, docId: string) {
    const inv = await this.bySession(token, session);
    this.editable(inv);
    const doc = await this.prisma.onboardingDocument.findFirst({ where: { id: docId, inviteId: inv.id } });
    if (!doc) throw new NotFoundException('File not found.');
    await this.prisma.onboardingDocument.delete({ where: { id: doc.id } });
    await this.storage.removeFrom(BUCKET, [doc.storagePath]);
    return { deleted: true };
  }

  async submit(token: string, session: string | undefined) {
    const inv = await this.bySession(token, session);
    this.editable(inv);
    const d = (inv.data ?? {}) as Stored;
    // Required fields, with the stored Aadhaar and account standing in for the raw numbers.
    const errors = checkForm(
      {
        ...d,
        fullName: d.fullName ?? inv.name,
        aadhaarNumber: d.aadhaarHash ? '-' : '',
        accountNumber: d.accountEncrypted ? '-' : '',
      },
      true,
      today(),
    );
    delete errors.aadhaarNumber;
    delete errors.accountNumber;
    delete errors.accountNumberConfirm;
    if (!d.aadhaarHash) errors.aadhaarNumber = 'Required';
    if (!d.accountEncrypted) errors.accountNumber = 'Required';
    const kinds = new Set((await this.prisma.onboardingDocument.findMany({ where: { inviteId: inv.id }, select: { kind: true } })).map((x) => x.kind));
    const missingDocs = REQUIRED_DOCS.filter((k) => !kinds.has(k));
    if (Object.keys(errors).length || missingDocs.length) {
      throw new BadRequestException({ message: 'Some things are still missing.', errors, missingDocs });
    }
    await this.prisma.onboardingInvite.update({
      where: { id: inv.id },
      data: { status: 'SUBMITTED', submittedAt: new Date(), sessionHash: null, sessionExpiresAt: null },
    });
    return { submitted: true };
  }
}
