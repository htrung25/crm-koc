import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';
import {
  EAdminNotificationResource,
  EAdminNotificationType,
} from '../../../common/enum/admin-notification.enum';

@Entity('admin_notifications')
export class AdminNotification {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  recipientId: string;

  @Column({ type: 'smallint' })
  type: EAdminNotificationType;

  @Column({ type: 'varchar', length: 32 })
  resourceType: EAdminNotificationResource;

  @Column({ type: 'uuid' })
  resourceId: string;

  /** Ảnh chụp lúc phát; trạng thái hiện tại FE lấy từ API chi tiết của đối tượng. */
  @Column({ type: 'jsonb', default: () => `'{}'::jsonb` })
  payload: Record<string, unknown>;

  @Column({ type: 'timestamptz', nullable: true })
  readAt: Date | null;

  // Lần phát gần nhất: mốc tính thời hạn.
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
