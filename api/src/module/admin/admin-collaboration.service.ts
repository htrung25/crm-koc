import { Injectable } from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';
import {
  EAuditLogCategory,
  ELoginAction,
} from '../../common/enum/audit-log.enum';
import { ERole } from '../../common/enum/roles.enum';
import { CollaborationService } from '../collaboration/collaboration.service';
import { STATUS_LABEL } from '../collaboration/constants/collaboration.constants';
import { Collaboration } from '../collaboration/entities/collaboration.entity';
import { AuditLogService } from './audit-log.service';
import { ResolveDisputeDto } from './dto/resolve-dispute.dto';

@Injectable()
export class AdminCollaborationService {
  constructor(
    private readonly collaborationService: CollaborationService,
    private readonly auditLogService: AuditLogService,
  ) {}

  // Phán quyết và audit cùng một transaction: audit lỗi thì phán quyết rollback.
  @Transactional()
  async resolveDispute(
    adminId: string,
    id: string,
    dto: ResolveDisputeDto,
  ): Promise<Collaboration> {
    const resolved = await this.collaborationService.updateStatus(
      { id: adminId, role: ERole.ADMIN },
      id,
      dto.status,
      dto.note,
    );
    await this.auditLogService.writeRequired({
      category: EAuditLogCategory.AUDIT,
      action: ELoginAction.UPDATE,
      accountId: adminId,
      resourceType: 'collaboration',
      resourceId: id,
      metadata: { resolution: STATUS_LABEL[dto.status], note: dto.note },
    });
    return resolved;
  }
}
