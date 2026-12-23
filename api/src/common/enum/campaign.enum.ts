export enum ECampaignStatus {
  DRAFT = 1,
  PENDING_APPROVAL = 2,
  CHANGES_REQUESTED = 3,
  REJECTED = 4,
  APPROVED = 5,
  CANCELLED = 6,
  COMPLETED = 7,
  SUSPENDED = 8,
}

export enum ECampaignObjective {
  AWARENESS = 'awareness',
  ENGAGEMENT = 'engagement',
  TRAFFIC = 'traffic',
  SALES = 'sales',
}

export enum ECompensationType {
  CASH = 'cash',
  HYBRID = 'hybrid',
}

export enum EPricingModel {
  FIXED = 'fixed',
  NEGOTIABLE = 'negotiable',
}

export enum ECategoryPolicy {
  ALLOWED = 'allowed',
  RESTRICTED = 'restricted',
  PROHIBITED = 'prohibited',
}

export enum EReviewDecision {
  APPROVE = 'approve',
  REQUEST_CHANGES = 'request_changes',
  REJECT = 'reject',
}

/** Lý do admin từ chối campaign; mã nào cấm gửi lại xem NON_RESUBMITTABLE_REJECT_REASONS. */
export enum ECampaignRejectReason {
  POLICY_BLOCK = 'policy_block',
  PERMANENT = 'permanent',
  PROHIBITED_PRODUCT = 'prohibited_product',
  FRAUD_SUSPECTED = 'fraud_suspected',
  DUPLICATE_CAMPAIGN = 'duplicate_campaign',
  MISLEADING_CLAIMS = 'misleading_claims',
  INAPPROPRIATE_CONTENT = 'inappropriate_content',
  INCOMPLETE_INFORMATION = 'incomplete_information',
  INVALID_ASSETS = 'invalid_assets',
  UNCLEAR_USAGE_RIGHTS = 'unclear_usage_rights',
  UNFAIR_TERMS = 'unfair_terms',
  OTHER = 'other',
}

export enum ECampaignCancelReason {
  BUDGET_CHANGED = 'budget_changed',
  PLAN_CHANGED = 'plan_changed',
  PRODUCT_UNAVAILABLE = 'product_unavailable',
  CREATED_BY_MISTAKE = 'created_by_mistake',
  DUPLICATE_CAMPAIGN = 'duplicate_campaign',
  LOW_CREATOR_INTEREST = 'low_creator_interest',
  OTHER = 'other',
}

export enum ECampaignSuspendReason {
  POLICY_VIOLATION = 'policy_violation',
  FRAUD_SUSPECTED = 'fraud_suspected',
}

export enum EReviewSubmissionStatus {
  OPEN = 'open',
  DECIDED = 'decided',
  INVALIDATED = 'invalidated',
}

export enum ECampaignContentType {
  VIDEO = 'video',
  IMAGE_POST = 'image_post',
  LIVESTREAM = 'livestream',
  STORY = 'story',
  REVIEW_ARTICLE = 'review_article',
}

export enum ECampaignAssetKind {
  PRODUCT_IMAGE = 'product_image',
  REFERENCE_FILE = 'reference_file',
}

export enum EUsageRightsKind {
  /** Có hạn: usage_rights_until bắt buộc. */
  FIXED = 'fixed',
  PERPETUAL = 'perpetual',
}

export enum ECampaignAction {
  EDIT = 1,
  SUBMIT = 2,
  WITHDRAW = 3,
  CANCEL = 4,
  COMPLETE = 5,
  CLOSE_RECRUITMENT = 6,
  REVISE = 7,
}

export enum ECampaignPhase {
  RECRUITING = 1,
  RUNNING = 2,
  COMPLETED = 3,
  CANCELLED = 4,
}

export enum ECampaignActorType {
  BRAND = 'brand',
  ADMIN = 'admin',
  SYSTEM = 'system',
}
