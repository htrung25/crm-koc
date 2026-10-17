import { Campaign } from '../entities/campaign.entity';
import { CampaignDeliverable } from '../entities/campaign-deliverable.entity';
import type { CampaignIssue } from './campaign.interfaces';

export interface CampaignDetail {
  campaign: Campaign;
  deliverables: CampaignDeliverable[];
  warnings: CampaignIssue[];
}
