import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsDateString, IsOptional, IsString, IsUUID } from 'class-validator';

export class RecordCertificationDto {
  @ApiProperty() @IsUUID() employeeId!: string;
  @ApiProperty() @IsUUID() certificationId!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() certificateNo?: string;
  @ApiProperty({ example: '2025-06-01' }) @IsDateString() issuedOn!: string;
  @ApiPropertyOptional({ description: 'Derived from validityMonths when omitted' })
  @IsOptional() @IsDateString() expiresOn?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() verified?: boolean;
}
