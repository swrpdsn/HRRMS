import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { CreateEmployeeDto, ListEmployeesDto, TransferEmployeeDto, UpdateEmployeeDto } from './employees.dto';

@Injectable()
export class EmployeesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Aadhaar is never stored in full. We keep the last four for identification
   * and a salted hash for de-duplication, per the spec's logging restriction
   * and the Aadhaar Act's limits on storage by non-authorised entities.
   */
  private aadhaarFields(aadhaar?: string) {
    if (!aadhaar) return {};
    const digits = aadhaar.replace(/\D/g, '');
    if (digits.length !== 12) throw new BadRequestException('Aadhaar must be 12 digits.');
    const salt = process.env.AADHAAR_HASH_SALT ?? '';
    return {
      aadhaarLast4: digits.slice(-4),
      aadhaarHash: createHash('sha256').update(salt + digits).digest('hex'),
    };
  }

  async create(tenantId: string, actorId: string, dto: CreateEmployeeDto) {
    const db = this.prisma.forTenant(tenantId);

    return db.$transaction(async (tx) => {
      const employee = await tx.employee.create({
        data: {
          tenantId,
          employeeCode: dto.employeeCode,
          firstName: dto.firstName,
          middleName: dto.middleName,
          lastName: dto.lastName,
          dateOfBirth: dto.dateOfBirth ? new Date(dto.dateOfBirth) : null,
          gender: dto.gender,
          personalEmail: dto.personalEmail?.toLowerCase(),
          workEmail: dto.workEmail?.toLowerCase(),
          mobile: dto.mobile,
          dateOfJoining: new Date(dto.dateOfJoining),
          employmentType: dto.employmentType,
          legalEntityId: dto.legalEntityId,
          pan: dto.pan?.toUpperCase(),
          uan: dto.uan,
          status: new Date(dto.dateOfJoining) > new Date() ? 'PRE_JOINING' : 'ACTIVE',
          createdBy: actorId,
          updatedBy: actorId,
          ...this.aadhaarFields(dto.aadhaar),
        },
      });

      await tx.employeeAssignment.create({
        data: {
          tenantId,
          employeeId: employee.id,
          departmentId: dto.departmentId,
          designationId: dto.designationId,
          locationId: dto.locationId,
          managerId: dto.managerId,
          costCenter: dto.costCenter,
          projectCode: dto.projectCode,
          effectiveFrom: new Date(dto.dateOfJoining),
          reason: 'Initial appointment',
          createdBy: actorId,
        },
      });

      return employee;
    });
  }

  async list(tenantId: string, query: ListEmployeesDto) {
    const db = this.prisma.forTenant(tenantId);
    const page = query.page ?? 1;
    const pageSize = Math.min(query.pageSize ?? 25, 200);

    const where: Prisma.EmployeeWhereInput = {
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.employmentType ? { employmentType: query.employmentType } : {}),
      ...(query.search
        ? {
            OR: [
              { firstName: { contains: query.search, mode: 'insensitive' } },
              { lastName: { contains: query.search, mode: 'insensitive' } },
              { employeeCode: { contains: query.search, mode: 'insensitive' } },
              { workEmail: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(query.locationId
        ? { assignments: { some: { locationId: query.locationId, effectiveTo: null } } }
        : {}),
      ...(query.departmentId
        ? { assignments: { some: { departmentId: query.departmentId, effectiveTo: null } } }
        : {}),
    };

    const [total, rows] = await Promise.all([
      db.employee.count({ where }),
      db.employee.findMany({
        where,
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
          workEmail: true,
          status: true,
          employmentType: true,
          dateOfJoining: true,
          assignments: {
            where: { effectiveTo: null },
            take: 1,
            select: {
              department: { select: { id: true, name: true } },
              designation: { select: { id: true, name: true } },
              location: { select: { id: true, name: true, type: true } },
              projectCode: true,
            },
          },
        },
      }),
    ]);

    return {
      data: rows.map(({ assignments, ...e }) => ({ ...e, current: assignments[0] ?? null })),
      meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    };
  }

  async findOne(tenantId: string, id: string) {
    const db = this.prisma.forTenant(tenantId);
    const employee = await db.employee.findFirst({
      where: { id, deletedAt: null },
      include: {
        legalEntity: { select: { id: true, name: true } },
        assignments: {
          orderBy: { effectiveFrom: 'desc' },
          include: {
            department: { select: { id: true, name: true } },
            designation: { select: { id: true, name: true } },
            location: { select: { id: true, name: true, type: true, state: true } },
          },
        },
        certifications: {
          orderBy: { expiresOn: 'asc' },
          include: { certification: { select: { code: true, name: true, blocksDeployment: true } } },
        },
      },
    });
    if (!employee) throw new NotFoundException('Employee not found.');

    // Full Aadhaar is never returned by the API.
    const { aadhaarHash, ...safe } = employee;
    return safe;
  }

  async update(tenantId: string, actorId: string, id: string, dto: UpdateEmployeeDto) {
    const db = this.prisma.forTenant(tenantId);
    const existing = await db.employee.findFirst({ where: { id, deletedAt: null } });
    if (!existing) throw new NotFoundException('Employee not found.');

    return db.employee.update({
      where: { id },
      data: {
        firstName: dto.firstName,
        middleName: dto.middleName,
        lastName: dto.lastName,
        personalEmail: dto.personalEmail?.toLowerCase(),
        workEmail: dto.workEmail?.toLowerCase(),
        mobile: dto.mobile,
        pan: dto.pan?.toUpperCase(),
        uan: dto.uan,
        updatedBy: actorId,
        ...this.aadhaarFields(dto.aadhaar),
      },
    });
  }

  /**
   * Transfer / promotion / re-deployment. Closes the open assignment the day
   * before the new one starts rather than editing it, so an "as on 31-Mar"
   * headcount report stays correct after a backdated change.
   */
  async transfer(tenantId: string, actorId: string, id: string, dto: TransferEmployeeDto) {
    const db = this.prisma.forTenant(tenantId);
    const effectiveFrom = new Date(dto.effectiveFrom);

    return db.$transaction(async (tx) => {
      const employee = await tx.employee.findFirst({ where: { id, deletedAt: null } });
      if (!employee) throw new NotFoundException('Employee not found.');
      if (effectiveFrom < employee.dateOfJoining) {
        throw new BadRequestException('Effective date cannot be before the joining date.');
      }

      const open = await tx.employeeAssignment.findFirst({
        where: { employeeId: id, effectiveTo: null },
        orderBy: { effectiveFrom: 'desc' },
      });
      if (open && open.effectiveFrom >= effectiveFrom) {
        throw new BadRequestException(
          'Effective date must be after the current assignment start date.',
        );
      }

      if (open) {
        const dayBefore = new Date(effectiveFrom);
        dayBefore.setUTCDate(dayBefore.getUTCDate() - 1);
        await tx.employeeAssignment.update({
          where: { id: open.id },
          data: { effectiveTo: dayBefore },
        });
      }

      return tx.employeeAssignment.create({
        data: {
          tenantId,
          employeeId: id,
          departmentId: dto.departmentId ?? open?.departmentId,
          designationId: dto.designationId ?? open?.designationId,
          locationId: dto.locationId ?? open?.locationId,
          managerId: dto.managerId ?? open?.managerId,
          costCenter: dto.costCenter ?? open?.costCenter,
          projectCode: dto.projectCode ?? open?.projectCode,
          effectiveFrom,
          reason: dto.reason,
          createdBy: actorId,
        },
      });
    });
  }

  /** Org placement as it stood on a given date. */
  async assignmentAsOn(tenantId: string, id: string, date: Date) {
    const db = this.prisma.forTenant(tenantId);
    return db.employeeAssignment.findFirst({
      where: {
        employeeId: id,
        effectiveFrom: { lte: date },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: date } }],
      },
      include: { department: true, designation: true, location: true },
      orderBy: { effectiveFrom: 'desc' },
    });
  }
}
