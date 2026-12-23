export const QUEUE_EMAIL = 'email';
export const QUEUE_STORAGE = 'storage';
export const QUEUE_KYC = 'kyc';
export const QUEUE_CAMPAIGN = 'campaign';
export const QUEUE_PAYMENT = 'payment';
export const QUEUE_ADMIN = 'admin';

export const JOB_SEND_OTP = 'send-otp';
export const JOB_SEND_KYC_STATUS = 'send-kyc-status';
export const JOB_PROMOTE_DOCUMENTS = 'promote-documents';
export const JOB_SWEEP = 'sweep';
export const JOB_EXPIRE_VERIFIED = 'expire-verified';
export const JOB_RECONCILE_NOTIFICATIONS = 'reconcile-notifications';
export const JOB_CLOSE_EXPIRED_ESCROWS = 'close-expired-escrows';
export const JOB_SEND_WITHDRAWAL_REJECTED = 'send-withdrawal-rejected';
export const JOB_SEND_WITHDRAWAL_OVERDUE = 'send-withdrawal-overdue';
export const JOB_SEND_CAMPAIGN_DECISION = 'send-campaign-decision';
export const JOB_SEND_CAMPAIGN_SUSPENSION = 'send-campaign-suspension';
export const JOB_REMIND_OVERDUE_WITHDRAWALS = 'remind-overdue-withdrawals';
export const JOB_PURGE_ADMIN_NOTIFICATIONS = 'purge-admin-notifications';
export const JOB_RECONCILE_DECISION_EMAILS = 'reconcile-decision-emails';

/** Id cố định cho scheduler: worker restart không nhân bản lịch. */
export const SCHEDULER_SWEEP = 'storage-sweep';
export const SCHEDULER_EXPIRE_VERIFIED = 'kyc-expire-verified';
export const SCHEDULER_RECONCILE = 'kyc-reconcile-notifications';
export const SCHEDULER_CLOSE_EXPIRED_ESCROWS = 'campaign-close-expired-escrows';
export const SCHEDULER_REMIND_OVERDUE_WITHDRAWALS =
  'payment-remind-overdue-withdrawals';
export const SCHEDULER_PURGE_ADMIN_NOTIFICATIONS = 'admin-purge-notifications';
export const SCHEDULER_RECONCILE_DECISION_EMAILS =
  'email-reconcile-decision-emails';
