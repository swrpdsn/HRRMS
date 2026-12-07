import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString, IsEmail, IsEnum, IsInt, IsNotEmpty, IsOptional, IsString,
  Matches, Min, MaxLength,
} from 'class-validator';
import { EmployeeStatus, EmploymentType, Gender } from '@prisma/client';

export class CreateEmployeeDto {
  @ApiProperty({ example: 'GMI-0142' })
  @IsString() @IsNotEmpty() @MaxLength(32)
  employeeCode!: string;

  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(80)
  firstName!: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80)
  middleName?: string;

  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(80)
  lastName!: string;

  @ApiPropertyOptional({ example: '1990-04-17' })
  @IsOptional() @IsDateString()
  dateOfBirth?: string;

  @ApiPropertyOptional({ enum: Gender })
  @IsOptional() @IsEnum(Gender)
  gender?: Gender;

  @ApiPropertyOptional() @IsOptional() @IsEmail()
  personalEmail?: string;

  @ApiPropertyOptional() @IsOptional() @IsEmail()
  workEmail?: string;

  @ApiPropertyOptional({ example: '+919820012345' })
  @IsOptional() @Matches(/^\+?[0-9]{10,15}$/, { message: 'Enter a valid mobile number.' })
  mobile?: string;

  @ApiProperty({ example: '2026-01-06' })
  @IsDateString()
  dateOfJoining!: string;

  @ApiProperty({ enum: EmploymentType })
  @IsEnum(EmploymentType)
  employmentType!: EmploymentType;

  @ApiPropertyOptional() @IsOptional() @IsString() legalEntityId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() departmentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() designationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() locationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() managerId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() costCenter?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() projectCode?: string;

  @ApiPropertyOptional({ example: 'ABCDE1234F' })
  @IsOptional() @Matches(/^[A-Z]{5}[0-9]{4}[A-Z]$/i, { message: 'Enter a valid PAN.' })
  pan?: string;

  @ApiPropertyOptional({ description: '12 digits. Stored masked and hashed only.' })
  @IsOptional() @IsString()
  aadhaar?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() uan?: string;
}

export class UpdateEmployeeDto extends PartialType(CreateEmployeeDto) {}

export class TransferEmployeeDto {
  @ApiProperty({ example: '2026-04-01' })
  @IsDateString()
  effectiveFrom!: string;

  @ApiPropertyOptional() @IsOptional() @IsString() departmentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() designationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() locationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() managerId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() costCenter?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() projectCode?: string;

  @ApiProperty({ example: 'Deployed to Hazira yard' })
  @IsString() @IsNotEmpty()
  reason!: string;
}

export class ListEmployeesDto {
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  page?: number;

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  pageSize?: number;

  @ApiPropertyOptional() @IsOptional() @IsString()
  search?: string;

  @ApiPropertyOptional({ enum: EmployeeStatus }) @IsOptional() @IsEnum(EmployeeStatus)
  status?: EmployeeStatus;

  @ApiPropertyOptional({ enum: EmploymentType }) @IsOptional() @IsEnum(EmploymentType)
  employmentType?: EmploymentType;

  @ApiPropertyOptional() @IsOptional() @IsString() locationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() departmentId?: string;
}
