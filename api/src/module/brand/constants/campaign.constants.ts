import {
  ECampaignAction,
  ECampaignActorType,
  ECampaignContentType,
  ECampaignRejectReason,
  ECampaignStatus,
  ECampaignSuspendReason,
  EReviewDecision,
} from '../../../common/enum/campaign.enum';
import { ECollaborationStatus } from '../../../common/enum/collaboration-status.enum';
import { ESocialPlatform } from '../../../common/enum/social-platform.enum';
import {
  ECampaignSortField,
  ESortField,
} from '../../../common/enum/sort-fields.enum';

// Cột cho màn danh sách: bỏ các cột jsonb nặng (selling_points, product_benefit…).
export const CAMPAIGN_LIST_FIELDS = [
  'id',
  'code',
  'status',
  'title',
  'objective',
  'categoryId',
  'creatorCount',
  'applicationDeadline',
  'compensationType',
  'cashBudget',
  'createdAt',
  'updatedAt',
] as const;

// đoạn đầu của fieldPath → bước wizard (deliverables[2].x → deliverables).
export const CAMPAIGN_WIZARD_STEPS: Readonly<Record<string, number>> = {
  title: 1,
  objective: 1,
  categoryId: 1,
  productDescription: 1,
  productImages: 1,
  keyMessage: 2,
  sellingPoints: 2,
  prohibitedContent: 2,
  requiredHashtags: 2,
  requiredMentions: 2,
  requiredLinks: 2,
  referenceFiles: 2,
  deliverables: 3,
  creatorCount: 4,
  recruitingStartAt: 4,
  applicationDeadline: 4,
  creatorContentCategories: 4,
  creatorPlatforms: 4,
  creatorMinFollowers: 4,
  creatorMinEngagementRate: 4,
  creatorCities: 4,
  creatorAudienceNote: 4,
  compensationType: 5,
  pricingModel: 5,
  cashUnitPrice: 5,
  minCashUnitPrice: 5,
  maxCashUnitPrice: 5,
  cashBudget: 5,
  productBenefit: 5,
  usageRightsScope: 5,
  usageRightsKind: 5,
  usageRightsUntil: 5,
  cancellationPolicy: 5,
};

export const CAMPAIGN_SORT_FIELDS = [
  ESortField.CREATED_AT,
  ESortField.UPDATED_AT,
  ECampaignSortField.APPLICATION_DEADLINE,
  ECampaignSortField.CASH_BUDGET,
] as const;

// §1: non-core + operational, sửa tại chỗ khi APPROVED. Field không có ở đây (kể cả field thêm sau) là core.
export const CAMPAIGN_NON_CORE_FIELDS: readonly string[] = [
  'title',
  'creatorAudienceNote',
  'wizardStep',
];

export const CAMPAIGN_ASSET_EDIT_RULE =
  'APPROVED: every asset is core (422 7011), revise the campaign first. ' +
  'Other non-editable statuses return 422 7001';

export const EDITABLE_CAMPAIGN_STATUSES = [
  ECampaignStatus.DRAFT,
  ECampaignStatus.CHANGES_REQUESTED,
  ECampaignStatus.REJECTED,
];

/** Chưa kết thúc: còn chiếm chỗ trong hạn mức của brand. */
export const UNFINISHED_CAMPAIGN_STATUSES = [
  ECampaignStatus.DRAFT,
  ECampaignStatus.PENDING_APPROVAL,
  ECampaignStatus.CHANGES_REQUESTED,
  ECampaignStatus.REJECTED,
];

export const MAX_UNFINISHED_CAMPAIGNS_PER_BRAND = 50;

export const CAMPAIGN_CODE_PREFIX = 'CMP-';
export const CAMPAIGN_CODE_LENGTH = 8;

/**
 * Crockford base32: bỏ I, L, O, U để không đọc nhầm khi trao đổi qua điện
 * thoại hay chat. 32 ký tự chia hết 256 nên lấy `byte % 32` không lệch phân bố.
 */
export const CAMPAIGN_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 32^8 ≈ 1.1e12 nên đụng mã là hi hữu; vài lượt thử là quá đủ. */
export const CAMPAIGN_CODE_MAX_ATTEMPTS = 5;

