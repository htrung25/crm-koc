import {
  validateListQuery,
  applyEqualityFilters,
  assertCreatedAtRange,
  applyCreatedAtRange,
} from '../../common/util/list-query.util';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Transactional, runOnTransactionCommit } from 'typeorm-transactional';
import { ERole } from '../../common/enum/roles.enum';
import { ESortOrder } from '../../common/enum/sort-fields.enum';
import { extractClientIp } from '../../common/util/ip.util';
import { requestContext } from '../../common/util/request-context.util';
import {
  escapeLike,
  PaginatedResult,
  paginate,
} from '../../common/util/pagination.util';
import {
  AUDIT_LOG_LIST_FIELDS,
  AUDIT_LOG_SEARCH_EXPRESSION,
  AuditLogListItem,
} from './constants/audit-log.constants';
import { AuditLogFilterDto } from './dto/audit-log.dto';
import { AuditLog } from './entities/audit-log.entity';
import { KafkaService } from '../../infra/kafka/kafka.service';
import { AUDIT_LOG_TOPIC, AuditLogEvent } from './constants/audit-log.kafka';

import type { WriteAuditLogDto } from './interfaces/admin.interfaces';

@Injectable()
export class AuditLogService {
  private readonly logger = new Logger(AuditLogService.name);

  constructor(
    @InjectRepository(AuditLog)
    private readonly auditLog: Repository<AuditLog>,
    private readonly kafkaService: KafkaService,
  ) {}

  async writeIfAdmin(
    role: ERole | null | undefined,
    data: WriteAuditLogDto,
  ): Promise<void> {
    if (role !== ERole.ADMIN) return;
    await this.write(data);
  }

  async write(data: WriteAuditLogDto): Promise<void> {
    data = this.withRequest(data);
    let saved: AuditLog;
    try {
      saved = await this.auditLog.save(this.auditLog.create(data));
    } catch (error) {
      this.logger.error(
        `audit write failed category=${data.category} action=${data.action} ` +
          `accountId=${data.accountId ?? '-'} ` +
          `resourceType=${data.resourceType ?? '-'} ` +
          `resourceId=${data.resourceId ?? '-'}`,
        error as Error,
      );
      return;
    }

    this.publish(saved);
  }

  // Audit quyết định là bắt buộc: lỗi DB phải rollback cả nghiệp vụ.
  // Kafka chỉ fan-out sau commit, không phát quyết định đã bị rollback.
  @Transactional()
  async writeRequired(data: WriteAuditLogDto): Promise<void> {
    const saved = await this.auditLog.save(
      this.auditLog.create(this.withRequest(data)),
    );
    runOnTransactionCommit(() => this.publish(saved));
  }

  // Nơi gọi không truyền thì lấy từ request đang chạy; job ở worker không có request nên vẫn null.
  // accountId chỉ điền khi undefined: null chủ động (email lạ khi login hỏng) phải giữ nguyên.
  private withRequest(data: WriteAuditLogDto): WriteAuditLogDto {
    const request = requestContext.getStore();
    if (!request) return data;
    const actor: { id?: string } | undefined = request.user;
    return {
      ...data,
      accountId:
        data.accountId === undefined ? (actor?.id ?? null) : data.accountId,
      ipAddress: data.ipAddress ?? extractClientIp(request),
      userAgent: data.userAgent ?? request.headers['user-agent'],
    };
  }

  /** Bọc try/catch: publish chạy ngoài khối lưu, ném ở đây là hỏng nghiệp vụ. */
  private publish(log: AuditLog): void {
    if (!this.kafkaService.isEnabled()) return;

    try {
      const event: AuditLogEvent = {
        ...log,
        createdAt: log.createdAt.toISOString(),
      };

      void this.kafkaService
        .sendMessage(AUDIT_LOG_TOPIC, event, log.accountId ?? undefined)
        .catch((error) => {
          this.logger.error(
            `audit fan-out failed id=${log.id}`,
            error as Error,
          );
        });
    } catch (error) {
      this.logger.error(`audit fan-out failed id=${log.id}`, error as Error);
    }
  }

  async findAll(
    query: AuditLogFilterDto,
  ): Promise<PaginatedResult<AuditLogListItem>> {
    query = validateListQuery(AuditLogFilterDto, query);
    assertCreatedAtRange(query);
    if (query.resourceId && !query.resourceType) {
      throw new BadRequestException(
        'resourceType is required when filtering by resourceId',
      );
    }

    // validateListQuery đã kiểm @IsEnum.
    const sortOrder = query.sortOrder ?? ESortOrder.DESC;

    const qb = this.auditLog
      .createQueryBuilder('log')
      .select(AUDIT_LOG_LIST_FIELDS.map((f) => `log.${f}`));

    const search = query.search?.trim();
    if (search) {
      qb.andWhere(`${AUDIT_LOG_SEARCH_EXPRESSION} ILIKE :search`, {
        search: `%${escapeLike(search)}%`,
      });
    }

    const filters = {
      category: query.category,
      action: query.action,
      accountId: query.accountId || undefined,
      emailAttempted: query.emailAttempted?.trim() || undefined,
      resourceType: query.resourceType || undefined,
      resourceId: query.resourceId || undefined,
    };
    applyEqualityFilters(qb, 'log', filters);

    applyCreatedAtRange(qb, 'log', query);

    qb.orderBy('log.createdAt', sortOrder);
    qb.addOrderBy('log.id', sortOrder);

    return paginate(qb, query);
  }

  async findOne(id: string): Promise<AuditLog> {
    const log = await this.auditLog.findOneBy({ id });
    if (!log) throw new NotFoundException('audit log does not exist');
    return log;
  }
}
