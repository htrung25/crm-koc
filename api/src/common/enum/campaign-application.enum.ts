export enum ECampaignApplicationStatus {
  PENDING = 1,
  /** Brand duyệt: đã có collab ACTIVE, chiếm suất. */
  APPROVED = 2,
  REJECTED = 3,
  WITHDRAWN = 4,
}

export enum ECampaignApplicationRejectReason {
  BY_BRAND = 1,
  /** Campaign vừa đủ suất (duyệt hồ sơ khác hoặc mời thẳng). */
  CAMPAIGN_FULL = 2,
  /** Đóng tuyển: qua hạn, brand đóng sớm, huỷ hoặc kết thúc campaign. */
  RECRUITMENT_CLOSED = 3,
}
