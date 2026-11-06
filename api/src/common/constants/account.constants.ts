import { EAccountStatus } from '../enum/account-statuses.enum';

/** Không đăng nhập, không gọi API, không nhận việc được. Mọi chỗ chặn account đọc từ đây. */
export const BLOCKED_ACCOUNT_STATUSES: readonly EAccountStatus[] = [
  EAccountStatus.SUSPENDED,
  EAccountStatus.BANNED,
  EAccountStatus.DELETED,
];

/** Admin đặt tay được; DELETED chỉ đến từ luồng xoá vì phải ẩn dữ liệu cá nhân cùng lúc. */
export const ASSIGNABLE_ACCOUNT_STATUSES: readonly EAccountStatus[] = [
  EAccountStatus.PENDING,
  EAccountStatus.ACTIVE,
  EAccountStatus.SUSPENDED,
  EAccountStatus.BANNED,
];
