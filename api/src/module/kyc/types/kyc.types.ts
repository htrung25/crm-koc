import { ERole } from './../../../common/enum/roles.enum';
import { KYC_LIST_FIELDS, KYC_SYSTEM_ACTOR } from '../constants/kyc.constants';
import { KycSubmission } from '../entities/kyc-submission.entity';
import { EKycStatus } from './../../../common/enum/kyc.enum';

export type {
  DocumentStreamPayload,
  KycReviewCommand,
} from '../interfaces/kyc.interfaces';

/** Vai trò của người thao tác (actor), không còn là khoá của hồ sơ KYC. */
export type KycRole = ERole.BRAND | ERole.CREATOR;
/** Tên đã xác minh còn hiệu lực, dùng đối chiếu chủ tài khoản ngân hàng. */
export type KycVerifiedNames = {
  identity: string | null;
  business: string | null;
};
export type KycListItem = Pick<KycSubmission, (typeof KYC_LIST_FIELDS)[number]>;
export type KycOpeningPlan =
  | { kind: 'reuse'; submission: KycSubmission }
  | {
      kind: 'create';
      attemptNo: number;
      carryOverFromSubmissionId: string | null;
    };
export type KycTransitionActor = ERole | typeof KYC_SYSTEM_ACTOR;
export type KycTransitionMap = Record<
  EKycStatus,
  Partial<Record<EKycStatus, readonly KycTransitionActor[]>>
>;
