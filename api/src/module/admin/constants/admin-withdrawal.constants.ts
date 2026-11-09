import { WITHDRAWAL_USER_FIELDS } from '../../payment/constants/payment.constants';

/** Cột admin được đọc: phần user thấy + cột nội bộ, trừ idempotency_key/metadata. */
export const ADMIN_WITHDRAWAL_FIELDS = [
  ...WITHDRAWAL_USER_FIELDS,
  'accountId',
  'adminNote',
  'reviewedBy',
  'reviewedAt',
  'processingStartedAt',
  'processingRemindedAt',
] as const;
