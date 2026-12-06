import {
  BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Post, Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AttendanceService } from './attendance.service';
import {
  ConsentDto, PingBatchDto, PunchInDto, PunchOutDto, ReviewDecisionDto,
} from './attendance.dto';
import { Audit, AuthUser, CurrentUser, RequirePermissions } from '../../common/decorators';

@ApiTags('attendance')
@ApiBearerAuth()
@Controller('attendance')
export class AttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  private self(user: AuthUser): string {
    if (!user.employeeId) {
      throw new BadRequestException('This account is not linked to an employee record.');
    }
    return user.employeeId;
  }

  @Get('state')
  @ApiOperation({ summary: 'What the mobile app asks on launch: punched in, consent, ping interval' })
  state(@CurrentUser() user: AuthUser) {
    return this.attendance.currentState(user.tenantId, this.self(user));
  }

  @Post('consent')
  @Audit('TrackingConsent', 'CONSENT_GIVEN')
  @ApiOperation({ summary: 'Record consent to location tracking for the current policy version' })
  consent(@CurrentUser() user: AuthUser, @Body() dto: ConsentDto, @Req() req: any) {
    return this.attendance.giveConsent(user.tenantId, this.self(user), {
      ip: req.ip,
      deviceId: dto.deviceId,
      userAgent: req.headers['user-agent'],
    });
  }

  @Post('consent/revoke')
  @Audit('TrackingConsent', 'CONSENT_REVOKED')
  @ApiOperation({ summary: 'Withdraw consent. Closes any open session immediately.' })
  revoke(@CurrentUser() user: AuthUser) {
    return this.attendance.revokeConsent(user.tenantId, this.self(user));
  }

  @Post('punch-in')
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  @Audit('AttendanceSession', 'PUNCH_IN')
  punchIn(@CurrentUser() user: AuthUser, @Body() dto: PunchInDto) {
    return this.attendance.punchIn(user.tenantId, this.self(user), dto);
  }

  @Post('punch-out')
  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  @Audit('AttendanceSession', 'PUNCH_OUT')
  punchOut(@CurrentUser() user: AuthUser, @Body() dto: PunchOutDto) {
    return this.attendance.punchOut(user.tenantId, this.self(user), dto);
  }

  /**
   * Deliberately not audited: a row per hour per employee would bury the audit
   * trail that exists for punches, approvals and record changes. The pings are
   * themselves the record, and they expire on the retention schedule.
   */
  @Post('pings')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Upload queued background fixes for an open session' })
  pings(@CurrentUser() user: AuthUser, @Body() dto: PingBatchDto) {
    return this.attendance.recordPings(user.tenantId, this.self(user), dto);
  }

  @Get('review')
  @RequirePermissions('attendance.review')
  @ApiOperation({ summary: 'Punches flagged off-site, borderline or auto-closed' })
  reviewQueue(@CurrentUser() user: AuthUser) {
    return this.attendance.reviewQueue(user.tenantId);
  }

  @Post('review/:id')
  @RequirePermissions('attendance.review')
  @Audit('AttendanceSession', 'REVIEW')
  decide(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewDecisionDto,
  ) {
    return this.attendance.decideReview(user.tenantId, user.userId, id, dto.decision, dto.note);
  }

  /**
   * Separate permission from employee.read on purpose. A manager who can see
   * someone's record should not automatically be able to replay their day.
   */
  @Get('sessions/:id/trail')
  @RequirePermissions('location.view')
  @Audit('AttendanceSession', 'TRAIL_VIEWED')
  trail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.attendance.sessionTrail(user.tenantId, id);
  }
}
