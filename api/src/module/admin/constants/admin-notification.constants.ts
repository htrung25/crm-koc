export const ADMIN_NOTIFICATION_TTL_KEY = 'admin_notification.ttl_minutes';

export const ADMIN_NOTIFICATION_PURGE_BATCH = 1000;

/** recipientId không trả ra: admin chỉ đọc được thông báo của chính mình. */
export const ADMIN_NOTIFICATION_FIELDS = [
  'id',
  'type',
  'resourceType',
  'resourceId',
  'payload',
  'readAt',
  'createdAt',
] as const;
