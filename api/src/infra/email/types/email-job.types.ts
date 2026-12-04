import { EKycStatus } from '../../../common/enum/kyc.enum';

/** Chỉ mang id: OTP đọc từ otp:pending (có TTL), email/tên tra DB. */
export interface SendOtpJob {
  accountId: string;
}

/** Chỉ mang id: processor đọc lại lệnh và bỏ qua nếu trạng thái đã đổi. */
export interface WithdrawalEmailJob {
  withdrawalId: string;
}

/** Chỉ mang id: processor đọc lại quyết định từ hồ sơ duyệt. */
export interface CampaignDecisionEmailJob {
  submissionId: string;
}

// Không giữ PII; `status` là danh tính lần đổi sinh ra job, không phải trạng thái hiện tại. */
export interface SendKycStatusJob {
  submissionId: string;
  status: EKycStatus;
}
