import type { Campaign } from '../../brand/entities/campaign.entity';
import type { CampaignAsset } from '../../brand/entities/campaign-asset.entity';
import type { CampaignDeliverable } from '../../brand/entities/campaign-deliverable.entity';
import type {
  APPLICATION_LIST_FIELDS,
  OPEN_CAMPAIGN_ASSET_FIELDS,
  OPEN_CAMPAIGN_DETAIL_FIELDS,
  OPEN_CAMPAIGN_LIST_FIELDS,
} from '../constants/campaign-application.constants';
import type { CampaignApplication } from '../entities/campaign-application.entity';

/** remaining là con số FE dựa vào để chặn; đã tính cả ký quỹ trống. */
export interface CampaignSlots {
  total: number;
  taken: number;
  remaining: number;
}

export type CampaignApplicationItem = Pick<
  CampaignApplication,
  (typeof APPLICATION_LIST_FIELDS)[number]
>;

export type OpenCampaignItem = Pick<
  Campaign,
  (typeof OPEN_CAMPAIGN_LIST_FIELDS)[number]
> & {
  brandName: string | null;
  coverImageId: string | null;
  slots: CampaignSlots;
};

export type OpenCampaignAssetItem = Pick<
  CampaignAsset,
  (typeof OPEN_CAMPAIGN_ASSET_FIELDS)[number]
>;

export interface OpenCampaignDetail {
  campaign: Pick<Campaign, (typeof OPEN_CAMPAIGN_DETAIL_FIELDS)[number]> & {
    brandName: string | null;
  };
  deliverables: CampaignDeliverable[];
  slots: CampaignSlots;
  productImages: OpenCampaignAssetItem[];
  referenceFiles: OpenCampaignAssetItem[];
  /** Hồ sơ gần nhất của creator đang xem; null nếu chưa nộp. */
  myApplication: CampaignApplicationItem | null;
}