/** Nhóm trong system_configurations; đọc cả nhóm một lần bằng getByGroup. */
export const CAMPAIGN_CONFIG_GROUP = 'campaign';

export const CAMPAIGN_CONFIG_KEY = {
  cashFloorPrefix: 'campaign.cash_floor',
  cashFloorDefault: 'campaign.cash_floor.default',
  maxProductImages: 'campaign.max_product_images',
  assetMaxBytes: 'campaign.asset_max_bytes',
} as const;

/*Bị từ chối vì lý do trong danh sách này thì KHÔNG gửi lại được */
export const NON_RESUBMITTABLE_REJECT_REASONS: string[] = [
  ECampaignRejectReason.POLICY_BLOCK,
  ECampaignRejectReason.PERMANENT,
  ECampaignRejectReason.PROHIBITED_PRODUCT,
  ECampaignRejectReason.FRAUD_SUSPECTED,
  ECampaignRejectReason.DUPLICATE_CAMPAIGN,
];

/** Nội dung email báo quyết định duyệt cho brand. */
export const CAMPAIGN_DECISION_EMAIL: Record<
  EReviewDecision,
  { outcome: string; nextStep: string }
> = {
  [EReviewDecision.APPROVE]: {
    outcome: 'was approved',
    nextStep: 'The budget is now held in escrow and creators can apply.',
  },
  [EReviewDecision.REQUEST_CHANGES]: {
    outcome: 'needs changes',
    nextStep: 'Update the items above and submit the campaign again.',
  },
  [EReviewDecision.REJECT]: {
    outcome: 'was rejected',
    nextStep: 'You can edit the campaign and submit it again.',
  },
};

/** Câu hiển thị cho brand (email); FE tự dịch theo mã. */
export const CAMPAIGN_REJECT_REASON_LABEL: Record<
  ECampaignRejectReason,
  string
> = {
  [ECampaignRejectReason.POLICY_BLOCK]: 'Violates platform policy',
  [ECampaignRejectReason.PERMANENT]: 'Permanently rejected by the review team',
  [ECampaignRejectReason.PROHIBITED_PRODUCT]:
    'The product or service is prohibited on the platform',
  [ECampaignRejectReason.FRAUD_SUSPECTED]: 'Suspected fraud or scam',
  [ECampaignRejectReason.DUPLICATE_CAMPAIGN]:
    'Duplicates another campaign of the brand',
  [ECampaignRejectReason.MISLEADING_CLAIMS]:
    'Contains misleading or unverifiable claims',
  [ECampaignRejectReason.INAPPROPRIATE_CONTENT]:
    'Contains inappropriate or offensive content',
  [ECampaignRejectReason.INCOMPLETE_INFORMATION]:
    'Information is too incomplete to review',
  [ECampaignRejectReason.INVALID_ASSETS]:
    'Images are invalid, low quality or infringe rights',
  [ECampaignRejectReason.UNCLEAR_USAGE_RIGHTS]:
    'Content usage rights are unclear',
  [ECampaignRejectReason.UNFAIR_TERMS]:
    'Compensation, deadlines or cancellation terms are unfair to creators',
  [ECampaignRejectReason.OTHER]: 'Other reason, see the reviewer notes',
};

/** reason_code của dòng lịch sử APPROVED → APPROVED khi brand đóng tuyển sớm. */
export const CAMPAIGN_REASON_RECRUITMENT_CLOSED = 'recruitment_closed';
export const CAMPAIGN_REASON_CORE_REVISION = 'core_field_revision';

export const CAMPAIGN_CANCEL_NOTE_MAX_LENGTH = 1000;
export const CAMPAIGN_SUSPEND_NOTE_MAX_LENGTH = 1000;

/** Tạm dừng quá chừng này ngày thì nhắc admin mỗi ngày; không tự mở lại hay huỷ. */
export const MAX_CAMPAIGN_SUSPENSION_DAYS = 7;

export const CAMPAIGN_SUSPEND_REASON_LABEL: Record<
  ECampaignSuspendReason,
  string
