import {
  EBankAccountSortField,
  ESortField,
  EWithdrawalSortField,
} from '../../../common/enum/sort-fields.enum';
import { ERole } from '../../../common/enum/roles.enum';

export const BANK_ACCOUNT_SORT_FIELDS = [
  ESortField.CREATED_AT,
  ESortField.UPDATED_AT,
  EBankAccountSortField.BANK_CODE,
  EBankAccountSortField.BANK_NAME,
  EBankAccountSortField.IS_DEFAULT,
] as const;

export const WITHDRAWAL_SORT_FIELDS = [
  ESortField.CREATED_AT,
  ESortField.UPDATED_AT,
  EWithdrawalSortField.AMOUNT,
] as const;

// Payment chỉ phục vụ creator và brand
export const PAYMENT_ROLES: readonly ERole[] = [ERole.CREATOR, ERole.BRAND];

export const WITHDRAWAL_FEE_PERCENT_KEY = 'withdrawal.fee_percent';
export const WITHDRAWAL_MIN_AMOUNT_KEY = 'withdrawal.min_amount';
export const WITHDRAWAL_MAX_AMOUNT_KEY = 'withdrawal.max_amount';
export const WITHDRAWAL_PROCESSING_TTL_KEY =
  'withdrawal.processing_ttl_minutes';

export const WITHDRAWAL_IDEMPOTENCY_HEADER = 'Idempotency-Key';
/** Khớp varchar(128) của withdrawals.idempotency_key. */
export const MAX_WITHDRAWAL_IDEMPOTENCY_KEY_LENGTH = 128;

// Số nguyên VND; nhận đuôi ".00" cho client cũ.
export const WITHDRAWAL_AMOUNT_PATTERN = /^\d{1,13}(\.0{1,2})?$/;

// Const dữ liệu nội bộ của admin và hệ thống.
export const WITHDRAWAL_USER_FIELDS = [
  'id',
  'bankAccountId',
  'bankCode',
  'bankNumber',
  'bankName',
  'accountHolderName',
  'amount',
  'fee',
  'netAmount',
  'currency',
  'status',
  'rejectReason',
  'transactionCode',
  'bankTransactionId',
  'processedAt',
  'createdAt',
  'updatedAt',
] as const;

export const WITHDRAWAL_CODE_PREFIX = 'WD-';
export const WITHDRAWAL_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const WITHDRAWAL_CODE_LENGTH = 10;
// Mã rút tiền tối đa 5 lần
export const WITHDRAWAL_CODE_ATTEMPTS = 5;

// Chuyển khoản ngân hàng chỉ nhận số nguyên VND.
export const DEPOSIT_AMOUNT_PATTERN = /^\d{1,13}$/;

// Không dấu gạch, không ký tự dễ nhầm (0/O, 1/I): ngân hàng hay bỏ ký tự đặc
// biệt trong nội dung chuyển khoản, người dùng gõ tay cũng ít sai.
export const DEPOSIT_CODE_PREFIX = 'NAP';
export const DEPOSIT_CODE_LENGTH = 10;
export const DEPOSIT_CODE_PATTERN = /NAP[23456789A-HJ-NP-Z]{10}/;

export const SEPAY_QR_BASE_URL = 'https://vietqr.app/img';
export const SEPAY_AUTH_SCHEME = 'Apikey';
export const SEPAY_TRANSFER_IN = 'in';

// Số escrow hết hạn đóng mỗi lượt job; còn dư thì lượt 15 phút sau làm tiếp.
export const EXPIRED_ESCROW_BATCH = 200;

export const OVERDUE_WITHDRAWAL_BATCH = 200;
