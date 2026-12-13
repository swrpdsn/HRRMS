import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray, IsBoolean, IsDateString, IsEnum, IsInt, IsLatitude, IsLongitude,
  IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested,
  ArrayMaxSize, ArrayMinSize,
} from 'class-validator';
import { PunchSource } from '@prisma/client';

class FixDto {
  @ApiProperty({ example: 21.1105 })
  @IsLatitude()
  latitude!: number;

  @ApiProperty({ example: 72.6502 })
  @IsLongitude()
  longitude!: number;

  @ApiPropertyOptional({ description: 'Reported accuracy radius in metres' })
  @IsOptional() @IsInt() @Min(0) @Max(100_000)
  accuracyM?: number;

  @ApiPropertyOptional({ description: 'Android only. iOS does not expose this.' })
  @IsOptional() @IsBoolean()
  mocked?: boolean;

  @ApiProperty({ description: 'When the device took the fix, ISO 8601' })
  @IsDateString()
  capturedAt!: string;
}

export class PunchInDto extends FixDto {
  @ApiPropertyOptional({ description: 'Site being punched into. Defaults to the current assignment.' })
  @IsOptional() @IsUUID()
  locationId?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40)
  projectCode?: string;

  @ApiPropertyOptional({ enum: PunchSource })
  @IsOptional() @IsEnum(PunchSource)
  source?: PunchSource;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(128)
  deviceId?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(32)
  appVersion?: string;

  @ApiPropertyOptional({
    description: 'Selfie taken at punch-in: base64 JPEG, PNG or WebP, up to 1 MB. Required when the tenant requires selfies.',
  })
  @IsOptional() @IsString() @MaxLength(1_500_000)
  selfie?: string;
}

export class PunchOutDto extends FixDto {}

export class PingDto extends FixDto {
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) @Max(400)
  speedMps?: number;

  @ApiPropertyOptional({ description: 'Battery percentage, for diagnosing gaps in the trail' })
  @IsOptional() @IsInt() @Min(0) @Max(100)
  batteryPct?: number;
}

export class PingBatchDto {
  @ApiProperty({ description: 'The open session these fixes belong to' })
  @IsUUID()
  sessionId!: string;

  @ApiProperty({ type: [PingDto], description: 'Up to 200 queued fixes per upload' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => PingDto)
  pings!: PingDto[];
}

export class ConsentDto {
  @ApiProperty({ description: 'Policy version the employee is accepting' })
  @IsString() @MaxLength(16)
  policyVersion!: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(128)
  deviceId?: string;
}

export class ReviewDecisionDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] })
  @IsEnum({ APPROVED: 'APPROVED', REJECTED: 'REJECTED' })
  decision!: 'APPROVED' | 'REJECTED';

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500)
  note?: string;
}
