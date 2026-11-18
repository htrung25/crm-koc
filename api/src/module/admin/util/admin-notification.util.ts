import { BLOCKED_ACCOUNT_STATUSES } from '../../../common/constants/account.constants';
import {
  EAdminNotificationResource,
  EAdminNotificationType,
} from '../../../common/enum/admin-notification.enum';
import { AdminStatus } from '../constants/status.enum';

export interface AdminNotificationInput {
  type: EAdminNotificationType;
  resourceType: EAdminNotificationResource;
  resourceId: string;
  payload: Record<string, unknown>;
}

// Hàm thuần vì module phát sự kiện không import được AdminModule (vòng).
// Truyền repository của nơi gọi để chạy chung transaction với sự kiện.
export async function notifyAdmins(
  db: { query(sql: string, params?: unknown[]): Promise<unknown> },
  items: AdminNotificationInput[],
): Promise<void> {
  if (items.length === 0) return;
  await db.query(
    `
    INSERT INTO "admin_notifications"
      ("recipient_id", "type", "resource_type", "resource_id", "payload")
    SELECT au."account_id", n."type", n."resource_type", n."resource_id", n."payload"
      FROM jsonb_to_recordset($1::jsonb)
        AS n("type" smallint, "resource_type" varchar, "resource_id" uuid, "payload" jsonb)
     CROSS JOIN "admin_users" au
      JOIN "accounts" a ON a."id" = au."account_id"
     WHERE au."status" = $2
       AND NOT (a."status" = ANY($3::smallint[]))
    ON CONFLICT ("recipient_id", "resource_type", "resource_id") DO UPDATE
      SET "type" = EXCLUDED."type",
          "payload" = EXCLUDED."payload",
          "created_at" = now(),
          "read_at" = NULL
    `,
    [
      JSON.stringify(
        items.map((item) => ({
          type: item.type,
          resource_type: item.resourceType,
          resource_id: item.resourceId,
          payload: item.payload,
        })),
      ),
      AdminStatus.ACTIVE,
      BLOCKED_ACCOUNT_STATUSES,
    ],
  );
}
