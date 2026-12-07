import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { LeaveService } from './leave.service';
import { ApplyLeaveDto, DecideLeaveDto } from './leave.dto';
import { Audit, AuthUser, CurrentUser, RequirePermissions } from '../../common/decorators';

@ApiTags('leave')
@ApiBearerAuth()
@Controller('leave')
export class LeaveController {
  constructor(private readonly leave: LeaveService) {}

  @Get('balances')
  @ApiOperation({ summary: 'Leave balances for the signed-in employee' })
  balances(@CurrentUser() user: AuthUser, @Query('year') year?: string) {
    if (!user.employeeId) throw new BadRequestException('This account is not linked to an employee record.');
    return this.leave.balances(user.tenantId, user.employeeId, year ? Number(year) : undefined);
  }

  @Get('requests')
  requests(@CurrentUser() user: AuthUser) {
    if (!user.employeeId) throw new BadRequestException('This account is not linked to an employee record.');
    return this.leave.myRequests(user.tenantId, user.employeeId);
  }

  @Get('inbox')
  @ApiOperation({ summary: 'Leave requests waiting on you' })
  inbox(@CurrentUser() user: AuthUser) {
    if (!user.employeeId) return [];
    return this.leave.inbox(user.tenantId, user.employeeId);
  }

  @Post('requests')
  @Audit('LeaveRequest', 'APPLY')
  apply(@CurrentUser() user: AuthUser, @Body() dto: ApplyLeaveDto) {
    const onBehalf = dto.employeeId && dto.employeeId !== user.employeeId;
    if (onBehalf && !user.permissions.includes('leave.apply_on_behalf') && !user.permissions.includes('*')) {
      throw new BadRequestException('You cannot apply for leave on behalf of another employee.');
    }
    const employeeId = onBehalf ? dto.employeeId! : user.employeeId;
    if (!employeeId) throw new BadRequestException('This account is not linked to an employee record.');
    return this.leave.apply(user.tenantId, user.userId, employeeId, dto);
  }

  @Post('requests/:id/decision')
  @RequirePermissions('leave.approve')
  @Audit('LeaveRequest', 'APPROVE')
  decide(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DecideLeaveDto,
  ) {
    const canOverride = user.permissions.includes('leave.override') || user.permissions.includes('*');
    return this.leave.decide(user.tenantId, user.employeeId, canOverride, id, dto);
  }

  @Post('requests/:id/cancel')
  @Audit('LeaveRequest', 'CANCEL')
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    if (!user.employeeId) throw new BadRequestException('This account is not linked to an employee record.');
    return this.leave.cancel(user.tenantId, user.employeeId, id);
  }
}
