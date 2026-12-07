import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { CertificationStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RecordCertificationDto } from './certifications.dto';

const DAY = 86_400_000;

@Injectable()
export class CertificationsService {
  constructor(private readonly prisma: PrismaService) {}

  private statusFor(expiresOn: Date | null, noticeDays: number): CertificationStatus {
    if (!expiresOn) return CertificationStatus.VALID;
    const daysLeft = Math.floor((expiresOn.getTime() - Date.now()) / DAY);
    if (daysLeft < 0) return CertificationStatus.EXPIRED;
    if (daysLeft <= noticeDays) return CertificationStatus.EXPIRING;
    return CertificationStatus.VALID;
  }

  async record(tenantId: string, actorId: string, dto: RecordCertificationDto) {
    const db = this.prisma.forTenant(tenantId);
    const certification = await db.certification.findFirst({
      where: { id: dto.certificationId, deletedAt: null },
    });
    if (!certification) throw new NotFoundException('Certification not found.');

    const issuedOn = new Date(dto.issuedOn);
    let expiresOn: Date | null = dto.expiresOn ? new Date(dto.expiresOn) : null;
    if (!expiresOn && certification.validityMonths) {
      expiresOn = new Date(issuedOn);
      expiresOn.setUTCMonth(expiresOn.getUTCMonth() + certification.validityMonths);
    }
    if (expiresOn && expiresOn <= issuedOn) {
      throw new BadRequestException('The expiry date must be after the issue date.');
    }

    return db.employeeCertification.create({
      data: {
        tenantId,
        employeeId: dto.employeeId,
        certificationId: dto.certificationId,
        certificateNo: dto.certificateNo,
        issuedOn,
        expiresOn,
        status: this.statusFor(expiresOn, certification.renewalNoticeDays),
        verifiedBy: dto.verified ? actorId : null,
        verifiedAt: dto.verified ? new Date() : null,
      },
    });
  }

  /**
   * The board HR and project managers actually live in: who expires when,
   * and who is currently not deployable.
   */
  async expiryBoard(tenantId: string, withinDays = 90) {
    const db = this.prisma.forTenant(tenantId);
    const horizon = new Date(Date.now() + withinDays * DAY);

    const rows = await db.employeeCertification.findMany({
      where: {
        expiresOn: { lte: horizon },
        status: { notIn: [CertificationStatus.REVOKED] },
        employee: { deletedAt: null, status: { notIn: ['EXITED'] } },
      },
      orderBy: { expiresOn: 'asc' },
      include: {
        certification: { select: { code: true, name: true, blocksDeployment: true, category: true } },
        employee: {
          select: {
            id: true, employeeCode: true, firstName: true, lastName: true,
            assignments: {
              where: { effectiveTo: null },
              take: 1,
              select: { projectCode: true, location: { select: { name: true } } },
            },
          },
        },
      },
    });

    const today = Date.now();
    return rows.map((r) => {
      const daysLeft = r.expiresOn ? Math.floor((r.expiresOn.getTime() - today) / DAY) : null;
      return {
        id: r.id,
        employee: {
          id: r.employee.id,
          code: r.employee.employeeCode,
          name: `${r.employee.firstName} ${r.employee.lastName}`,
          site: r.employee.assignments[0]?.location?.name ?? null,
          projectCode: r.employee.assignments[0]?.projectCode ?? null,
        },
        certification: r.certification,
        certificateNo: r.certificateNo,
        expiresOn: r.expiresOn,
        daysLeft,
        expired: daysLeft !== null && daysLeft < 0,
        blocksDeployment: r.certification.blocksDeployment,
      };
    });
  }

  /** Deployment gate: returns the certificates that stop this person going to site. */
  async deploymentBlockers(tenantId: string, employeeId: string) {
    const db = this.prisma.forTenant(tenantId);
    const rows = await db.employeeCertification.findMany({
      where: {
        employeeId,
        certification: { blocksDeployment: true },
        OR: [
          { expiresOn: { lt: new Date() } },
          { status: { in: [CertificationStatus.SUSPENDED, CertificationStatus.REVOKED] } },
        ],
      },
      include: { certification: { select: { code: true, name: true } } },
    });
    return { deployable: rows.length === 0, blockers: rows };
  }

  /** Nightly job: refresh VALID/EXPIRING/EXPIRED so reports and gates stay honest. */
  async refreshStatuses(tenantId: string): Promise<number> {
    const db = this.prisma.forTenant(tenantId);
    const rows = await db.employeeCertification.findMany({
      where: { expiresOn: { not: null }, status: { notIn: [CertificationStatus.REVOKED] } },
      include: { certification: { select: { renewalNoticeDays: true } } },
    });
    let changed = 0;
    for (const row of rows) {
      const next = this.statusFor(row.expiresOn, row.certification.renewalNoticeDays);
      if (next !== row.status) {
        await db.employeeCertification.update({ where: { id: row.id }, data: { status: next } });
        changed += 1;
      }
    }
    return changed;
  }
}
