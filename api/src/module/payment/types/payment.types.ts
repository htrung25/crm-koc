import {
  BANK_ACCOUNT_SORT_FIELDS,
  WITHDRAWAL_SORT_FIELDS,
  WITHDRAWAL_USER_FIELDS,
} from '../constants/payment.constants';
import type { Deposit } from '../entities/deposit.entity';
import type { Withdrawal } from '../entities/withdrawal.entity';

export type WithdrawalItem = Pick<
  Withdrawal,
  (typeof WITHDRAWAL_USER_FIELDS)[number]
>;
import type { Wallet } from '../entities/wallet.entity';
import type { WalletTransaction } from '../entities/wallet-transaction.entity';

export type WalletBalance = Pick<Wallet, 'availableBalance' | 'lockedBalance'>;

// Mỗi dòng ledger có đúng một nguồn (CHK_wallet_transactions_one_source).
export type WalletSource =
  { collaborationId: string } | { depositId: string } | { campaignId: string };

// Dòng sao kê: đủ để biết tiền từ đâu, không lộ walletId hay description nội bộ.
export type WalletTransactionItem = Pick<
  WalletTransaction,
  | 'id'
  | 'amount'
  | 'status'
  | 'collaborationId'
  | 'withdrawalId'
  | 'depositId'
  | 'campaignId'
  | 'completedAt'
  | 'createdAt'
>;

export type BankAccountSortField = (typeof BANK_ACCOUNT_SORT_FIELDS)[number];
export type WithdrawalSortField = (typeof WITHDRAWAL_SORT_FIELDS)[number];

// Payload webhook của SePay (docs.sepay.vn/tich-hop-webhooks.html).
export type SepayWebhookPayload = {
  id: number;
  gateway: string;
  transactionDate: string;
  accountNumber: string;
  subAccount: string | null;
  code: string | null;
  content: string;
  transferType: string;
  description: string;
  transferAmount: number;
  accumulated: number;
  referenceCode: string;
};

export type DepositWithQr = {
  deposit: Deposit;
  // Nội dung chuyển khoản user phải giữ nguyên để lệnh nạp được nhận diện.
  transferContent: string;
  bankCode: string;
  accountNumber: string;
  qrUrl: string;
};

/** Dòng RETURNING của lượt quét lệnh rút quá hạn (tên cột snake_case). */
export type OverdueWithdrawalRow = {
  id: string;
  transaction_code: string;
  amount: string;
  reviewed_by: string | null;
  processing_started_at: Date;
};
