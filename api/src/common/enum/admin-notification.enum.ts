export enum EAdminNotificationType {
  COLLABORATION_DISPUTED = 1,
  WITHDRAWAL_CREATED = 2,
  WITHDRAWAL_OVERDUE = 3,
  CAMPAIGN_SUBMITTED = 4,
  CAMPAIGN_SUSPENSION_OVERDUE = 5,
}

export enum EAdminNotificationResource {
  COLLABORATION = 'collaboration',
  WITHDRAWAL = 'withdrawal',
  CAMPAIGN = 'campaign',
}
