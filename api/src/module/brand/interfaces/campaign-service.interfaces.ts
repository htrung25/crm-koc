import {
  ECampaignAction,
  ECampaignPhase,
} from '../../../common/enum/campaign.enum';
import { Campaign } from '../entities/campaign.entity';
import { CampaignAsset } from '../entities/campaign-asset.entity';
import { CampaignDeliverable } from '../entities/campaign-deliverable.entity';
import { CampaignReviewSubmission } from '../entities/campaign-review-submission.entity';
import type { CampaignIssue } from './campaign.interfaces';

/** Tiền dạng chuỗi numeric(15,2); free = held − reserved. */
export interface CampaignEscrowSummary {
  held: string;
  reserved: string;
  free: string;
  closedAt: Date | null;
}

export type CampaignLatestReview = Pick<
  CampaignReviewSubmission,
  | 'revisionNumber'
  | 'status'
  | 'decision'
  | 'reasonCode'
  | 'feedbackItems'
  | 'decidedAt'
>;

export interface CampaignDeliverablesSync {
  deliverables: CampaignDeliverable[];
  version: number;
  warnings: CampaignIssue[];
}

export interface CampaignDetail {
  campaign: Campaign;
  deliverables: CampaignDeliverable[];
  assets: CampaignAsset[];
  warnings: CampaignIssue[];
  availableActions: ECampaignAction[];
  phase: ECampaignPhase | null;
  escrow: CampaignEscrowSummary | null;
  latestReview: CampaignLatestReview | null;
}
