import { ECampaignStatus } from '../../../common/enum/campaign.enum';
import { ECollaborationStatus } from '../../../common/enum/collaboration-status.enum';
import { EWithdrawalStatus } from '../../../common/enum/payment.enum';

/** .invalid không bao giờ nhận thư (RFC 2606); kèm id để giữ UNIQUE của accounts.email. */
export const DELETED_EMAIL_DOMAIN = 'deleted.invalid';
export const DELETED_ACCOUNT_NAME = 'Deleted account';

export const DELETION_BLOCKING_WITHDRAWAL_STATUSES = [
  EWithdrawalStatus.PENDING,
  EWithdrawalStatus.PROCESSING,
];

/** Đang chờ duyệt hoặc đang chạy: còn ký quỹ và creator phụ thuộc vào brand. */
export const DELETION_BLOCKING_CAMPAIGN_STATUSES = [
  ECampaignStatus.PENDING_APPROVAL,
  ECampaignStatus.APPROVED,
  ECampaignStatus.SUSPENDED,
];

export const DELETION_BLOCKING_COLLABORATION_STATUSES = [
  ECollaborationStatus.PENDING,
  ECollaborationStatus.ACTIVE,
  ECollaborationStatus.SUBMITTED,
  ECollaborationStatus.DISPUTED,
];
