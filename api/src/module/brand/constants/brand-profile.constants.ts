/** FK RESTRICT chặn xoá brand → thứ còn giữ account lại. Đồng bộ tên với migration. */
export const BRAND_DELETE_BLOCKERS: Readonly<Record<string, string>> = {
  FK_wallets_account_id: 'a wallet',
  FK_deposits_account_id: 'deposits',
  FK_withdrawals_account_id: 'withdrawals',
  FK_campaign_escrows_brand_id: 'campaign escrows',
  FK_campaigns_brand_id: 'campaigns',
  FK_collaborations_brand_id: 'collaborations',
};
