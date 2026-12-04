import { ELoginAction } from '../../../common/enum/audit-log.enum';
import {
  ECampaignStatus,
  EReviewDecision,
} from '../../../common/enum/campaign.enum';

/** Cột ghi tự động hoặc khoá ghép, đổi mỗi lần lưu: đưa vào diff chỉ là nhiễu. */
export const CAMPAIGN_REVIEW_DIFF_IGNORED_KEYS = [
  'deliverableId',
  'createdAt',
  'updatedAt',
];

export const CAMPAIGN_DECISION_STATUS: Record<
  EReviewDecision,
  ECampaignStatus
> = {
  [EReviewDecision.APPROVE]: ECampaignStatus.APPROVED,
  [EReviewDecision.REQUEST_CHANGES]: ECampaignStatus.CHANGES_REQUESTED,
  [EReviewDecision.REJECT]: ECampaignStatus.REJECTED,
};

export const CAMPAIGN_DECISION_AUDIT_ACTION: Record<
  EReviewDecision,
  ELoginAction
> = {
  [EReviewDecision.APPROVE]: ELoginAction.APPROVE,
  [EReviewDecision.REQUEST_CHANGES]: ELoginAction.REQUEST_CHANGES,
  [EReviewDecision.REJECT]: ELoginAction.REJECT,
};

/** Field tuỳ chọn của body /decision và quyết định nào được gửi field đó. */
export const CAMPAIGN_DECISION_OPTIONAL_FIELDS = [
  'checklistResult',
  'reasonCode',
  'feedbackItems',
] as const;
export const CAMPAIGN_DECISION_FIELDS: Record<
  EReviewDecision,
  readonly (typeof CAMPAIGN_DECISION_OPTIONAL_FIELDS)[number][]
> = {
  [EReviewDecision.APPROVE]: ['checklistResult'],
  [EReviewDecision.REQUEST_CHANGES]: ['feedbackItems'],
  [EReviewDecision.REJECT]: ['reasonCode', 'feedbackItems'],
};

/** Số lượt request_changes tối đa mỗi campaign; hết lượt chỉ còn approve/reject. */
export const MAX_CHANGE_REQUEST_ROUNDS = 3;

/** Cùng dạng path của diff: `title`, `deliverables[0]`, `assets[1].kind`. */
export const CAMPAIGN_FEEDBACK_PATH_PATTERN =
  /^(?:[a-zA-Z]+|(?:deliverables|assets)\[\d+\](?:\.[a-zA-Z]+)?)$/;
/** Nhóm: 1 = deliverables|assets, 2 = index, 3 = field (có thể thiếu). */
export const CAMPAIGN_FEEDBACK_ROW_PATH_PATTERN =
  /^(deliverables|assets)\[(\d+)\](?:\.([a-zA-Z]+))?$/;
export const CAMPAIGN_FEEDBACK_MAX_ITEMS = 50;
export const CAMPAIGN_FEEDBACK_MESSAGE_MAX_LENGTH = 1000;
