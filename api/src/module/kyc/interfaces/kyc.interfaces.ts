import { EKycStatus } from '../../../common/enum/kyc.enum';
import { EKycRejectReason } from '../../../common/enum/kyc.enum';
import { KycDocument } from '../entities/kyc-document.entity';

/** Lệnh admin duyệt một hồ sơ KYC. */
export interface KycReviewCommand {
  status: EKycStatus;
  rejectReason?: EKycRejectReason;
  reviewNote?: string;
  fullName?: string;
  idNumber?: string;
  dateOfBirth?: string;
  idExpiresAt?: string;
  legalName?: string;
  taxCode?: string;
  allowSharedTaxCode?: boolean;
}

export interface DocumentStreamPayload {
  document: KycDocument;
  streamResult: import('../../../infra/storage/storage.service').StorageStreamResult;
}