> = {
  [ECampaignSuspendReason.POLICY_VIOLATION]: 'Possible policy violation',
  [ECampaignSuspendReason.FRAUD_SUSPECTED]: 'Suspected fraud',
};

/** Cột không thuộc nội dung nghiệp vụ nên không vào snapshot. */
export const CAMPAIGN_SNAPSHOT_EXCLUDED_COLUMNS = [
  'id',
  'brandId',
  'brand',
  'category',
  'code',
  'status',
  'version',
  'wizardStep',
  'submittedAt',
  'approvedAt',
  'cancelledAt',
  'completedAt',
  'cancelReasonCode',
  'cancelNote',
  'suspendedAt',
  'suspendReasonCode',
  'suspendNote',
  'suspensionRemindedAt',
  'createdAt',
  'updatedAt',
];

/** T06 §2.2: brand phải chừa cho Creator ít nhất chừng này giờ để nộp hồ sơ. */
export const MIN_HOURS_BEFORE_APPLICATION_DEADLINE = 24;

/** Dùng khi thiếu khoá `campaign.max_product_images`; khớp trần 1–10 ở T06 §2.1. */
export const MAX_PRODUCT_IMAGES_FALLBACK = 10;

// Loại nội dung mỗi nền tảng thực sự đăng được.
export const PLATFORM_CONTENT_TYPES: Record<
  ESocialPlatform,
  ECampaignContentType[]
> = {
  [ESocialPlatform.TIKTOK]: [
    ECampaignContentType.VIDEO,
    ECampaignContentType.IMAGE_POST,
    ECampaignContentType.LIVESTREAM,
    ECampaignContentType.STORY,
    ECampaignContentType.REVIEW_ARTICLE,
  ],
  [ESocialPlatform.INSTAGRAM]: [
    ECampaignContentType.VIDEO,
    ECampaignContentType.IMAGE_POST,
    ECampaignContentType.LIVESTREAM,
    ECampaignContentType.STORY,
    ECampaignContentType.REVIEW_ARTICLE,
  ],
  [ESocialPlatform.YOUTUBE]: [
    ECampaignContentType.VIDEO,
    ECampaignContentType.IMAGE_POST,
    ECampaignContentType.LIVESTREAM,
    ECampaignContentType.REVIEW_ARTICLE,
  ],
  [ESocialPlatform.FACEBOOK]: [
    ECampaignContentType.VIDEO,
    ECampaignContentType.IMAGE_POST,
    ECampaignContentType.LIVESTREAM,
    ECampaignContentType.STORY,
    ECampaignContentType.REVIEW_ARTICLE,
  ],
};

export const CAMPAIGN_IDEMPOTENCY_HEADER = 'Idempotency-Key';

/** Enum là số nên thông điệp lỗi phải tự dịch, không thì FE nhận "2" trơ trọi. */
export const CAMPAIGN_STATUS_LABEL: Record<ECampaignStatus, string> = {
  [ECampaignStatus.DRAFT]: 'draft',
  [ECampaignStatus.PENDING_APPROVAL]: 'pending_approval',
  [ECampaignStatus.CHANGES_REQUESTED]: 'changes_requested',
  [ECampaignStatus.REJECTED]: 'rejected',
  [ECampaignStatus.APPROVED]: 'approved',
  [ECampaignStatus.CANCELLED]: 'cancelled',
  [ECampaignStatus.COMPLETED]: 'completed',
  [ECampaignStatus.SUSPENDED]: 'suspended',
};

export const ALL_CAMPAIGN_STATUSES = Object.values(ECampaignStatus).filter(
  (value): value is ECampaignStatus => typeof value === 'number',
);

/*Chuyển trạng thái hợp lệ và ai được phép.*/
export const CAMPAIGN_TRANSITIONS: Record<
  ECampaignStatus,
  Partial<Record<ECampaignStatus, ECampaignActorType[]>>
