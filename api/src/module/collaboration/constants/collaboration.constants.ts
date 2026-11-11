import { ECollaborationStatus } from '../../../common/enum/collaboration-status.enum';
import { ERole } from '../../../common/enum/roles.enum';
import {
  ECollaborationSortField,
  ESortField,
} from '../../../common/enum/sort-fields.enum';
import { CollaborationTimestamp } from '../types/collaboration.types';

/** Enum số nên Object.values trả cả tên lẫn số; lọc lấy phần số có kiểu. */
export const ALL_STATUSES = Object.values(ECollaborationStatus).filter(
  (value): value is ECollaborationStatus => typeof value === 'number',
);

/**
 * Hợp tác đang dở: chặn tạo trùng. Xong hoặc huỷ rồi thì hợp tác lại được.
 * Đổi tập này phải thêm migration cập nhật hai UQ_collaborations_open_* index.
 */
export const OPEN_STATUSES = [
  ECollaborationStatus.PENDING,
  ECollaborationStatus.ACTIVE,
  ECollaborationStatus.SUBMITTED,
];

/** Enum là số nên thông điệp lỗi phải tự dịch, không thì FE nhận "3" trơ trọi. */
export const STATUS_LABEL: Record<ECollaborationStatus, string> = {
  [ECollaborationStatus.PENDING]: 'pending',
  [ECollaborationStatus.ACTIVE]: 'active',
  [ECollaborationStatus.SUBMITTED]: 'submitted',
  [ECollaborationStatus.COMPLETED]: 'completed',
  [ECollaborationStatus.CANCELLED]: 'cancelled',
  [ECollaborationStatus.DISPUTED]: 'disputed',
};

// Chuyển trạng thái hợp lệ.
export const BOTH_PARTIES = [ERole.BRAND, ERole.CREATOR];

export const TRANSITION_ACTORS: Record<
  ECollaborationStatus,
  Partial<Record<ECollaborationStatus, ERole[]>>
> = {
  [ECollaborationStatus.PENDING]: {
    // Chỉ creator nhận việc. Brand tự nhận thay là mất lớp bảo vệ duy nhất
    // khiến completed có giá trị.
    [ECollaborationStatus.ACTIVE]: [ERole.CREATOR],
    [ECollaborationStatus.CANCELLED]: BOTH_PARTIES,
  },
  [ECollaborationStatus.ACTIVE]: {
    [ECollaborationStatus.SUBMITTED]: [ERole.CREATOR],
    [ECollaborationStatus.CANCELLED]: BOTH_PARTIES,
    [ECollaborationStatus.DISPUTED]: BOTH_PARTIES,
  },
  [ECollaborationStatus.SUBMITTED]: {
    [ECollaborationStatus.COMPLETED]: [ERole.BRAND],
    // Brand từ chối bài, trả về cho creator làm lại.
    [ECollaborationStatus.ACTIVE]: [ERole.BRAND],
    // Brand đã nhận bài thì không được huỷ để lấy lại suất; chỉ sửa hoặc tranh chấp.
    [ECollaborationStatus.CANCELLED]: [ERole.CREATOR],
    [ECollaborationStatus.DISPUTED]: BOTH_PARTIES,
  },
  // Brand đã duyệt bài là xong, không mở tranh chấp được nữa.
  [ECollaborationStatus.COMPLETED]: {},
  [ECollaborationStatus.CANCELLED]: {},
  // Admin chỉ can thiệp ở đây: creator thắng, brand thắng, hoặc trả bài làm lại.
  [ECollaborationStatus.DISPUTED]: {
    [ECollaborationStatus.COMPLETED]: [ERole.ADMIN],
    [ECollaborationStatus.CANCELLED]: [ERole.ADMIN],
    [ECollaborationStatus.ACTIVE]: [ERole.ADMIN],
  },
};

export const DISPUTE_RESOLUTIONS = Object.keys(
  TRANSITION_ACTORS[ECollaborationStatus.DISPUTED],
).map(Number) as ECollaborationStatus[];

/** Mốc thời gian gắn với từng trạng thái.
 * PENDING không có mốc riêng (đã có created_at); DISPUTED ghi đè mỗi lần mở
 * nên tự xử lý trong updateStatus. */
export const STATUS_TIMESTAMP: Partial<
  Record<ECollaborationStatus, CollaborationTimestamp>
> = {
  [ECollaborationStatus.ACTIVE]: 'startedAt',
  [ECollaborationStatus.SUBMITTED]: 'submittedAt',
  [ECollaborationStatus.COMPLETED]: 'completedAt',
  [ECollaborationStatus.CANCELLED]: 'cancelledAt',
};

export const COLLABORATION_LIST_FIELDS = [
  'id',
  'brandId',
  'creatorId',
  'campaignId',
  'status',
  'agreedPrice',
  'proposedPrice',
  'proposedBy',
  'startedAt',
  'submittedAt',
  'completedAt',
  'cancelledAt',
  'disputeReason',
  'disputedBy',
  'disputedAt',
  'resolutionNote',
  'resolvedAt',
  'createdAt',
  'updatedAt',
] as const;

export const COLLABORATION_SORT_FIELDS = [
  ESortField.CREATED_AT,
  ESortField.UPDATED_AT,
  ECollaborationSortField.STATUS,
  ECollaborationSortField.AGREED_PRICE,
  ECollaborationSortField.COMPLETED_AT,
] as const;

// query string luôn là chuỗi: '500000' phải thành số thì @IsNumber mới pass
export const toNumberQuery = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' && value.trim() !== '' ? Number(value) : value;

export const COLLABORATION_STATUS_MESSAGE =
  'status must be 1 (pending), 2 (active), 3 (submitted), 4 (completed), 5 (cancelled) or 6 (disputed)';
