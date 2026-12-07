import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsDateString, IsEnum, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { RequestStatus } from '@prisma/client';

export class ApplyLeaveDto {
  @ApiProperty() @IsUUID()
  leaveTypeId!: string;

  @ApiProperty({ example: '2026-09-14' }) @IsDateString()
  fromDate!: string;

  @ApiProperty({ example: '2026-09-18' }) @IsDateString()
  toDate!: string;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  halfDayStart?: boolean;

  @ApiPropertyOptional() @IsOptional() @IsBoolean()
  halfDayEnd?: boolean;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({ description: 'HR applying on behalf of an employee' })
  @IsOptional() @IsUUID()
  employeeId?: string;
}

export class DecideLeaveDto {
  @ApiProperty({ enum: [RequestStatus.APPROVED, RequestStatus.REJECTED] })
  @IsEnum(RequestStatus)
  @IsIn([RequestStatus.APPROVED, RequestStatus.REJECTED])
  decision!: RequestStatus;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500)
  comment?: string;
}
