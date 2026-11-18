import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, SelectQueryBuilder } from 'typeorm';
import { ESortOrder } from '../../common/enum/sort-fields.enum';
import {
  applyEqualityFilters,
  validateListQuery,
} from '../../common/util/list-query.util';
import { PaginatedResult, paginate } from '../../common/util/pagination.util';
import { SystemConfigurationService } from '../system-configuration/system-configuration.service';
import {
  ADMIN_NOTIFICATION_FIELDS,
  ADMIN_NOTIFICATION_TTL_KEY,
} from './constants/admin-notification.constants';
import { AdminNotificationFilterDto } from './dto/admin-notification.dto';
import { AdminNotification } from './entities/admin-notification.entity';

// Dòng hết hạn mà worker chưa kịp xoá cũng không được thấy.
const LIVE = 'created_at > now() - make_interval(mins => CAST(:ttl AS int))';

@Injectable()
export class AdminNotificationService {
  constructor(
    @InjectRepository(AdminNotification)
    private readonly notificationRepository: Repository<AdminNotification>,
    private readonly configService: SystemConfigurationService,
  ) {}

  async findAll(
    adminId: string,
    query: AdminNotificationFilterDto,
  ): Promise<PaginatedResult<AdminNotification>> {
    query = validateListQuery(AdminNotificationFilterDto, query);
    const qb = (await this.ownLive(adminId)).select(
      ADMIN_NOTIFICATION_FIELDS.map((f) => `n.${f}`),
    );
    if (query.unread !== undefined) {
      qb.andWhere(query.unread ? 'n.readAt IS NULL' : 'n.readAt IS NOT NULL');
    }
    applyEqualityFilters(qb, 'n', { type: query.type });
    qb.orderBy('n.createdAt', ESortOrder.DESC).addOrderBy(
      'n.id',
      ESortOrder.DESC,
    );
    return paginate(qb, query);
  }

  async countUnread(adminId: string): Promise<{ count: number }> {
    const qb = await this.ownLive(adminId);
    return { count: await qb.andWhere('n.readAt IS NULL').getCount() };
  }

  async markRead(adminId: string, id: string): Promise<void> {
    const ttl = await this.ttlMinutes();
    const result = await this.unreadOf(adminId, ttl)
      .andWhere('id = :id', { id })
      .execute();
    if (result.affected) return;
    // Đã đọc rồi thì coi như xong; của người khác hoặc hết hạn thì 404.
    const exists = await this.notificationRepository
      .createQueryBuilder('n')
      .where('n.id = :id AND n.recipientId = :adminId', { id, adminId })
      .andWhere(`n.${LIVE}`, { ttl })
      .getExists();
    if (!exists) throw new NotFoundException('notification not found');
  }

  async markAllRead(adminId: string): Promise<{ updated: number }> {
    const result = await this.unreadOf(
      adminId,
      await this.ttlMinutes(),
    ).execute();
    return { updated: result.affected ?? 0 };
  }

  private unreadOf(adminId: string, ttl: number) {
    return this.notificationRepository
      .createQueryBuilder()
      .update(AdminNotification)
      .set({ readAt: () => 'now()' })
      .where('recipient_id = :adminId AND read_at IS NULL', { adminId })
      .andWhere(LIVE, { ttl });
  }

  private async ownLive(
    adminId: string,
  ): Promise<SelectQueryBuilder<AdminNotification>> {
    return this.notificationRepository
      .createQueryBuilder('n')
      .where('n.recipientId = :adminId', { adminId })
      .andWhere(`n.${LIVE}`, { ttl: await this.ttlMinutes() });
  }

  private async ttlMinutes(): Promise<number> {
    const ttl = await this.configService.getNumber(ADMIN_NOTIFICATION_TTL_KEY);
    if (!Number.isSafeInteger(ttl) || ttl <= 0) {
      throw new ServiceUnavailableException(
        `${ADMIN_NOTIFICATION_TTL_KEY} is misconfigured`,
      );
    }
    return ttl;
  }
}
