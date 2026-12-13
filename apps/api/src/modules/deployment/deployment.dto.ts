import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class MarkDayDto {
  @ApiProperty() @IsUUID()
  employeeId!: string;

  @ApiProperty({ example: '2026-12-13' }) @Matches(DATE)
  date!: string;

  @ApiProperty({ enum: ['PRESENT', 'ABSENT', 'HALF_DAY', 'CLEAR'], description: 'CLEAR removes an earlier mark' })
  @IsIn(['PRESENT', 'ABSENT', 'HALF_DAY', 'CLEAR'])
  mark!: 'PRESENT' | 'ABSENT' | 'HALF_DAY' | 'CLEAR';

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

  @ApiPropertyOptional({ default: true, description: 'Saturday and Sunday need everyone on site: no week-offs' })
  @IsOptional() @IsBoolean()
  weekendFullHouse?: boolean;

  @ApiProperty({ example: '2026-12-14' }) @Matches(DATE)
  effectiveFrom!: string;
}

export class AddLeadDto {
  @ApiProperty() @IsUUID()
  employeeId!: string;

  @ApiProperty({ example: '2026-12-14' }) @Matches(DATE)
  effectiveFrom!: string;
}

export class DefaultWeekOffDto {
  @ApiProperty({ nullable: true, example: 2, description: '0 = Monday ... 6 = Sunday; null clears it' })
  @ValidateIf((o) => o.weekday !== null) @IsInt() @Min(0) @Max(6)
  weekday!: number | null;
}

export class SetPolicyDto {
  @ApiPropertyOptional({ example: '12:30' }) @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  cutoffTime?: string;

  @ApiPropertyOptional({ example: 3 }) @IsOptional() @IsInt() @Min(1) @Max(30)
  abscondStreakDays?: number;

  @ApiPropertyOptional({ description: 'Punch-in must carry a selfie' }) @IsOptional() @IsBoolean()
  selfieRequired?: boolean;

  @ApiPropertyOptional({ description: 'Site leads may mark people present' }) @IsOptional() @IsBoolean()
  leadMarksPresence?: boolean;
}

export class BulkMarkDto {
  @ApiProperty() @IsUUID()
  locationId!: string;

  @ApiProperty({ example: '2026-12-13' }) @Matches(DATE)
  date!: string;

  @ApiProperty({ enum: ['PRESENT'], description: 'Marks everyone at the site with no status yet' })
  @IsIn(['PRESENT'])
  mark!: 'PRESENT';
}
