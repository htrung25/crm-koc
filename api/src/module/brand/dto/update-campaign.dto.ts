import {
  SanitizeRichText,
  SanitizeText,
} from '../../../common/decorators/sanitize.decorator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  ECampaignObjective,
  ECompensationType,
  EPricingModel,
  EUsageRightsKind,
} from '../../../common/enum/campaign.enum';
import { ECreatorContent } from '../../../common/enum/creator-content.enum';
import { ESocialPlatform } from '../../../common/enum/social-platform.enum';
import { ProductBenefitDto } from './product-benefit.dto';

export class UpdateCampaignDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(6)
  @ApiPropertyOptional({ minimum: 1, maximum: 6, description: 'Wizard step' })
  wizardStep?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  @ApiPropertyOptional({ maxLength: 150 })
  title?: string | null;

  @IsOptional()
  @IsEnum(ECampaignObjective)
  @ApiPropertyOptional({ enum: ECampaignObjective })
  objective?: ECampaignObjective | null;

  @IsOptional()
  @IsUUID()
  @ApiPropertyOptional({ format: 'uuid' })
  categoryId?: string | null;

  @IsOptional()
  @SanitizeRichText()
  @IsString()
  @MaxLength(20000)
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 20000,
    description:
      'Sanitized HTML: p, br, strong, em, u, ul, ol, li, a (HTTPS href only)',
  })
  productDescription?: string | null;

  @IsOptional()
  @SanitizeText()
  @IsString()
  @MaxLength(2000)
  @ApiPropertyOptional({ maxLength: 2000 })
  keyMessage?: string | null;

  @IsOptional()
  @SanitizeText({ each: true })
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(50)
  @ApiPropertyOptional({ type: [String] })
  sellingPoints?: string[] | null;

  @IsOptional()
  @SanitizeText({ each: true })
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(50)
  @ApiPropertyOptional({ type: [String] })
  prohibitedContent?: string[] | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(30)
  @ApiPropertyOptional({ type: [String] })
  requiredHashtags?: string[] | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(30)
  @ApiPropertyOptional({ type: [String] })
  requiredMentions?: string[] | null;

  @IsOptional()
  @IsArray()
  @IsUrl({ protocols: ['https'], require_protocol: true }, { each: true })
  @ArrayMaxSize(20)
  @ApiPropertyOptional({ type: [String], description: 'HTTPS required' })
  requiredLinks?: string[] | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  @ApiPropertyOptional({ minimum: 1, maximum: 100 })
  creatorCount?: number | null;

  @IsOptional()
  @IsDateString({ strict: true })
  @ApiPropertyOptional({ format: 'date-time' })
  recruitingStartAt?: string | null;

  @IsOptional()
  @IsDateString({ strict: true })
  @ApiPropertyOptional({ format: 'date-time' })
  applicationDeadline?: string | null;

  @IsOptional()
  @IsArray()
  @IsEnum(ECreatorContent, { each: true })
  @ApiPropertyOptional({ enum: ECreatorContent, isArray: true })
  creatorContentCategories?: ECreatorContent[] | null;

  @IsOptional()
  @IsArray()
  @IsEnum(ESocialPlatform, { each: true })
  @ApiPropertyOptional({ enum: ESocialPlatform, isArray: true })
  creatorPlatforms?: ESocialPlatform[] | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  @ApiPropertyOptional({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })
  creatorMinFollowers?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(100)
  @ApiPropertyOptional({
    minimum: 0,
    maximum: 100,
    description: 'Unit: percent',
  })
  creatorMinEngagementRate?: number | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(63)
  @ApiPropertyOptional({ type: [String] })
  creatorCities?: string[] | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @ApiPropertyOptional({ maxLength: 2000 })
  creatorAudienceNote?: string | null;

  @IsOptional()
  @IsEnum(ECompensationType)
  @ApiPropertyOptional({ enum: ECompensationType })
  compensationType?: ECompensationType | null;

  @IsOptional()
  @IsEnum(EPricingModel)
  @ApiPropertyOptional({ enum: EPricingModel })
  pricingModel?: EPricingModel | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  @ApiPropertyOptional({
    minimum: 0,
    maximum: Number.MAX_SAFE_INTEGER,
    description: 'VND, integer',
  })
  cashUnitPrice?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  @ApiPropertyOptional({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })
  minCashUnitPrice?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  @ApiPropertyOptional({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })
  maxCashUnitPrice?: number | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => ProductBenefitDto)
  @ApiPropertyOptional({ type: ProductBenefitDto, nullable: true })
  productBenefit?: ProductBenefitDto | null;

  @IsOptional()
  @SanitizeText()
  @IsString()
  @MaxLength(2000)
  @ApiPropertyOptional({ maxLength: 2000 })
  usageRightsScope?: string | null;

  @IsOptional()
  @IsEnum(EUsageRightsKind)
  @ApiPropertyOptional({ enum: EUsageRightsKind })
  usageRightsKind?: EUsageRightsKind | null;

  @IsOptional()
  @IsDateString({ strict: true })
  @ApiPropertyOptional({ format: 'date-time' })
  usageRightsUntil?: string | null;

  @IsOptional()
  @SanitizeText()
  @IsString()
  @MaxLength(5000)
  @ApiPropertyOptional({ maxLength: 5000 })
  cancellationPolicy?: string | null;
}
