/* Dải số, chừa chỗ mở rộng theo miền:
 *   0            thành công
 *   -1           lỗi không phân loại được
 *   1000-1999    auth (token, OTP, phiên)
 *   2000-2999    admin / ip whitelist
 *   3000-3999    collaboration
 *   4000-4999    creator / social
 *   5000-5999    hệ thống / vận hành
 *   6000-6999    kyc
 *   7000-7999    campaign
 */
export enum EBusinessCode {
  SUCCESS = 0,
  UNKNOWN_ERROR = -1,

  DEVICE_MISMATCH = 1000,
  /** Còn tiền trong ví, lệnh rút đang chờ, campaign đang chạy hoặc hợp tác dở: chưa xoá được. */
  ACCOUNT_DELETION_BLOCKED = 1001,

  INVALID_IP_FORMAT = 2000,
  INVALID_CIDR_FORMAT = 2001,
  IP_WHITELIST_WOULD_LOCK_YOU_OUT = 2002,
  /** Admin tự ban/suspend/xoá chính mình. */
  ADMIN_CANNOT_REMOVE_SELF = 2003,
  /** Thao tác làm hệ thống không còn super admin nào hoạt động. */
  LAST_SUPER_ADMIN = 2004,

  SYSTEM_UNDER_MAINTENANCE = 5000,

  KYC_ALREADY_SUBMITTED = 6000,
  /** Hết 3 lượt nộp, phải qua support. */
  KYC_ATTEMPTS_EXHAUSTED = 6001,
  /** Chức năng yêu cầu KYC đã duyệt. FE dùng mã này để mời đi làm KYC. */
  KYC_NOT_VERIFIED = 6002,
  KYC_MISSING_DOCUMENTS = 6003,
  KYC_UNSUPPORTED_FILE = 6004,
  /** Số CCCD đã gắn với một account khác đang VERIFIED. */
  KYC_ID_NUMBER_IN_USE = 6005,
  /** Mã số thuế đã có ở account khác; admin phải xác nhận cho dùng chung. */
  KYC_TAX_CODE_IN_USE = 6006,
  /** Duyệt VERIFIED thiếu dữ liệu đọc từ giấy tờ của tầng tương ứng. */
  KYC_REVIEW_DATA_REQUIRED = 6007,

