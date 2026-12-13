import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, SessionStatus, ReviewStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { SelfieStorageService } from '../../common/storage/selfie-storage.service';
import { evaluateFence, rejectReason } from './geo.util';
import { PunchInDto, PunchOutDto, PingBatchDto } from './attendance.dto';

const DEFAULT_POLICY = {
  pingIntervalMinutes: 60,
  maxSessionHours: 16,
  pingRetentionDays: 90,
  requireConsent: true,
  policyVersion: '1.0',
  accuracyAllowanceM: 100,
};

@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly selfies: SelfieStorageService,
  ) {}

  private async policy(tenantId: string) {
    const db = this.prisma.forTenant(tenantId);
    const stored = await db.trackingPolicy.findFirst({});
    return stored ?? DEFAULT_POLICY;
  }

  /** The current consent, or null. Consent is per policy version on purpose. */
  async currentConsent(tenantId: string, employeeId: string) {
    const db = this.prisma.forTenant(tenantId);
    const { policyVersion } = await this.policy(tenantId);
    return db.trackingConsent.findFirst({
      where: { employeeId, policyVersion, revokedAt: null },
      orderBy: { consentedAt: 'desc' },
    });
  }

  async giveConsent(
    tenantId: string,
    employeeId: string,
    context: { ip?: string; deviceId?: string; userAgent?: string },
  ) {
    const db = this.prisma.forTenant(tenantId);
    const { policyVersion } = await this.policy(tenantId);

    const existing = await this.currentConsent(tenantId, employeeId);
    if (existing) return existing;

    return db.trackingConsent.create({
      data: { tenantId, employeeId, policyVersion, ...context },
    });
  }

  /**
   * Withdrawing consent closes any open session straight away. The employee
   * keeps the right to withdraw; the employer keeps the attendance record.
   */
  async revokeConsent(tenantId: string, employeeId: string) {
    const db = this.prisma.forTenant(tenantId);

    return db.$transaction(async (tx) => {
      await tx.trackingConsent.updateMany({
        where: { employeeId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.attendanceSession.updateMany({
        where: { employeeId, status: SessionStatus.OPEN },
        data: { status: SessionStatus.CLOSED, punchOutAt: new Date() },
      });
      return { revoked: true };
    });
  }

  async punchIn(tenantId: string, employeeId: string, dto: PunchInDto) {
    const db = this.prisma.forTenant(tenantId);
    const policy = await this.policy(tenantId);
    const capturedAt = new Date(dto.capturedAt);

    const reason = rejectReason({
      latitude: dto.latitude,
      longitude: dto.longitude,
      accuracyM: dto.accuracyM,
      mocked: dto.mocked,
      capturedAt,
    });
    if (reason === 'MOCK_LOCATION') {
      throw new BadRequestException(
        'This punch was rejected because the device reported a simulated location.',
      );
    }
    if (reason) {
      throw new BadRequestException('That location reading could not be used. Try again outdoors.');
    }

    const deployment = await db.deploymentPolicy.findFirst({ select: { selfieRequired: true } });
    if (deployment?.selfieRequired && !dto.selfie) {
      throw new BadRequestException('SELFIE_REQUIRED');
    }
    // Stored before the punch is written, so a punch never exists without the
    // selfie it needed. If the punch is then refused, the file is removed.
    const selfiePath = dto.selfie
      ? await this.selfies.upload(tenantId, employeeId, capturedAt, dto.selfie)
      : null;

    try {
      return await this.writePunchIn(db, tenantId, employeeId, dto, policy, capturedAt, selfiePath);
    } catch (e) {
      if (selfiePath) await this.selfies.remove(selfiePath);
      throw e;
    }
  }

  private writePunchIn(
    db: ReturnType<PrismaService['forTenant']>,
    tenantId: string,
    employeeId: string,
    dto: PunchInDto,
    policy: Awaited<ReturnType<AttendanceService['policy']>>,
    capturedAt: Date,
    selfiePath: string | null,
  ) {
    return db.$transaction(async (tx) => {
      const employee = await tx.employee.findFirst({
        where: { id: employeeId, deletedAt: null },
        include: { assignments: { where: { effectiveTo: null }, take: 1 } },
      });
      if (!employee) throw new NotFoundException('Employee not found.');
      if (employee.status === 'EXITED') {
        throw new BadRequestException('This employee has already exited.');
      }

      if (policy.requireConsent) {
        const consent = await tx.trackingConsent.findFirst({
          where: { employeeId, policyVersion: policy.policyVersion, revokedAt: null },
        });
        if (!consent) {
          throw new ForbiddenException('CONSENT_REQUIRED');
        }
      }

      const open = await tx.attendanceSession.findFirst({
        where: { employeeId, status: SessionStatus.OPEN },
      });
      if (open) {
        throw new BadRequestException('You are already punched in. Punch out before starting again.');
      }

      const locationId = dto.locationId ?? employee.assignments[0]?.locationId ?? null;
      const site = locationId
        ? await tx.location.findFirst({ where: { id: locationId } })
        : null;

      const verdict = site?.latitude && site?.longitude
        ? evaluateFence(
            { latitude: dto.latitude, longitude: dto.longitude, accuracyM: dto.accuracyM },
            {
              latitude: Number(site.latitude),
              longitude: Number(site.longitude),
              geofenceRadiusM: site.geofenceRadiusM,
            },
            policy.accuracyAllowanceM,
          )
        : { distanceM: 0, within: true, borderline: false };

      // An off-site punch is recorded and flagged, never silently refused.
      // GPS fails in ways that are not the employee's fault, and a refused
      // punch means an unpaid day; a flagged one means a conversation.
      const needsReview = !verdict.within || verdict.borderline;

      return tx.attendanceSession.create({
        data: {
          tenantId,
          employeeId,
          locationId,
          projectCode: dto.projectCode ?? employee.assignments[0]?.projectCode ?? null,
          punchInAt: capturedAt,
          punchInLat: new Prisma.Decimal(dto.latitude),
          punchInLng: new Prisma.Decimal(dto.longitude),
          punchInAccuracyM: dto.accuracyM ?? null,
          punchInDistanceM: verdict.distanceM,
          punchInWithinFence: verdict.within,
          punchInBorderline: verdict.borderline,
          punchInSelfiePath: selfiePath,
          status: SessionStatus.OPEN,
          source: dto.source ?? 'MOBILE_APP',
          deviceId: dto.deviceId,
          appVersion: dto.appVersion,
          reviewStatus: needsReview ? ReviewStatus.PENDING : ReviewStatus.NONE,
        },
      });
    });
  }

  async punchOut(tenantId: string, employeeId: string, dto: PunchOutDto) {
    const db = this.prisma.forTenant(tenantId);
    const policy = await this.policy(tenantId);
    const capturedAt = new Date(dto.capturedAt);

    return db.$transaction(async (tx) => {
      const session = await tx.attendanceSession.findFirst({
        where: { employeeId, status: SessionStatus.OPEN },
        orderBy: { punchInAt: 'desc' },
      });
      if (!session) throw new BadRequestException('You are not currently punched in.');
      if (capturedAt < session.punchInAt) {
        throw new BadRequestException('Punch-out cannot be earlier than punch-in.');
      }

      const site = session.locationId
        ? await tx.location.findFirst({ where: { id: session.locationId } })
        : null;

      const verdict = site?.latitude && site?.longitude
        ? evaluateFence(
            { latitude: dto.latitude, longitude: dto.longitude, accuracyM: dto.accuracyM },
            {
              latitude: Number(site.latitude),
              longitude: Number(site.longitude),
              geofenceRadiusM: site.geofenceRadiusM,
            },
            policy.accuracyAllowanceM,
          )
        : { distanceM: 0, within: true, borderline: false };

      const workedMinutes = Math.round(
        (capturedAt.getTime() - session.punchInAt.getTime()) / 60_000,
      );

      return tx.attendanceSession.update({
        where: { id: session.id },
        data: {
          punchOutAt: capturedAt,
          punchOutLat: new Prisma.Decimal(dto.latitude),
          punchOutLng: new Prisma.Decimal(dto.longitude),
          punchOutAccuracyM: dto.accuracyM ?? null,
          punchOutDistanceM: verdict.distanceM,
          punchOutWithinFence: verdict.within,
          workedMinutes,
          status: SessionStatus.CLOSED,
        },
      });
    });
  }

  /**
   * Accepts a batch of background fixes. The app queues these offline and
   * uploads when it has signal, so a batch may be hours old.
   *
   * The privacy guarantee lives here, in code rather than in a policy
   * document: a ping with no open session is discarded. Nothing the app sends
   * after punch-out can be stored, even if the app is buggy or malicious.
   */
  async recordPings(tenantId: string, employeeId: string, dto: PingBatchDto) {
    const db = this.prisma.forTenant(tenantId);
    const policy = await this.policy(tenantId);

    const session = await db.attendanceSession.findFirst({
      where: { id: dto.sessionId, employeeId },
    });
    if (!session) throw new NotFoundException('Session not found.');

    if (session.status !== SessionStatus.OPEN) {
      return { accepted: 0, rejected: dto.pings.length, reason: 'SESSION_CLOSED' as const };
    }

    const site = session.locationId
      ? await db.location.findFirst({ where: { id: session.locationId } })
      : null;

    const now = new Date();
    const rows: Prisma.LocationPingCreateManyInput[] = [];
    let rejected = 0;

    for (const p of dto.pings) {
      const capturedAt = new Date(p.capturedAt);

      // A fix captured after the session closed is not part of this shift.
      if (capturedAt < session.punchInAt) {
        rejected += 1;
        continue;
      }
      if (rejectReason({ ...p, capturedAt, now })) {
        rejected += 1;
        continue;
      }

      const verdict = site?.latitude && site?.longitude
        ? evaluateFence(
            { latitude: p.latitude, longitude: p.longitude, accuracyM: p.accuracyM },
            {
              latitude: Number(site.latitude),
              longitude: Number(site.longitude),
              geofenceRadiusM: site.geofenceRadiusM,
            },
            policy.accuracyAllowanceM,
          )
        : null;

      rows.push({
        tenantId,
        sessionId: session.id,
        employeeId,
        capturedAt,
        latitude: new Prisma.Decimal(p.latitude),
        longitude: new Prisma.Decimal(p.longitude),
        accuracyM: p.accuracyM ?? null,
        speedMps: p.speedMps != null ? new Prisma.Decimal(p.speedMps) : null,
        batteryPct: p.batteryPct ?? null,
        mocked: p.mocked ?? false,
        withinFence: verdict?.within ?? null,
        distanceM: verdict?.distanceM ?? null,
        deferred: now.getTime() - capturedAt.getTime() > 2 * 60_000,
      });
    }

    // skipDuplicates makes the upload idempotent: a retried batch after a
    // dropped connection cannot double-write, thanks to the unique index.
    const result = await db.locationPing.createMany({ data: rows, skipDuplicates: true });

    return { accepted: result.count, rejected, intervalMinutes: policy.pingIntervalMinutes };
  }

  /** What the app asks for on launch: am I punched in, and how often should I report? */
  async currentState(tenantId: string, employeeId: string) {
    const db = this.prisma.forTenant(tenantId);
    const policy = await this.policy(tenantId);

    const [session, consent, employee] = await Promise.all([
      db.attendanceSession.findFirst({
        where: { employeeId, status: SessionStatus.OPEN },
        orderBy: { punchInAt: 'desc' },
      }),
      this.currentConsent(tenantId, employeeId),
      db.employee.findFirst({ where: { id: employeeId }, select: { locationTracked: true } }),
    ]);

    return {
      punchedIn: Boolean(session),
      sessionId: session?.id ?? null,
      punchInAt: session?.punchInAt ?? null,
      trackingEnabled: Boolean(employee?.locationTracked) && Boolean(session),
      consentRequired: policy.requireConsent,
      consentGiven: Boolean(consent),
      policyVersion: policy.policyVersion,
      pingIntervalMinutes: policy.pingIntervalMinutes,
      maxSessionHours: policy.maxSessionHours,
      retentionDays: policy.pingRetentionDays,
    };
  }

  /**
   * Scheduled job. Closes sessions left open past the limit so a forgotten
   * punch-out cannot turn into overnight tracking. Returns how many it closed.
   */
  async autoCloseStaleSessions(tenantId: string): Promise<number> {
    const db = this.prisma.forTenant(tenantId);
    const policy = await this.policy(tenantId);
    const cutoff = new Date(Date.now() - policy.maxSessionHours * 3_600_000);

    const stale = await db.attendanceSession.findMany({
      where: { status: SessionStatus.OPEN, punchInAt: { lt: cutoff } },
      select: { id: true, punchInAt: true },
    });

    for (const s of stale) {
      const lastPing = await db.locationPing.findFirst({
        where: { sessionId: s.id },
        orderBy: { capturedAt: 'desc' },
        select: { capturedAt: true },
      });
      // Credit work up to the last evidence of presence, not to now.
      const closeAt = lastPing?.capturedAt ?? s.punchInAt;
      await db.attendanceSession.update({
        where: { id: s.id },
        data: {
          status: SessionStatus.AUTO_CLOSED,
          punchOutAt: closeAt,
          workedMinutes: Math.round((closeAt.getTime() - s.punchInAt.getTime()) / 60_000),
          reviewStatus: ReviewStatus.PENDING,
          reviewNote: 'Closed automatically: no punch-out within the allowed window.',
        },
      });
    }

    return stale.length;
  }

  /**
   * Scheduled job. Deletes pings past the retention window. Attendance
   * sessions survive, because hours worked is a payroll record and the
   * breadcrumb trail is not.
   */
  async purgeExpiredPings(tenantId: string): Promise<number> {
    const db = this.prisma.forTenant(tenantId);
    const policy = await this.policy(tenantId);
    const cutoff = new Date(Date.now() - policy.pingRetentionDays * 86_400_000);

    const { count } = await db.locationPing.deleteMany({ where: { capturedAt: { lt: cutoff } } });
    return count;
  }

  /** Punches that need a supervisor's decision. */
  async reviewQueue(tenantId: string) {
    const db = this.prisma.forTenant(tenantId);
    return db.attendanceSession.findMany({
      where: { reviewStatus: ReviewStatus.PENDING },
      orderBy: { punchInAt: 'desc' },
      take: 100,
      include: {
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
      },
    });
  }

  async decideReview(
    tenantId: string,
    reviewerId: string,
    sessionId: string,
    decision: 'APPROVED' | 'REJECTED',
    note?: string,
  ) {
    const db = this.prisma.forTenant(tenantId);
    const session = await db.attendanceSession.findFirst({ where: { id: sessionId } });
    if (!session) throw new NotFoundException('Session not found.');

    return db.attendanceSession.update({
      where: { id: sessionId },
      data: {
        reviewStatus: decision === 'APPROVED' ? ReviewStatus.APPROVED : ReviewStatus.REJECTED,
        reviewedBy: reviewerId,
        reviewedAt: new Date(),
        reviewNote: note,
      },
    });
  }

  /** The trail for one session. Gated by the separate location.view permission. */
  async sessionTrail(tenantId: string, sessionId: string) {
    const db = this.prisma.forTenant(tenantId);
    const session = await db.attendanceSession.findFirst({
      where: { id: sessionId },
      include: {
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
      },
    });
    if (!session) throw new NotFoundException('Session not found.');

    const pings = await db.locationPing.findMany({
      where: { sessionId },
      orderBy: { capturedAt: 'asc' },
      select: {
        capturedAt: true, latitude: true, longitude: true,
        accuracyM: true, withinFence: true, distanceM: true, deferred: true,
      },
    });

    return { session, pings, pingCount: pings.length };
  }
}
