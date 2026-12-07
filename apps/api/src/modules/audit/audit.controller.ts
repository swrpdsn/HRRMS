import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../../common/decorators';

@ApiTags('audit')
@ApiBearerAuth()
@Controller('audit')
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @RequirePermissions('audit.read')
  @ApiOperation({ summary: 'Audit trail, newest first' })
  async list(
    @CurrentUser() user: AuthUser,
    @Query('entityType') entityType?: string,
    @Query('entityId') entityId?: string,
    @Query('page') page = '1',
  ) {
    const db = this.prisma.forTenant(user.tenantId);
    const take = 50;
    const skip = (Number(page) - 1) * take;
    const where = { ...(entityType ? { entityType } : {}), ...(entityId ? { entityId } : {}) };
    const [total, data] = await Promise.all([
      db.auditLog.count({ where }),
      db.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, take, skip }),
    ]);
    return { data, meta: { page: Number(page), pageSize: take, total } };
  }
}
