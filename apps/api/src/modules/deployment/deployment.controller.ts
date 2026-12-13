import {
  Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { DeploymentService } from './deployment.service';
import {
  AddLeadDto, BulkMarkDto, CorrectDayDto, DefaultWeekOffDto, MarkDayDto, SaveWeekOffsDto, SetPolicyDto, SetRequirementDto,
} from './deployment.dto';
import { Audit, AuthUser, CurrentUser, RequirePermissions } from '../../common/decorators';

/**
 * Daily site-wise headcount. Site leads hold `deployment.lead` and are limited
 * to the sites they lead; owners and HR hold `deployment.view_all`.
 */
@ApiTags('deployment')
@ApiBearerAuth()
@Controller('deployment')
export class DeploymentController {
  constructor(private readonly deployment: DeploymentService) {}

  private dateOr(user: AuthUser, date?: string): Promise<string> | string {
    return date ?? this.deployment.todayFor(user.tenantId);
  }

  @Get('day')
  @ApiOperation({ summary: 'Totals and site-wise split for a date. Live before the cutoff, frozen after.' })
  @ApiQuery({ name: 'date', required: false, example: '2026-12-13' })
  async day(@CurrentUser() user: AuthUser, @Query('date') date?: string) {
    return this.deployment.day(user, await this.dateOr(user, date));
  }

  @Get('day/sites/:locationId')
  @ApiOperation({ summary: 'One site on a date, with names' })
  @ApiQuery({ name: 'date', required: false })
  async siteDay(
    @CurrentUser() user: AuthUser,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Query('date') date?: string,
  ) {
    return this.deployment.siteDay(user, locationId, await this.dateOr(user, date));
  }

  @Get('week')
  @ApiOperation({ summary: 'On site / deployed per site per day for the week containing the date' })
  @ApiQuery({ name: 'date', required: false })
  async week(@CurrentUser() user: AuthUser, @Query('date') date?: string) {
    return this.deployment.week(user, await this.dateOr(user, date));
  }

  @Get('alerts')
  @ApiQuery({ name: 'date', required: false })
  async alerts(@CurrentUser() user: AuthUser, @Query('date') date?: string) {
    return this.deployment.alerts(user, await this.dateOr(user, date));
  }

  @Post('marks')
  @Audit('DayMark', 'MARK')
  @ApiOperation({ summary: 'Site lead marks someone absent or half-day, before the cutoff' })
  mark(@CurrentUser() user: AuthUser, @Body() dto: MarkDayDto) {
    return this.deployment.mark(user, dto);
  }

  @Post('marks/all-present')
  @Audit('DayMark', 'MARK_ALL_PRESENT')
  @ApiOperation({ summary: 'Site lead marks everyone still unreported at a site as present' })
  markAllPresent(@CurrentUser() user: AuthUser, @Body() dto: BulkMarkDto) {
    return this.deployment.markAllPresent(user, dto);
  }

  @Get('week-offs')
  @ApiQuery({ name: 'locationId' })
  @ApiQuery({ name: 'date', required: false, description: 'Any date in the week' })
  async weekOffs(
    @CurrentUser() user: AuthUser,
    @Query('locationId', ParseUUIDPipe) locationId: string,
    @Query('date') date?: string,
  ) {
    return this.deployment.weekOffs(user, locationId, await this.dateOr(user, date));
  }

  @Put('week-offs')
  @Audit('WeekOff', 'ROSTER_SAVED')
  @ApiOperation({ summary: 'Replace a site\'s week-off roster for one week' })
  saveWeekOffs(@CurrentUser() user: AuthUser, @Body() dto: SaveWeekOffsDto) {
    return this.deployment.saveWeekOffs(user, dto);
  }

  @Put('employees/:employeeId/default-week-off')
  @Audit('Employee', 'DEFAULT_WEEK_OFF')
  @ApiOperation({ summary: "A person's usual week-off day, used until the lead sets a week's roster" })
  setDefaultWeekOff(
    @CurrentUser() user: AuthUser,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Body() dto: DefaultWeekOffDto,
  ) {
    return this.deployment.setDefaultWeekOff(user, employeeId, dto);
  }

  @Put('policy')
  @RequirePermissions('deployment.manage')
  @Audit('DeploymentPolicy', 'SET')
  @ApiOperation({ summary: 'Cutoff time, abscond streak, selfie requirement' })
  setPolicy(@CurrentUser() user: AuthUser, @Body() dto: SetPolicyDto) {
    return this.deployment.setPolicy(user, dto);
  }

  @Post('freeze')
  @RequirePermissions('deployment.manage')
  @Audit('DaySnapshot', 'FREEZE')
  @ApiOperation({ summary: 'Freeze a day. Also happens on the first read after the cutoff.' })
  async freeze(@CurrentUser() user: AuthUser, @Query('date') date?: string) {
    return this.deployment.freeze(user.tenantId, await this.dateOr(user, date));
  }

  @Patch('day/:employeeId')
  @RequirePermissions('deployment.manage')
  @Audit('DaySnapshot', 'CORRECT')
  @ApiOperation({ summary: 'HR correction of a frozen status. Reason required.' })
  correct(
    @CurrentUser() user: AuthUser,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Body() dto: CorrectDayDto,
  ) {
    return this.deployment.correct(user, employeeId, dto);
  }

  @Post('sites/:locationId/requirement')
  @RequirePermissions('deployment.manage')
  @Audit('SiteRequirement', 'SET')
  setRequirement(
    @CurrentUser() user: AuthUser,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Body() dto: SetRequirementDto,
  ) {
    return this.deployment.setRequirement(user, locationId, dto);
  }

  @Post('sites/:locationId/leads')
  @RequirePermissions('deployment.manage')
  @Audit('SiteLead', 'ADD')
  addLead(
    @CurrentUser() user: AuthUser,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Body() dto: AddLeadDto,
  ) {
    return this.deployment.addLead(user, locationId, dto);
  }

  @Delete('sites/:locationId/leads/:employeeId')
  @RequirePermissions('deployment.manage')
  @Audit('SiteLead', 'END')
  async removeLead(
    @CurrentUser() user: AuthUser,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Param('employeeId', ParseUUIDPipe) employeeId: string,
    @Query('date') date?: string,
  ) {
    return this.deployment.removeLead(user, locationId, employeeId, await this.dateOr(user, date));
  }
}