  /* CAMPAIGN*/
  CAMPAIGN_VERSION_CONFLICT = 7000,
  CAMPAIGN_INVALID_TRANSITION = 7001,
  CAMPAIGN_BRAND_NOT_VERIFIED = 7002,
  CAMPAIGN_CATEGORY_PROHIBITED = 7003,
  CAMPAIGN_CASH_BELOW_FLOOR = 7004,
  /** cash_budget khác creator_count × cash_unit_price khi pricing FIXED. */
  CAMPAIGN_BUDGET_MISMATCH = 7005,
  CAMPAIGN_PRICE_RANGE_INVALID = 7006,
  CAMPAIGN_CHECKLIST_INCOMPLETE = 7007,
  CAMPAIGN_REVIEW_FEEDBACK_EMPTY = 7008,
  /** creator_platforms không bao hết platform của deliverable. */
  CAMPAIGN_PLATFORM_MISMATCH = 7009,
  /** Brand đã chạm trần số campaign chưa kết thúc. */
  CAMPAIGN_LIMIT_REACHED = 7010,
  /** Sửa field core của campaign APPROVED mà không gửi ?revise=true. */
  CAMPAIGN_CORE_FIELD_LOCKED = 7011,
  /** Còn hợp tác ACTIVE/SUBMITTED/DISPUTED: chưa kết thúc campaign được. */
  CAMPAIGN_HAS_ACTIVE_COLLABORATIONS = 7012,
  /** Ví brand không đủ cash_budget lúc gửi duyệt/duyệt, hoặc phần bù thương lượng. */
  CAMPAIGN_INSUFFICIENT_BALANCE = 7013,
  /** Pricing NEGOTIABLE không còn được hỗ trợ; chỉ nhận giá cố định. */
  CAMPAIGN_PRICING_UNSUPPORTED = 7014,
  /** Đã qua application_deadline: campaign không nhận thêm hợp tác. */
  CAMPAIGN_DEADLINE_PASSED = 7015,
  /** Đủ suất: chạm creatorCount, hoặc ký quỹ trống không còn đủ một suất giá gốc. */
  CAMPAIGN_FULL = 7016,
  /** Chưa tới recruiting_start_at: chưa nhận hồ sơ ứng tuyển. */
  CAMPAIGN_RECRUITING_NOT_STARTED = 7017,
  /** Creator không đạt tiêu chí của campaign (nền tảng, follower, engagement). */
  CREATOR_CRITERIA_NOT_MET = 7018,
  /** Bị từ chối với lý do cấm gửi lại (NON_RESUBMITTABLE_REJECT_REASONS). */
  CAMPAIGN_RESUBMIT_FORBIDDEN = 7019,
  /** Đã dùng hết MAX_CHANGE_REQUEST_ROUNDS lượt request_changes: chỉ còn approve/reject. */
  CAMPAIGN_REVIEW_ROUNDS_EXCEEDED = 7020,
  /** reject thiếu reasonCode. */
  CAMPAIGN_REJECT_REASON_REQUIRED = 7021,
  /** Mời creator đang có hồ sơ ứng tuyển chờ: duyệt hồ sơ (applicationId) thay vì mời. */
  CREATOR_HAS_PENDING_APPLICATION = 7022,
  /** Bị brand từ chối chưa đủ REAPPLY_COOLDOWN_HOURS: chưa được nộp lại hồ sơ. */
  CAMPAIGN_REAPPLY_COOLDOWN = 7023,
  /** ?revise=true khi campaign đã có collab (khác CANCELLED) hoặc hồ sơ chờ. */
  CAMPAIGN_HAS_CREATORS = 7024,
  /** Admin đang tạm dừng campaign: hợp tác đứng yên tới khi mở lại. */
  CAMPAIGN_SUSPENDED = 7025,
  /** Đơn giá campaign đã đổi (revise rồi duyệt lại) so với giá creator đang thấy. */
  CAMPAIGN_PRICE_CHANGED = 7026,

  /** Số tiền rút lớn hơn available_balance, hoặc account chưa có ví. */
  WITHDRAWAL_INSUFFICIENT_BALANCE = 8000,
  /** Chưa KYC tầng cá nhân VERIFIED (hoặc đã hết hạn). */
  WITHDRAWAL_KYC_REQUIRED = 8001,
  /** amount nhỏ hơn withdrawal.min_amount. */
  WITHDRAWAL_AMOUNT_TOO_SMALL = 8002,
  /** amount lớn hơn withdrawal.max_amount. */
  WITHDRAWAL_AMOUNT_TOO_LARGE = 8003,
  /** Account đã có lệnh PENDING/PROCESSING: mỗi account tối đa 1 lệnh mở. */
  WITHDRAWAL_ALREADY_OPEN = 8004,
  /** Tên chủ tài khoản ngân hàng không khớp họ tên KYC cá nhân hay tên pháp nhân. */
  WITHDRAWAL_HOLDER_NAME_MISMATCH = 8005,
  /** Kênh nạp tiền chưa được cấu hình trên server. */
  DEPOSIT_METHOD_UNAVAILABLE = 8100,
  /** Ký quỹ campaign không đủ chi (nhiều hợp tác hơn số suất đã trả). */
  ESCROW_INSUFFICIENT = 8200,

  /** Còn đề xuất giá chưa chốt: phải chấp nhận/huỷ trước khi bắt đầu. */
  COLLABORATION_PRICE_PROPOSAL_OPEN = 9000,
  /** Giá đề xuất đã đổi so với giá người chấp nhận đang thấy. */
  COLLABORATION_PRICE_CHANGED = 9001,
}
