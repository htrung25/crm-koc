import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import {
  EKycDocumentType,
  EKycRejectReason,
  EKycStatus,
  EKycTier,
} from '../../../common/enum/kyc.enum';
import {
  DATE_ONLY_PATTERN,
  ID_NUMBER_PATTERN,
  KYC_TIER_MESSAGE,
  TAX_CODE_PATTERN,
} from '../constants/kyc.constants';

/** Trạng thái admin được đặt trực tiếp. LOCKED do hệ thống tự suy, không nhận. */
const REVIEWABLE_STATUSES = [
  EKycStatus.VERIFIED,
  EKycStatus.MORE_INFO,
  EKycStatus.REJECTED,
  EKycStatus.EXPIRED,
] as const;

/** Query của GET /admin/kyc. */
export class KycFilterDto extends PaginationDto {
  @IsOptional()
  // query string luôn là chuỗi: '2' phải thành 2 thì @IsEnum mới pass
  @Type(() => Number)
  @IsEnum(EKycStatus, {
    message:
      'status must be 1 (draft), 2 (pending), 3 (more_info), 4 (verified), 5 (rejected), 6 (locked) or 7 (expired)',
  })
  @ApiPropertyOptional({ enum: EKycStatus, enumName: 'EKycStatus' })
  status?: EKycStatus;

  @IsOptional()
  @Type(() => Number)
  @IsEnum(EKycTier, { message: KYC_TIER_MESSAGE })
  @ApiPropertyOptional({ enum: EKycTier, enumName: 'EKycTier' })
  tier?: EKycTier;
}

/** Query chọn tầng cho các route KYC của người dùng. */
export class KycTierQueryDto {
  @Type(() => Number)
  @IsEnum(EKycTier, { message: KYC_TIER_MESSAGE })
  @ApiProperty({
    enum: EKycTier,
    enumName: 'EKycTier',
    description: '1 = identity (CCCD), 2 = business (license + tax)',
  })
  tier: EKycTier;
}

/** Body của POST /kyc/submissions/me/documents. File đi kèm ở phần multipart. */
export class UploadKycDocumentDto {
  @Type(() => Number)
  @IsEnum(EKycDocumentType, {
    message:
      'docType must be 1 (business_license), 2 (tax_certificate), 3 (id_card_front), 4 (id_card_back) or 5 (portrait_with_id)',
  })
  @ApiProperty({ enum: EKycDocumentType, enumName: 'EKycDocumentType' })
  docType: EKycDocumentType;
}

/** Body của PATCH /admin/kyc/:id/status. */
export class ReviewKycDto {
  @Type(() => Number)
  @IsIn(REVIEWABLE_STATUSES as readonly number[], {
    message:
      'status must be 4 (verified), 3 (more_info), 5 (rejected) or 7 (expired)',
  })
  @ApiProperty({ enum: REVIEWABLE_STATUSES })
  status: (typeof REVIEWABLE_STATUSES)[number];

  @IsOptional()
  @Type(() => Number)
  @IsEnum(EKycRejectReason, {
    message:
      'rejectReason must be 1 (blurry_image), 2 (info_mismatch), 3 (expired_document), 4 (suspected_forgery) or 5 (other)',
  })
  @ApiPropertyOptional({
    enum: EKycRejectReason,
    enumName: 'EKycRejectReason',
    description: 'Required when status = rejected',
  })
  rejectReason?: EKycRejectReason;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @ApiPropertyOptional({
    maxLength: 2000,
    description:
      "Required when rejectReason = 'other', or when status = more_info",
  })
  reviewNote?: string;

  // Mức 1: đọc từ giấy tờ, bắt buộc khi status = verified theo tầng của hồ sơ.
  @IsOptional()
  @IsString()
  @MaxLength(255)
  @ApiPropertyOptional({ maxLength: 255, description: 'Tier 1: name on ID' })
  fullName?: string;

  @IsOptional()
  @Matches(ID_NUMBER_PATTERN, { message: 'idNumber must be 12 digits' })
  @ApiPropertyOptional({
    example: '001099012345',
    description: 'Tier 1: stored only as HMAC + last 4 digits',
  })
  idNumber?: string;

