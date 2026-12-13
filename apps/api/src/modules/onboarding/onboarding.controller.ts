import { Body, Controller, Delete, Get, Headers, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  IsIn, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, ValidateNested,
} from 'class-validator';
import { OnboardingService } from './onboarding.service';
import { Audit, AuthUser, CurrentUser, Public } from '../../common/decorators';
import { DOC_KINDS, JoinForm } from './onboarding.rules';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class CreateInviteDto {
  @ApiProperty({ example: 'Rahul Kumar' }) @IsString() @IsNotEmpty() @MaxLength(120)
  name!: string;

  @ApiProperty({ example: '9876543210' }) @IsString() @MaxLength(20)
  mobile!: string;

  @ApiPropertyOptional() @IsOptional() @IsUUID()
  locationId?: string;

  @ApiPropertyOptional() @IsOptional() @IsUUID()
  designationId?: string;

  @ApiPropertyOptional({ example: '2026-12-20' }) @IsOptional() @Matches(DATE)
  expectedJoining?: string;

  @ApiPropertyOptional({ example: 20000 }) @IsOptional() @IsInt() @Min(0)
  monthlyCtc?: number;
}

export class ReturnDto {
  @ApiProperty({ example: 'Aadhaar back photo is blurred. Upload again.' }) @IsString() @MaxLength(500)
  note!: string;
}

export class ApproveDto {
  @ApiPropertyOptional({ description: 'Leave out to take the next code in the series' })
  @IsOptional() @IsString() @MaxLength(32)
  employeeCode?: string;

  @ApiPropertyOptional() @IsOptional() @Matches(DATE)
  dateOfJoining?: string;
}

export class VerifyDto {
  @ApiProperty({ example: '123456' }) @Matches(/^\d{6}$/, { message: 'The code is 6 digits.' })
  code!: string;
}

class FormFields implements JoinForm {
  @IsOptional() @IsString() @MaxLength(120) fullName?: string;
  @IsOptional() @IsString() @MaxLength(120) fatherName?: string;
  @IsOptional() @IsString() @MaxLength(10) dateOfBirth?: string;
  @IsOptional() @IsIn(['MALE', 'FEMALE', 'OTHER']) gender?: 'MALE' | 'FEMALE' | 'OTHER';
  @IsOptional() @IsString() @MaxLength(20) altMobile?: string;
  @IsOptional() @IsString() @MaxLength(120) email?: string;
  @IsOptional() @IsString() @MaxLength(400) currentAddress?: string;
  @IsOptional() @IsString() @MaxLength(400) permanentAddress?: string;
  @IsOptional() @IsString() @MaxLength(120) emergencyName?: string;
  @IsOptional() @IsString() @MaxLength(40) emergencyRelation?: string;
  @IsOptional() @IsString() @MaxLength(20) emergencyMobile?: string;
  @IsOptional() @IsString() @MaxLength(120) qualification?: string;
  @IsOptional() @IsString() @MaxLength(20) aadhaarNumber?: string;
  @IsOptional() @IsString() @MaxLength(10) pan?: string;
  @IsOptional() @IsString() @MaxLength(20) uan?: string;
  @IsOptional() @IsString() @MaxLength(20) esicNumber?: string;
  @IsOptional() @IsString() @MaxLength(120) bankHolderName?: string;
  @IsOptional() @IsString() @MaxLength(120) bankName?: string;
  @IsOptional() @IsString() @MaxLength(11) ifsc?: string;
  @IsOptional() @IsString() @MaxLength(24) accountNumber?: string;
  @IsOptional() @IsString() @MaxLength(24) accountNumberConfirm?: string;
}

export class SaveFormDto {
  @ApiProperty() @IsObject() @ValidateNested() @Type(() => FormFields)
  form!: FormFields;
}

export class UploadDto {
  @ApiProperty({ enum: DOC_KINDS }) @IsIn([...DOC_KINDS])
  kind!: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120)
  fileName?: string;

  @ApiProperty({ description: 'base64, photo or PDF, up to 1.4 MB' }) @IsString() @MaxLength(1_900_000)
  fileBase64!: string;
}

/** HR side: send links, review, approve. */
@ApiTags('onboarding')
@ApiBearerAuth()
@Controller('onboarding/invites')
export class OnboardingController {
  constructor(private readonly onboarding: OnboardingService) {}

  @Post()
  @Audit('OnboardingInvite', 'CREATE')
  @ApiOperation({ summary: 'Create a joining link. Returns the link, the code (manual mode) and a WhatsApp message — shown once.' })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateInviteDto) {
    return this.onboarding.createInvite(user, dto);
  }

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.onboarding.list(user);
  }

  @Get(':id')
  detail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.onboarding.detail(user, id);
  }

  @Post(':id/reissue')
  @Audit('OnboardingInvite', 'REISSUE')
  @ApiOperation({ summary: 'New link and code; the old link stops working' })
  reissue(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.onboarding.reissue(user, id);
  }

  @Post(':id/return')
  @Audit('OnboardingInvite', 'RETURN')
  returnToJoiner(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReturnDto) {
    return this.onboarding.returnToJoiner(user, id, dto.note);
  }

  @Post(':id/approve')
  @Audit('OnboardingInvite', 'APPROVE')
  approve(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ApproveDto) {
    return this.onboarding.approve(user, id, dto);
  }

  @Post(':id/revoke')
  @Audit('OnboardingInvite', 'REVOKE')
  revoke(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.onboarding.revoke(user, id);
  }
}

/** Joiner side: no login. The link plus the code is the key. */
@ApiTags('join')
@Public()
@Throttle({ default: { limit: 30, ttl: 60_000 } })
@ApiHeader({ name: 'x-join-session', required: false, description: 'From /verify' })
@Controller('public/join/:token')
export class JoinController {
  constructor(private readonly onboarding: OnboardingService) {}

  @Get()
  info(@Param('token') token: string) {
    return this.onboarding.publicInfo(token);
  }

  @Post('code')
  @Throttle({ default: { limit: 3, ttl: 600_000 } })
  sendCode(@Param('token') token: string) {
    return this.onboarding.sendCode(token);
  }

  @Post('verify')
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  verify(@Param('token') token: string, @Body() dto: VerifyDto) {
    return this.onboarding.verify(token, dto.code);
  }

  @Get('form')
  getForm(@Param('token') token: string, @Headers('x-join-session') session?: string) {
    return this.onboarding.getForm(token, session);
  }

  @Put('form')
  saveForm(@Param('token') token: string, @Body() dto: SaveFormDto, @Headers('x-join-session') session?: string) {
    return this.onboarding.saveForm(token, session, dto.form);
  }

  @Post('documents')
  @Throttle({ default: { limit: 20, ttl: 600_000 } })
  upload(@Param('token') token: string, @Body() dto: UploadDto, @Headers('x-join-session') session?: string) {
    return this.onboarding.uploadDocument(token, session, dto.kind, dto.fileName ?? '', dto.fileBase64);
  }

  @Delete('documents/:docId')
  deleteDoc(
    @Param('token') token: string,
    @Param('docId', ParseUUIDPipe) docId: string,
    @Headers('x-join-session') session?: string,
  ) {
    return this.onboarding.deleteDocument(token, session, docId);
  }

  @Post('submit')
  submit(@Param('token') token: string, @Headers('x-join-session') session?: string) {
    return this.onboarding.submit(token, session);
  }
}
