import { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import type { ECampaignAction } from '../../../common/enum/campaign.enum';
import type { Campaign } from '../entities/campaign.entity';
import type {
  CAMPAIGN_LIST_FIELDS,
  CAMPAIGN_SORT_FIELDS,
} from '../constants/campaign.constants';

export type CampaignListItem = Pick<
  Campaign,
  (typeof CAMPAIGN_LIST_FIELDS)[number]
> & { availableActions: ECampaignAction[] };
export type CampaignSortField = (typeof CAMPAIGN_SORT_FIELDS)[number];

export type {
  CampaignDeliverableDuration,
  CampaignProductBenefit,
  CampaignAppliedPolicy,
  CampaignFeedbackItem,
  CampaignIssue,
  CampaignSnapshot,
  CampaignValidationInput,
  CampaignValidationResult,
  CashFloorInput,
  CashFloorResolution,
} from '../interfaces/campaign.interfaces';

export type CampaignValidationMode = 'draft' | 'submit' | 'approve';
export type CampaignTransitionPatch = Omit<
  QueryDeepPartialEntity<Campaign>,
  'id' | 'brandId' | 'status' | 'version'
>;
export type {
  CampaignActor,
  CampaignTransitionInput,
} from '../interfaces/campaign.interfaces';
