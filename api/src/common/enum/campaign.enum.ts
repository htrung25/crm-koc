export enum ECampaignStatus {
  DRAFT = 1,
  PENDING_APPROVAL = 2,
  CHANGES_REQUESTED = 3,
  REJECTED = 4,
  APPROVED = 5,
  CANCELLED = 6,
  COMPLETED = 7,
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
