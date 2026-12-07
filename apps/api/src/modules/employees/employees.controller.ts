import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { EmployeesService } from './employees.service';
import { CreateEmployeeDto, ListEmployeesDto, TransferEmployeeDto, UpdateEmployeeDto } from './employees.dto';
import { Audit, AuthUser, CurrentUser, RequirePermissions } from '../../common/decorators';

@ApiTags('employees')
@ApiBearerAuth()
@Controller('employees')
export class EmployeesController {
  constructor(private readonly employees: EmployeesService) {}

  @Get()
  @RequirePermissions('employee.read')
  @ApiOperation({ summary: 'List employees with the org placement in force today' })
  list(@CurrentUser() user: AuthUser, @Query() query: ListEmployeesDto) {
    return this.employees.list(user.tenantId, query);
  }

  @Get(':id')
  @RequirePermissions('employee.read')
  findOne(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.employees.findOne(user.tenantId, id);
  }

  @Get(':id/assignment')
  @RequirePermissions('employee.read')
  @ApiOperation({ summary: 'Org placement as it stood on a given date' })
  asOn(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('date') date?: string,
  ) {
    return this.employees.assignmentAsOn(user.tenantId, id, date ? new Date(date) : new Date());
  }

  @Post()
  @RequirePermissions('employee.create')
  @Audit('Employee')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateEmployeeDto) {
    return this.employees.create(user.tenantId, user.userId, dto);
  }

  @Patch(':id')
  @RequirePermissions('employee.update')
  @Audit('Employee')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEmployeeDto,
  ) {
    return this.employees.update(user.tenantId, user.userId, id, dto);
  }

  @Post(':id/transfer')
  @RequirePermissions('employee.transfer')
  @Audit('EmployeeAssignment', 'TRANSFER')
  transfer(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TransferEmployeeDto,
  ) {
    return this.employees.transfer(user.tenantId, user.userId, id, dto);
  }
}
