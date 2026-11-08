export enum EWithdrawalStatus {
  PENDING = 1,
  PROCESSING = 2,
  COMPLETED = 3,
  REJECTED = 4,
  FAILED = 5,
  CANCELLED = 6,
}

export enum EDepositMethod {
  SEPAY = 1,
  VNPAY = 2,
  MOMO = 3,
}

export enum EDepositStatus {
  PENDING = 1,
  COMPLETED = 2,
}

export enum EWalletTransactionsStatus {
  PENDING = 1,
  COMPLETED = 2,
  REVERSED = 3,
}
