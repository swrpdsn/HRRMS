import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CertificationsService } from './certifications.service';
import { RecordCertificationDto } from './certifications.dto';
import { Audit, AuthUser, CurrentUser, RequirePermissions } from '../../common/decorators';

@ApiTags('certifications')
@ApiBearerAuth()
@Controller('certifications')
export class CertificationsController {
  constructor(private readonly certifications: CertificationsService) {}

  @Get('expiring')
  @RequirePermissions('certification.read')
  @ApiOperation({ summary: 'Certificates expiring within N days, across the workforce' })
  expiring(@CurrentUser() user: AuthUser, @Query('days') days?: string) {
    return this.certifications.expiryBoard(user.tenantId, days ? Number(days) : 90);
  }

  @Get('employees/:id/deployability')
  @RequirePermissions('certification.read')
  @ApiOperation({ summary: 'Whether an employee can be deployed to site today' })
  deployability(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.certifications.deploymentBlockers(user.tenantId, id);
  }

  @Post()
  @RequirePermissions('certification.manage')
  @Audit('EmployeeCertification')
  record(@CurrentUser() user: AuthUser, @Body() dto: RecordCertificationDto) {
    return this.certifications.record(user.tenantId, user.userId, dto);
  }
}