  @IsOptional()
  @Matches(DATE_ONLY_PATTERN, { message: 'dateOfBirth must be YYYY-MM-DD' })
  @IsDateString({ strict: true })
  @ApiPropertyOptional({ format: 'date', description: 'Tier 1' })
  dateOfBirth?: string;

  @IsOptional()
  @Matches(DATE_ONLY_PATTERN, { message: 'idExpiresAt must be YYYY-MM-DD' })
  @IsDateString({ strict: true })
  @ApiPropertyOptional({
    format: 'date',
    description: 'Tier 1: ID expiry; KYC never outlives it',
  })
  idExpiresAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  @ApiPropertyOptional({ maxLength: 255, description: 'Tier 2: legal name' })
  legalName?: string;

  @IsOptional()
  @Matches(TAX_CODE_PATTERN, {
    message: 'taxCode must be 10 digits or 10-3 digits',
  })
  @ApiPropertyOptional({ example: '0101234567', description: 'Tier 2' })
  taxCode?: string;

  @IsOptional()
  @IsBoolean()
  @ApiPropertyOptional({
    default: false,
    description:
      'Tier 2: confirm the tax code may be shared with other verified accounts',
  })
  allowSharedTaxCode?: boolean;
}

/** Một dòng hồ sơ KYC. */
export class KycSubmissionDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  accountId: string;

  @ApiProperty({ enum: EKycTier, enumName: 'EKycTier' })
  tier: EKycTier;

  @ApiProperty({ enum: EKycStatus, enumName: 'EKycStatus' })
  status: EKycStatus;

  @ApiProperty({ nullable: true, type: String })
  fullName: string | null;

  @ApiProperty({ nullable: true, type: String, example: '2345' })
  idNumberLast4: string | null;

  @ApiProperty({ nullable: true, type: String, format: 'date' })
  dateOfBirth: string | null;

  @ApiProperty({ nullable: true, type: String, format: 'date' })
  idExpiresAt: string | null;

  @ApiProperty({ nullable: true, type: String })
  legalName: string | null;

  @ApiProperty({ nullable: true, type: String })
  taxCode: string | null;

  @ApiProperty({ minimum: 1, maximum: 3 })
  attemptNo: number;

  @ApiProperty()
  priority: boolean;

  @ApiProperty({ nullable: true, type: Date, format: 'date-time' })
  submittedAt: Date | null;

  @ApiProperty({ nullable: true, type: Date, format: 'date-time' })
  reviewedAt: Date | null;

  @ApiProperty({ nullable: true, type: String, format: 'uuid' })
  reviewedBy: string | null;

  @ApiProperty({
    nullable: true,
    enum: EKycRejectReason,
    enumName: 'EKycRejectReason',
  })
  rejectReason: EKycRejectReason | null;

  @ApiProperty({ nullable: true, type: String })
  reviewNote: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ format: 'date-time' })
  updatedAt: Date;
}

/**
 * Metadata một tài liệu. KHÔNG BAO GIỜ chứa storageKey — lộ khoá là lộ đường
 * tới tài liệu, kể cả khi bucket để private.
 */
export class KycDocumentDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: EKycDocumentType, enumName: 'EKycDocumentType' })
  docType: EKycDocumentType;

  @ApiProperty({ nullable: true, type: String })
  originalName: string | null;

  @ApiProperty()
  mimeType: string;

  @ApiProperty()
  sizeBytes: number;

  @ApiProperty({ nullable: true, type: Date, format: 'date-time' })
  deletedAt: Date | null;

  @ApiProperty({ format: 'date-time' })
  createdAt: Date;
}

/** Response của GET /kyc/submissions/me. */
export class KycMineResponseDto {
  @ApiProperty({ type: KycSubmissionDto, nullable: true })
  submission: KycSubmissionDto | null;

  @ApiProperty({ type: [KycDocumentDto] })
  documents: KycDocumentDto[];

  @ApiProperty({ minimum: 0, maximum: 3 })
  attemptsLeft: number;
}
