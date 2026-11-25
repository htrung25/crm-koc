import { EKycStatus } from 'src/common/enum/kyc.enum';
import { EKycRejectReason } from 'src/common/enum/kyc.enum';
import { KycDocument } from '../entities/kyc-document.entity';

/** Lệnh admin duyệt một hồ sơ KYC. */
export interface KycReviewCommand {
  status: EKycStatus;
  rejectReason?: EKycRejectReason;
  reviewNote?: string;
  // Mức 1: bắt buộc khi VERIFIED, theo tầng của hồ sơ.
  fullName?: string;
  idNumber?: string;
  dateOfBirth?: string;
  idExpiresAt?: string;
  legalName?: string;
  taxCode?: string;
  /** Admin xác nhận cho mã số thuế dùng chung với account khác. */
  allowSharedTaxCode?: boolean;
}

export interface DocumentStreamPayload {
  document: KycDocument;
  streamResult: import('../../../infra/storage/storage.service').StorageStreamResult;
}
