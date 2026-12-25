import { ECampaignApplicationStatus } from '../../../common/enum/campaign-application.enum';

/** Enum là số nên thông điệp lỗi phải tự dịch. */
export const APPLICATION_STATUS_LABEL: Record<
  ECampaignApplicationStatus,
  string
> = {
  [ECampaignApplicationStatus.PENDING]: 'pending',
  [ECampaignApplicationStatus.APPROVED]: 'approved',
  [ECampaignApplicationStatus.REJECTED]: 'rejected',
  [ECampaignApplicationStatus.WITHDRAWN]: 'withdrawn',
};

// Brand từ chối (BY_BRAND) => creator chờ đủ time mới được nộp lại cùng campaign.
export const REAPPLY_COOLDOWN_HOURS = 72;

export const APPLICATION_STATUS_MESSAGE =
  'status must be 1 (pending), 2 (approved), 3 (rejected) or 4 (withdrawn)';

export const APPLICATION_LIST_FIELDS = [
  'id',
  'campaignId',
  'creatorId',
  'status',
  'message',
  'rejectReason',
  'rejectNote',
  'collaborationId',
  'decidedAt',
  'createdAt',
] as const;

// Màn khám phá của creator: bỏ cột jsonb và cột nội bộ (version, wizardStep, ký quỹ).
export const OPEN_CAMPAIGN_LIST_FIELDS = [
  'id',
  'code',
  'title',
  'objective',
  'categoryId',
  'creatorCount',
  'creatorPlatforms',
  'recruitingStartAt',
  'applicationDeadline',
  'compensationType',
  'cashUnitPrice',
] as const;

export const OPEN_CAMPAIGN_DETAIL_FIELDS = [
  ...OPEN_CAMPAIGN_LIST_FIELDS,
  'productDescription',
  'keyMessage',
  'sellingPoints',
  'prohibitedContent',
  'requiredHashtags',
  'requiredMentions',
  'requiredLinks',
  'creatorContentCategories',
  'creatorMinFollowers',
  'creatorMinEngagementRate',
  'creatorCities',
  'creatorAudienceNote',
  'productBenefit',
  'usageRightsScope',
  'usageRightsKind',
  'usageRightsUntil',
  'cancellationPolicy',
] as const;

export const OPEN_CAMPAIGN_ASSET_FIELDS = [
  'id',
  'position',
  'originalName',
  'mimeType',
  'sizeBytes',
] as const;
