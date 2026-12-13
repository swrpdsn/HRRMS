import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import { StaffingService } from './staffing.service';
import { Audit, AuthUser, CurrentUser } from '../../common/decorators';

export class ImportMastersheetDto {
  @ApiProperty({ description: 'The .xlsx file, base64. In Google Sheets: File → Download → Microsoft Excel.' })
  @IsString() @MaxLength(1_400_000)
  fileBase64!: string;

  @ApiPropertyOptional({ description: 'Fixes from the dry run: location text in the sheet → site name', example: { Kochi: 'Kochi - LuLu Mall' } })
  @IsOptional() @IsObject()
  aliases?: Record<string, string>;

  @ApiPropertyOptional({ default: true, description: 'Only report what would change' })
  @IsOptional() @IsBoolean()
  dryRun?: boolean;
}

export class StatusNoteDto {
  @ApiProperty({ nullable: true }) @IsOptional() @IsString() @MaxLength(500)
  statusNote!: string | null;
}

@ApiTags('staffing')
@ApiBearerAuth()
@Controller('staffing')
export class StaffingController {
  constructor(private readonly staffing: StaffingService) {}

  @Get('dashboard')
  @ApiOperation({ summary: 'Per site: required, selected, yet to join, active, open, exits this month' })
  dashboard(@CurrentUser() user: AuthUser) {
    return this.staffing.dashboard(user);
  }

  @Post('import/mastersheet')
  @Audit('Employee', 'MASTERSHEET_IMPORT')
  @ApiOperation({ summary: 'Import the client mastersheet. Dry run by default: reports changes and problems, writes nothing.' })
  async import(@CurrentUser() user: AuthUser, @Body() dto: ImportMastersheetDto) {
    const sheets = await this.staffing.readWorkbook(dto.fileBase64);
    return this.staffing.importMastersheet(user, sheets, dto.aliases ?? {}, dto.dryRun ?? true);
  }

  @Patch('sites/:locationId/status-note')
  @Audit('Location', 'STATUS_NOTE')
  setStatusNote(
    @CurrentUser() user: AuthUser,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Body() dto: StatusNoteDto,
  ) {
    return this.staffing.setStatusNote(user, locationId, dto.statusNote ?? null);
  }
}
