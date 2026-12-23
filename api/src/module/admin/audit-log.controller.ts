import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ApiFilterResponse } from '../../common/dto/filter-response.dto';
import { ERole } from '../../common/enum/roles.enum';
import { JwtAuthGuard } from '../../security/jwt-auth.guard';
import { Roles } from '../../security/roles.decorator';
import { RolesGuard } from '../../security/roles.guard';
import { AuditLogService } from './audit-log.service';
import {
  AuditLogDetailDto,
  AuditLogFilterDto,
  AuditLogListItemDto,
} from './dto/audit-log.dto';
import { IpWhitelistGuard } from './ip-whitelist.guard';
import { SuperAdminGuard } from './super-admin.guard';

@ApiTags('Admin-AuditLogs')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, RolesGuard, IpWhitelistGuard, SuperAdminGuard)
@Roles(ERole.ADMIN)
@Controller('admin')
export class AuditLogController {
  constructor(private readonly auditLogService: AuditLogService) {}

  @Get('/audit-logs')
  @ApiOperation({ summary: 'List and search audit logs, paginated' })
  @ApiFilterResponse(AuditLogListItemDto)
  @ApiUnauthorizedResponse({
    description: 'Token is missing, invalid or expired',
  })
  @ApiForbiddenResponse({
    description: 'Requires a whitelisted super-admin account',
  })
  async findAll(@Query() query: AuditLogFilterDto) {
    return this.auditLogService.findAll(query);
  }

  @Get('/audit-logs/:id')
  @ApiOperation({ summary: 'One audit log, with its metadata' })
  @ApiOkResponse({ type: AuditLogDetailDto })
  @ApiBadRequestResponse({ description: 'id is not a uuid' })
  @ApiUnauthorizedResponse({
    description: 'Token is missing, invalid or expired',
  })
  @ApiForbiddenResponse({
    description: 'Requires a whitelisted super-admin account',
  })
  @ApiNotFoundResponse({ description: 'Audit log does not exist' })
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.auditLogService.findOne(id);
  }
}