> = {
  [ECampaignStatus.DRAFT]: {
    [ECampaignStatus.PENDING_APPROVAL]: [ECampaignActorType.BRAND],
    [ECampaignStatus.CANCELLED]: [ECampaignActorType.BRAND],
  },
  [ECampaignStatus.PENDING_APPROVAL]: {
    // Brand rút về nháp khi admin chưa ra quyết định.
    [ECampaignStatus.DRAFT]: [ECampaignActorType.BRAND],
    [ECampaignStatus.CHANGES_REQUESTED]: [ECampaignActorType.ADMIN],
    [ECampaignStatus.REJECTED]: [ECampaignActorType.ADMIN],
    [ECampaignStatus.APPROVED]: [ECampaignActorType.ADMIN],
    [ECampaignStatus.CANCELLED]: [ECampaignActorType.BRAND],
  },
  [ECampaignStatus.CHANGES_REQUESTED]: {
    [ECampaignStatus.PENDING_APPROVAL]: [ECampaignActorType.BRAND],
    [ECampaignStatus.CANCELLED]: [ECampaignActorType.BRAND],
  },
  [ECampaignStatus.REJECTED]: {
    // Từ chối KHÔNG phải cửa đóng vĩnh viễn: brand sửa rồi gửi lại được.
    [ECampaignStatus.PENDING_APPROVAL]: [ECampaignActorType.BRAND],
    [ECampaignStatus.CANCELLED]: [ECampaignActorType.BRAND],
  },
  [ECampaignStatus.APPROVED]: {
    // Sửa trường cam kết cốt lõi làm mất hiệu lực phê duyệt, campaign về nháp.
    [ECampaignStatus.DRAFT]: [ECampaignActorType.BRAND],
    [ECampaignStatus.CANCELLED]: [ECampaignActorType.BRAND],
    // Brand kết thúc sớm, hoặc job khi đã đóng tuyển và hết hợp tác đang chạy.
    [ECampaignStatus.COMPLETED]: [
      ECampaignActorType.BRAND,
      ECampaignActorType.SYSTEM,
    ],
    [ECampaignStatus.SUSPENDED]: [ECampaignActorType.ADMIN],
  },
  [ECampaignStatus.CANCELLED]: {},
  [ECampaignStatus.COMPLETED]: {},
  [ECampaignStatus.SUSPENDED]: {
    [ECampaignStatus.APPROVED]: [ECampaignActorType.ADMIN],
  },
};

/** Tên hành động cho cạnh đã có endpoint; cạnh không có tên thì UI không thấy. */
export const CAMPAIGN_TRANSITION_ACTIONS: Partial<
  Record<ECampaignStatus, Partial<Record<ECampaignStatus, ECampaignAction>>>
> = {
  [ECampaignStatus.DRAFT]: {
    [ECampaignStatus.PENDING_APPROVAL]: ECampaignAction.SUBMIT,
    [ECampaignStatus.CANCELLED]: ECampaignAction.CANCEL,
  },
  [ECampaignStatus.PENDING_APPROVAL]: {
    [ECampaignStatus.DRAFT]: ECampaignAction.WITHDRAW,
    [ECampaignStatus.CANCELLED]: ECampaignAction.CANCEL,
  },
  [ECampaignStatus.CHANGES_REQUESTED]: {
    [ECampaignStatus.PENDING_APPROVAL]: ECampaignAction.SUBMIT,
    [ECampaignStatus.CANCELLED]: ECampaignAction.CANCEL,
  },
  [ECampaignStatus.REJECTED]: {
    [ECampaignStatus.PENDING_APPROVAL]: ECampaignAction.SUBMIT,
    [ECampaignStatus.CANCELLED]: ECampaignAction.CANCEL,
  },
  [ECampaignStatus.APPROVED]: {
    [ECampaignStatus.DRAFT]: ECampaignAction.REVISE,
    [ECampaignStatus.CANCELLED]: ECampaignAction.CANCEL,
    [ECampaignStatus.COMPLETED]: ECampaignAction.COMPLETE,
  },
};

/** Hợp tác còn tiền trong ký quỹ chờ xử lý: chặn campaign COMPLETED. */
export const RUNNING_COLLABORATION_STATUSES = [
  ECollaborationStatus.ACTIVE,
  ECollaborationStatus.SUBMITTED,
  ECollaborationStatus.DISPUTED,
];
