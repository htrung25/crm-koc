import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional } from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import {
  EAdminNotificationResource,
  EAdminNotificationType,
} from '../../../common/enum/admin-notification.enum';

export class AdminNotificationFilterDto extends PaginationDto {
  // query string luôn là 'true'/'false' dạng chuỗi
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  @ApiPropertyOptional({ type: Boolean, description: 'true = unread only' })
  unread?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsEnum(EAdminNotificationType)
  @ApiPropertyOptional({
    enum: EAdminNotificationType,
    enumName: 'EAdminNotificationType',
  })
  type?: EAdminNotificationType;
}

export class AdminNotificationItemDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({
    enum: EAdminNotificationType,
    enumName: 'EAdminNotificationType',
    description:
      '1 = collaboration disputed, 2 = new withdrawal, 3 = withdrawal overdue, ' +
      '4 = campaign submitted for review',
  })
  type: EAdminNotificationType;

  @ApiProperty({
    enum: EAdminNotificationResource,
    enumName: 'EAdminNotificationResource',
  })
  resourceType: EAdminNotificationResource;

  @ApiProperty({ format: 'uuid' })
  resourceId: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description:
      'Snapshot at notify time. disputed: disputeReason, disputedByRole, brandId, creatorId. ' +
      'new withdrawal: transactionCode, amount, accountId. ' +
      'overdue: transactionCode, amount, claimedBy, processingStartedAt. ' +
      'campaign submitted: submissionId, revisionNumber, campaignCode, title, brandId',
  })
  payload: Record<string, unknown>;

  @ApiProperty({ nullable: true, type: Date, format: 'date-time' })
  readAt: Date | null;

  @ApiProperty({
    format: 'date-time',
    description: 'Last time it was raised; expires after the TTL from here',
  })
  createdAt: Date;
}

export class UnreadCountResponseDto {
  @ApiProperty({ example: 3 })
  count: number;
}

export class ReadAllResponseDto {
  @ApiProperty({ example: 3 })
  updated: number;
}
