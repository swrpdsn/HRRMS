import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, RequestStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ApplyLeaveDto, DecideLeaveDto } from './leave.dto';
import { countLeaveDays } from './leave.util';

@Injectable()
export class LeaveService {
  constructor(private readonly prisma: PrismaService) {}

  private periodYear(date: Date): number {
    // Indian leave year commonly runs April–March. Configurable per tenant later.
    return date.getUTCMonth() >= 3 ? date.getUTCFullYear() : date.getUTCFullYear() - 1;
  }

  async apply(tenantId: string, actorId: string, employeeId: string, dto: ApplyLeaveDto) {
    const db = this.prisma.forTenant(tenantId);
    const from = new Date(dto.fromDate);
    const to = new Date(dto.toDate);

    if (to < from) throw new BadRequestException('The end date cannot be before the start date.');

    const days = countLeaveDays(from, to, {
      halfDayStart: dto.halfDayStart ?? false,
      halfDayEnd: dto.halfDayEnd ?? false,
    });
    if (days <= 0) throw new BadRequestException('Those dates contain no working days.');

    return db.$transaction(async (tx) => {
      const employee = await tx.employee.findFirst({
        where: { id: employeeId, deletedAt: null },
        include: {
          assignments: { where: { effectiveTo: null }, take: 1, select: { managerId: true } },
        },
      });
      if (!employee) throw new NotFoundException('Employee not found.');
      if (employee.status === 'EXITED') {
        throw new BadRequestException('This employee has already exited.');
      }

      const leaveType = await tx.leaveType.findFirst({
        where: { id: dto.leaveTypeId, deletedAt: null },
      });
      if (!leaveType) throw new NotFoundException('Leave type not found.');

      const overlap = await tx.leaveRequest.findFirst({
        where: {
          employeeId,
          status: { in: [RequestStatus.PENDING, RequestStatus.APPROVED] },
          fromDate: { lte: to },
          toDate: { gte: from },
        },
      });
      if (overlap) {
        throw new BadRequestException('These dates overlap a leave request that is already in progress.');
      }

      const year = this.periodYear(from);
      const balance = await tx.leaveBalance.findUnique({
        where: {
          employeeId_leaveTypeId_periodYear: { employeeId, leaveTypeId: leaveType.id, periodYear: year },
        },
      });

      if (leaveType.isPaid) {
        const available = balance
          ? Number(balance.opening) + Number(balance.accrued) - Number(balance.consumed) -
            Number(balance.encashed) - Number(balance.lapsed)
          : 0;
        const pending = await tx.leaveRequest.aggregate({
          where: { employeeId, leaveTypeId: leaveType.id, status: RequestStatus.PENDING },
          _sum: { days: true },
        });
        const committed = Number(pending._sum.days ?? 0);
        if (days > available - committed) {
          throw new BadRequestException(
            `Only ${(available - committed).toFixed(1)} day(s) of ${leaveType.name} are left for ${year}-${String(year + 1).slice(2)}.`,
          );
        }
      }

      const request = await tx.leaveRequest.create({
        data: {
          tenantId,
          employeeId,
          leaveTypeId: leaveType.id,
          fromDate: from,
          toDate: to,
          days: new Prisma.Decimal(days),
          halfDayStart: dto.halfDayStart ?? false,
          halfDayEnd: dto.halfDayEnd ?? false,
          reason: dto.reason,
          status: RequestStatus.PENDING,
          createdBy: actorId,
        },
      });

      const managerId = employee.assignments[0]?.managerId;
      if (managerId) {
        await tx.approvalStep.create({
          data: {
            tenantId,
            entityType: 'LeaveRequest',
            entityId: request.id,
            sequence: 1,
            approverId: managerId,
            status: RequestStatus.PENDING,
          },
        });
      }

      return request;
    });
  }

