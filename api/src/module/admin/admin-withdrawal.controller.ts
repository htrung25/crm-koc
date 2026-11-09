import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ERole } from '../../common/enum/roles.enum';
import { JwtAuthGuard } from '../../security/jwt-auth.guard';
import { Roles } from '../../security/roles.decorator';
import { RolesGuard } from '../../security/roles.guard';
import { AuthenticatedAccount } from '../auth/types/authenticated.types';
import { AdminWithdrawalService } from './admin-withdrawal.service';
import {
  AdminWithdrawalFilterDto,
  CompleteWithdrawalDto,
  FailWithdrawalDto,
  RejectWithdrawalDto,
} from './dto/admin-withdrawal.dto';
import { IpWhitelistGuard } from './ip-whitelist.guard';
import { SuperAdminGuard } from './super-admin.guard';

type AdminRequest = { user: AuthenticatedAccount };

@ApiTags('Admin-Withdrawal')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, RolesGuard, IpWhitelistGuard)
@Roles(ERole.ADMIN)
@ApiUnauthorizedResponse({
  description: 'Token is missing, invalid or expired',
})
@ApiForbiddenResponse({ description: 'Requires admin role and allowed IP' })
@Controller('admin/withdrawals')
export class AdminWithdrawalController {
  constructor(private readonly withdrawals: AdminWithdrawalService) {}

  @Get()
  @ApiOperation({
    summary: 'Withdrawal queue',
    description:
      'Without status: pending + processing, oldest first. Filter by status, account and created date.',
  })
  @ApiOkResponse({ description: 'Paginated withdrawals' })
  @ApiBadRequestResponse({ description: 'Malformed filter value' })
  findAll(@Query() query: AdminWithdrawalFilterDto) {
    return this.withdrawals.findAll(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Withdrawal with bank snapshot and ledger row' })
  @ApiOkResponse({ description: 'Withdrawal detail' })
  @ApiNotFoundResponse({ description: 'Withdrawal does not exist' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.withdrawals.findOne(id);
  }

  @Post(':id/processing')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Claim a pending withdrawal before transferring money',
    description:
      'pending -> processing. Starts the processing deadline (withdrawal.processing_ttl_minutes); past it, the claimer and super admins get an hourly reminder email.',
  })
  @ApiOkResponse({ description: 'Withdrawal is processing, claimed by you' })
  @ApiNotFoundResponse({ description: 'Withdrawal does not exist' })
  @ApiConflictResponse({ description: 'Withdrawal is not pending' })
  claim(@Request() req: AdminRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.withdrawals.claim(req.user.id, id);
  }

  @Post(':id/release')
  @HttpCode(200)
  @UseGuards(SuperAdminGuard)
  @ApiOperation({
    summary: 'Unclaim a stuck withdrawal. Super admin only',
    description: 'processing -> pending so another admin can claim it.',
  })
  @ApiOkResponse({ description: 'Withdrawal is pending again' })
  @ApiNotFoundResponse({ description: 'Withdrawal does not exist' })
  @ApiConflictResponse({ description: 'Withdrawal is not processing' })
  release(
    @Request() req: AdminRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.withdrawals.release(req.user.id, id);
  }

  @Post(':id/complete')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Confirm the money was transferred',
    description:
      'processing -> completed. Only the claimer or a super admin. Locked balance is reduced by amount.',
  })
  @ApiOkResponse({ description: 'Withdrawal completed' })
  @ApiBadRequestResponse({ description: 'Missing bankTransactionId' })
  @ApiNotFoundResponse({ description: 'Withdrawal does not exist' })
  @ApiConflictResponse({
    description:
      'Withdrawal is not processing, or bankTransactionId is already used',
  })
  complete(
    @Request() req: AdminRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CompleteWithdrawalDto,
  ) {
    return this.withdrawals.complete(req.user.id, id, dto);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Reject and refund to the wallet',
    description:
      'pending/processing -> rejected. A processing withdrawal: only the claimer or a super admin. Also used when the user asks support to cancel. The user gets an email.',
  })
  @ApiOkResponse({ description: 'Withdrawal rejected, amount refunded' })
  @ApiBadRequestResponse({ description: 'Missing rejectReason' })
  @ApiNotFoundResponse({ description: 'Withdrawal does not exist' })
  @ApiConflictResponse({ description: 'Withdrawal is already closed' })
  reject(
    @Request() req: AdminRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectWithdrawalDto,
  ) {
    return this.withdrawals.reject(req.user.id, id, dto);
  }

  @Post(':id/fail')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Mark the transfer as failed and refund to the wallet',
    description:
      'processing -> failed only (never from completed). Only the claimer or a super admin.',
  })
  @ApiOkResponse({ description: 'Withdrawal failed, amount refunded' })
  @ApiBadRequestResponse({ description: 'Missing adminNote' })
  @ApiNotFoundResponse({ description: 'Withdrawal does not exist' })
  @ApiConflictResponse({ description: 'Withdrawal is not processing' })
  fail(
    @Request() req: AdminRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FailWithdrawalDto,
  ) {
    return this.withdrawals.fail(req.user.id, id, dto);
  }
}
