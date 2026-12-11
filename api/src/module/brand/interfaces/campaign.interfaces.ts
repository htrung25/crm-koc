import {
  ECampaignActorType,
  ECampaignStatus,
  ECompensationType,
} from '../../../common/enum/campaign.enum';
import { Campaign } from '../entities/campaign.entity';
import { CampaignAsset } from '../entities/campaign-asset.entity';
import { CampaignCategory } from '../entities/campaign-category.entity';
import {
  CampaignDeliverable,
  CampaignDeliverableDuration,
} from '../entities/campaign-deliverable.entity';

export type { CampaignDeliverableDuration };

export interface CampaignProductBenefit {
  description?: string | null;
  quantity?: number | null;
  delivery?: string | null;
}

/** Snapshot gửi trước khi có deliverableId không mang trường này: bên đọc phải xử lý thiếu. */
export interface CampaignSnapshotDeliverable extends Record<string, unknown> {
  deliverableId?: string;
}

/** Một mục admin yêu cầu sửa; fieldPath cùng dạng path của diff T08. */
export interface CampaignFeedbackItem {
  fieldPath: string;
  message: string;
}

export interface CampaignSnapshot {
  campaign: Record<string, unknown>;
  deliverables: CampaignSnapshotDeliverable[];
  assets: Record<string, unknown>[];
}

/** Chính sách đang áp lúc gửi. Số tiền lưu chuỗi vì jsonb dùng double. */
export interface CampaignAppliedPolicy {
  capturedAt: string;
  cashFloor: { value: string | null; sourceKey: string | null };
  category: { id: string | null; policy: string | null };
}

export interface CashFloorInput {
  compensationType: ECompensationType;
}

export interface CashFloorResolution {
  /** Ngân sách tối thiểu (VND) của cả campaign. */
  value: bigint;
  sourceKey: string;
}

export interface CampaignIssue {
  /** Tên constraint cho lỗi field, tên hằng EBusinessCode cho luật nghiệp vụ. */
  code: string;
  fieldPath: string;
  message: string;
  metadata?: Record<string, unknown>;
  /** Bước của wizard chứa field này; null khi field không thuộc bước nào. */
  wizardStep?: number | null;
}

export interface CampaignValidationResult {
  errors: CampaignIssue[];
  warnings: CampaignIssue[];
}

export interface CampaignValidationInput {
  campaign: Campaign;
  deliverables: CampaignDeliverable[];
  assets: CampaignAsset[];
  category: CampaignCategory | null;
  /** Nhóm cấu hình `campaign` đã nạp sẵn, để resolver không tự đi truy vấn. */
  config: Record<string, unknown>;
}

/** Ai gây ra chuyển trạng thái. id null chỉ hợp lệ với SYSTEM. */
export interface CampaignActor {
  type: ECampaignActorType;
  id: string | null;
}

/* Cột được phép đổi kèm transition: submittedAt, approvedAt, cancelReasonCode...*/
export interface CampaignTransitionInput {
  campaignId: string;
  brandId?: string;
  /** Bỏ trống cho SYSTEM — scheduler không đọc trước nên không có version. */
  expectedVersion?: number;
  expectedStatus: ECampaignStatus;
  next: ECampaignStatus;
  actor: CampaignActor;
  patch?: import('../types/campaign.types').CampaignTransitionPatch;
  reasonCode?: string;
  note?: string;
  correlationId?: string;
}