  async decide(
    tenantId: string,
    approverEmployeeId: string | null,
    canOverride: boolean,
    requestId: string,
    dto: DecideLeaveDto,
  ) {
    const db = this.prisma.forTenant(tenantId);

    return db.$transaction(async (tx) => {
      const request = await tx.leaveRequest.findFirst({ where: { id: requestId } });
      if (!request) throw new NotFoundException('Leave request not found.');

      const steps = await tx.approvalStep.findMany({
        where: { entityType: 'LeaveRequest', entityId: requestId },
        orderBy: { sequence: 'asc' },
      });
      if (request.status !== RequestStatus.PENDING) {
        throw new BadRequestException(`This request is already ${request.status.toLowerCase()}.`);
      }

      const step = steps.find((s) => s.status === RequestStatus.PENDING);
      if (step && step.approverId !== approverEmployeeId && !canOverride) {
        throw new ForbiddenException('This request is waiting on a different approver.');
      }

      if (step) {
        await tx.approvalStep.update({
          where: { id: step.id },
          data: { status: dto.decision, comment: dto.comment, actedAt: new Date() },
        });
      }

      const remaining = steps.filter(
        (s) => s.status === RequestStatus.PENDING && s.id !== step?.id,
      );
      const finalStatus =
        dto.decision === RequestStatus.REJECTED
          ? RequestStatus.REJECTED
          : remaining.length > 0
            ? RequestStatus.PENDING
            : RequestStatus.APPROVED;

      // Balance moves only when the request is fully approved, and it moves
      // inside this transaction so a crash cannot leave a phantom deduction.
      if (finalStatus === RequestStatus.APPROVED) {
        const leaveType = await tx.leaveType.findFirst({ where: { id: request.leaveTypeId } });
        if (leaveType?.isPaid) {
          const year = this.periodYear(request.fromDate);
          const updated = await tx.leaveBalance.updateMany({
            where: { employeeId: request.employeeId, leaveTypeId: request.leaveTypeId, periodYear: year },
            data: { consumed: { increment: request.days } },
          });
          if (updated.count === 0) {
            throw new BadRequestException('No leave balance exists for that leave year.');
          }
        }
      }

      return tx.leaveRequest.update({
        where: { id: request.id },
        data: { status: finalStatus, decidedAt: finalStatus === RequestStatus.PENDING ? null : new Date() },
      });
    });
  }

  async cancel(tenantId: string, employeeId: string, requestId: string) {
    const db = this.prisma.forTenant(tenantId);

    return db.$transaction(async (tx) => {
      const request = await tx.leaveRequest.findFirst({ where: { id: requestId, employeeId } });
      if (!request) throw new NotFoundException('Leave request not found.');
      if (![RequestStatus.PENDING, RequestStatus.APPROVED].includes(request.status as any)) {
        throw new BadRequestException(`A ${request.status.toLowerCase()} request cannot be cancelled.`);
      }
      if (request.status === RequestStatus.APPROVED) {
        if (request.fromDate <= new Date()) {
          throw new BadRequestException('Leave that has already started cannot be cancelled here.');
        }
        const leaveType = await tx.leaveType.findFirst({ where: { id: request.leaveTypeId } });
        if (leaveType?.isPaid) {
          await tx.leaveBalance.updateMany({
            where: {
              employeeId,
              leaveTypeId: request.leaveTypeId,
              periodYear: this.periodYear(request.fromDate),
            },
            data: { consumed: { decrement: request.days } },
          });
        }
      }
      await tx.approvalStep.updateMany({
        where: { entityType: 'LeaveRequest', entityId: requestId, status: RequestStatus.PENDING },
        data: { status: RequestStatus.CANCELLED, actedAt: new Date() },
      });
      return tx.leaveRequest.update({
        where: { id: requestId },
        data: { status: RequestStatus.CANCELLED, decidedAt: new Date() },
      });
    });
  }

  async balances(tenantId: string, employeeId: string, year?: number) {
    const db = this.prisma.forTenant(tenantId);
    const periodYear = year ?? this.periodYear(new Date());
    const rows = await db.leaveBalance.findMany({
      where: { employeeId, periodYear },
      include: { leaveType: { select: { code: true, name: true, unit: true, encashable: true } } },
    });
    return rows.map((b) => ({
      leaveType: b.leaveType,
      periodYear: b.periodYear,
      opening: Number(b.opening),
      accrued: Number(b.accrued),
      consumed: Number(b.consumed),
      available:
        Number(b.opening) + Number(b.accrued) - Number(b.consumed) - Number(b.encashed) - Number(b.lapsed),
    }));
  }

  async myRequests(tenantId: string, employeeId: string) {
    const db = this.prisma.forTenant(tenantId);
    return db.leaveRequest.findMany({
      where: { employeeId },
      orderBy: { fromDate: 'desc' },
      take: 50,
      include: { leaveType: { select: { code: true, name: true } } },
    });
  }

  /** Requests waiting on this approver. */
  async inbox(tenantId: string, approverEmployeeId: string) {
    const db = this.prisma.forTenant(tenantId);
    const steps = await db.approvalStep.findMany({
      where: { entityType: 'LeaveRequest', approverId: approverEmployeeId, status: RequestStatus.PENDING },
      orderBy: { createdAt: 'asc' },
      select: { entityId: true },
    });
    if (steps.length === 0) return [];

    return db.leaveRequest.findMany({
      where: { id: { in: steps.map((s) => s.entityId) }, status: RequestStatus.PENDING },
      orderBy: { fromDate: 'asc' },
      include: {
        leaveType: { select: { code: true, name: true } },
        employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
      },
    });
  }
}
