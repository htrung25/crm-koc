export enum EAccountStatus {
  PENDING = 1,
  ACTIVE = 2,
  SUSPENDED = 3,
  BANNED = 4,
  // Xoá mềm: dữ liệu cá nhân đã ẩn, ví và lịch sử tài chính giữ lại.
  DELETED = 5,
}
