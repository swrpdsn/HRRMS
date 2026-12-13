import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class MarkDayDto {
  @ApiProperty() @IsUUID()
  employeeId!: string;

  @ApiProperty({ example: '2026-12-13' }) @Matches(DATE)
  date!: string;

  @ApiProperty({ enum: ['ABSENT', 'HALF_DAY', 'CLEAR'], description: 'CLEAR removes an earlier mark' })
  @IsIn(['ABSENT', 'HALF_DAY', 'CLEAR'])
  mark!: 'ABSENT' | 'HALF_DAY' | 'CLEAR';

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300)
  reason?: string;
}

export class WeekOffEntryDto {
  @ApiProperty() @IsUUID()
  employeeId!: string;

  @ApiProperty({ example: ['2026-12-16'] })
  @IsArray() @ArrayMaxSize(7) @Matches(DATE, { each: true })
  dates!: string[];
}

export class SaveWeekOffsDto {
  @ApiProperty() @IsUUID()
  locationId!: string;

  @ApiProperty({ example: '2026-12-14', description: 'Monday of the week' }) @Matches(DATE)
  weekStart!: string;

  @ApiProperty({ type: [WeekOffEntryDto] })
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => WeekOffEntryDto)
  entries!: WeekOffEntryDto[];
}

export class CorrectDayDto {
  @ApiProperty({ example: '2026-12-13' }) @Matches(DATE)
  date!: string;

  @ApiProperty({ enum: ['PRESENT', 'HALF_DAY', 'LEAVE', 'WEEK_OFF', 'ABSENT', 'NOT_REPORTED'] })
  @IsIn(['PRESENT', 'HALF_DAY', 'LEAVE', 'WEEK_OFF', 'ABSENT', 'NOT_REPORTED'])
  status!: 'PRESENT' | 'HALF_DAY' | 'LEAVE' | 'WEEK_OFF' | 'ABSENT' | 'NOT_REPORTED';

  @ApiProperty({ description: 'Why the frozen status is being changed' })
  @IsString() @MaxLength(300)
  note!: string;
}

export class SetRequirementDto {
  @ApiProperty({ example: 10 }) @IsInt() @Min(0)
  requiredHeadcount!: number;

  @ApiPropertyOptional({ example: 7 }) @IsOptional() @IsInt() @Min(0)
  minOnSite?: number;

  @ApiProperty({ example: '2026-12-14' }) @Matches(DATE)
  effectiveFrom!: string;
}

export class AddLeadDto {
  @ApiProperty() @IsUUID()
  employeeId!: string;

  @ApiProperty({ example: '2026-12-14' }) @Matches(DATE)
  effectiveFrom!: string;
}
