import {
  EKycDocumentType,
  EKycStatus,
  EKycTier,
} from '../../../common/enum/kyc.enum';
import { ERole } from '../../../common/enum/roles.enum';
import { KycTransitionMap } from '../types/kyc.types';

/** Enum là số nên thông điệp lỗi phải tự dịch, không thì FE nhận "3" trơ trọi. */
export const KYC_STATUS_LABEL: Record<EKycStatus, string> = {
  [EKycStatus.DRAFT]: 'draft',
  [EKycStatus.PENDING]: 'pending',
  [EKycStatus.MORE_INFO]: 'more_info',
  [EKycStatus.VERIFIED]: 'verified',
  [EKycStatus.REJECTED]: 'rejected',
  [EKycStatus.LOCKED]: 'locked',
  [EKycStatus.EXPIRED]: 'expired',
};

/** Trạng thái nằm TRONG partial unique index: mỗi (account, tier) chỉ một. */
export const OPEN_KYC_STATUSES = [
  EKycStatus.DRAFT,
  EKycStatus.PENDING,
  EKycStatus.MORE_INFO,
];

/**
 * Xoá account: hồ sơ ở các trạng thái này chuyển EXPIRED để nhả unique CCCD (người đó
 * KYC lại được ở account mới). Dữ liệu và ảnh giữ nguyên cho nghĩa vụ đối soát.
 */
export const KYC_STATUSES_EXPIRED_ON_ACCOUNT_DELETION = [
  ...OPEN_KYC_STATUSES,
  EKycStatus.VERIFIED,
];

/** Số lượt nộp tối đa. MORE_INFO không tính vào đây. */
export const MAX_KYC_ATTEMPTS = 3;

/** Giấy tờ bắt buộc theo tầng — thiếu thì không cho chuyển sang PENDING. */
export const REQUIRED_DOCUMENTS: Record<EKycTier, EKycDocumentType[]> = {
  [EKycTier.IDENTITY]: [
    EKycDocumentType.ID_CARD_FRONT,
    EKycDocumentType.ID_CARD_BACK,
    EKycDocumentType.PORTRAIT_WITH_ID,
  ],
  [EKycTier.BUSINESS]: [
    EKycDocumentType.BUSINESS_LICENSE,
    EKycDocumentType.TAX_CERTIFICATE,
  ],
};

/** Mỗi loại giấy tờ thuộc đúng một tầng: upload suy tầng từ docType. */
export const DOCUMENT_TIER: Record<EKycDocumentType, EKycTier> = {
  [EKycDocumentType.ID_CARD_FRONT]: EKycTier.IDENTITY,
  [EKycDocumentType.ID_CARD_BACK]: EKycTier.IDENTITY,
  [EKycDocumentType.PORTRAIT_WITH_ID]: EKycTier.IDENTITY,
  [EKycDocumentType.BUSINESS_LICENSE]: EKycTier.BUSINESS,
  [EKycDocumentType.TAX_CERTIFICATE]: EKycTier.BUSINESS,
};

export const KYC_TIER_LABEL: Record<EKycTier, string> = {
  [EKycTier.IDENTITY]: 'identity',
  [EKycTier.BUSINESS]: 'business',
};

/** Giới hạn tần suất theo account (mặc định app: 100/phút). Upload nặng nhất: file tới 10 MB. */
export const KYC_THROTTLE_TTL_MS = 60_000;
export const KYC_OPEN_THROTTLE_LIMIT = 10;
export const KYC_UPLOAD_THROTTLE_LIMIT = 20;
export const KYC_SUBMIT_THROTTLE_LIMIT = 10;

/** Gửi / duyệt campaign cần đủ hai tầng. */
export const BRAND_KYC_TIERS = [EKycTier.IDENTITY, EKycTier.BUSINESS] as const;

export const KYC_TIER_MESSAGE = 'tier must be 1 (identity) or 2 (business)';

/** CCCD 12 chữ số; mã số thuế 10 số hoặc 10-3 (chi nhánh). */
export const ID_NUMBER_PATTERN = /^\d{12}$/;
export const TAX_CODE_PATTERN = /^\d{10}(-\d{3})?$/;
/** Chỉ ngày, không giờ: IsDateString nhận cả datetime làm hỏng phép cắt hạn KYC theo hạn CCCD. */
export const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const KYC_LIST_FIELDS = [
  'id',
  'accountId',
  'tier',
  'status',
  'attemptNo',
  'priority',
  'submittedAt',
  'reviewedAt',
  'reviewedBy',
  'rejectReason',
  'reviewNote',
  'fullName',
  'legalName',
  'createdAt',
  'updatedAt',
] as const;

export const KYC_SYSTEM_ACTOR = 'system' as const;

export const ALL_KYC_STATUSES = Object.values(EKycStatus).filter(
  (value): value is EKycStatus => typeof value === 'number',
);

export const KYC_TRANSITIONS: KycTransitionMap = {
  [EKycStatus.DRAFT]: {
    [EKycStatus.PENDING]: [ERole.BRAND, ERole.CREATOR],
  },
  [EKycStatus.PENDING]: {
    [EKycStatus.VERIFIED]: [ERole.ADMIN],
    [EKycStatus.MORE_INFO]: [ERole.ADMIN],
    [EKycStatus.REJECTED]: [ERole.ADMIN],
  },
  [EKycStatus.MORE_INFO]: {
    [EKycStatus.PENDING]: [ERole.BRAND, ERole.CREATOR],
  },
  [EKycStatus.VERIFIED]: {
    [EKycStatus.EXPIRED]: [ERole.ADMIN, KYC_SYSTEM_ACTOR],
  },
  [EKycStatus.REJECTED]: {},
  [EKycStatus.LOCKED]: {},
  [EKycStatus.EXPIRED]: {},
};
