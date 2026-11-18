import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNoContentResponse,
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
import { AuthenticatedAccount } from '../auth/types/authenticated.types';
import { AdminNotificationService } from './admin-notification.service';
import {
  AdminNotificationFilterDto,
  AdminNotificationItemDto,
  ReadAllResponseDto,
  UnreadCountResponseDto,
} from './dto/admin-notification.dto';
import { IpWhitelistGuard } from './ip-whitelist.guard';

type AdminRequest = { user: AuthenticatedAccount };

// Không có DELETE: thông báo chỉ hết khi quá admin_notification.ttl_minutes.
@ApiTags('Admin-Notification')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, RolesGuard, IpWhitelistGuard)
@Roles(ERole.ADMIN)
@ApiUnauthorizedResponse({
  description: 'Token is missing, invalid or expired',
})
@ApiForbiddenResponse({ description: 'Requires admin role and allowed IP' })
@Controller('admin/notifications')
export class AdminNotificationController {
  constructor(private readonly notifications: AdminNotificationService) {}

  @Get()
  @ApiOperation({
    summary: 'My notifications, newest first',
    description:
      'Disputes and withdrawals in one feed; classify by type. Expired ones are not returned.',
  })
  @ApiFilterResponse(AdminNotificationItemDto)
  @ApiBadRequestResponse({ description: 'Malformed filter value' })
  findAll(
    @Request() request: AdminRequest,
    @Query() query: AdminNotificationFilterDto,
  ) {
    return this.notifications.findAll(request.user.id, query);
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Unread count for the badge' })
  @ApiOkResponse({ type: UnreadCountResponseDto })
  countUnread(@Request() request: AdminRequest) {
    return this.notifications.countUnread(request.user.id);
  }

  @Patch('read-all')
  @ApiOperation({ summary: 'Mark all my notifications as read' })
  @ApiOkResponse({ type: ReadAllResponseDto })
  markAllRead(@Request() request: AdminRequest) {
    return this.notifications.markAllRead(request.user.id);
  }

  @Patch(':id/read')
  @HttpCode(204)
  @ApiOperation({ summary: 'Mark one notification as read (idempotent)' })
  @ApiNoContentResponse({ description: 'Marked as read' })
  @ApiNotFoundResponse({
    description: 'Not found, not yours, or already expired',
  })
  markRead(
    @Request() request: AdminRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.notifications.markRead(request.user.id, id);
  }
}
