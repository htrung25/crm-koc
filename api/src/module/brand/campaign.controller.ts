import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Request,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ERole } from '../../common/enum/roles.enum';
import { JwtAuthGuard } from '../../security/jwt-auth.guard';
import { Roles } from '../../security/roles.decorator';
import { RolesGuard } from '../../security/roles.guard';
import { AuthenticatedAccount } from '../auth/types/authenticated.types';
import { CampaignService } from './campaign.service';
import type { CampaignDetail } from './campaign.service';
import type { CampaignDeliverablesSync } from './interfaces/campaign-service.interfaces';
import type { CampaignIssue } from './types/campaign.types';
import { CampaignSubmitService } from './campaign-submit.service';
import {
  CAMPAIGN_IDEMPOTENCY_HEADER,
  MAX_IDEMPOTENCY_KEY_LENGTH,
} from './constants/campaign.constants';
import {
  CampaignTransitionResponseDto,
  CampaignVersionDto,
} from './dto/campaign-version.dto';
import {
  CampaignCreatedResponseDto,
  CampaignDeliverablesResponseDto,
  CampaignValidationErrorDto,
} from './dto/campaign-response.dto';
import { CampaignFilterDto } from './dto/campaign-filter.dto';
import { CampaignListItemDto } from './dto/campaign-list-item.dto';
import { ApiFilterResponse } from '../../common/dto/filter-response.dto';
import { CampaignSubmittedResponseDto } from './dto/submit-campaign.dto';
import { SyncDeliverablesDto } from './dto/sync-deliverables.dto';
import { UpdateCampaignDto } from './dto/update-campaign.dto';
import { Campaign } from './entities/campaign.entity';
import { CampaignValidationFilter } from '../../common/filters/campaign-validation.filter';

@ApiTags('Brand-Campaign')
@ApiBearerAuth('access-token')
@Roles(ERole.BRAND)
@UseGuards(JwtAuthGuard, RolesGuard)
@UseFilters(CampaignValidationFilter)
@ApiBadRequestResponse({
  type: CampaignValidationErrorDto,
  description: 'Invalid id, body or query',
})
@Controller('brand/campaigns')
export class CampaignController {
  constructor(
    private readonly campaignService: CampaignService,
    private readonly submitService: CampaignSubmitService,
  ) {}

  @Post('')
  @ApiOperation({
    summary: 'Create an empty campaign in draft state',
    description:
      'Takes no business data: returns the id for the autosave wizard to ' +
      'write into. Replaying the same Idempotency-Key returns the campaign ' +
      'created before instead of a second draft.',
  })
  @ApiHeader({
    name: CAMPAIGN_IDEMPOTENCY_HEADER,
    required: false,
    description: 'Client-generated string, uuid recommended. Lives 24 hours.',
  })
  @ApiCreatedResponse({ type: CampaignCreatedResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid or expired token',
  })
  @ApiForbiddenResponse({ description: 'Not a brand account' })
  @ApiUnprocessableEntityResponse({
    description: 'Unfinished campaign limit reached',
  })
  async create(
    @Request() request: { user: AuthenticatedAccount },
    @Headers(CAMPAIGN_IDEMPOTENCY_HEADER) idempotencyKey?: string,
  ): Promise<CampaignCreatedResponseDto> {
    const key = this.normalizeIdempotencyKey(idempotencyKey);
    const campaign = await this.campaignService.createCampaign(
      request.user.id,
      key,
    );

    // Entity thừa cột so với hợp đồng endpoint nên bóc tay đúng phần cần trả.
    return {
      id: campaign.id,
      code: campaign.code,
      status: campaign.status,
      version: campaign.version,
      wizardStep: campaign.wizardStep,
    };
  }

  @Get('')
  @ApiOperation({
    summary: 'List all campaigns for the brand',
    description:
      'Only campaigns of the signed-in brand. Most recently updated first by default (updatedAt DESC).',
  })
  @ApiFilterResponse(CampaignListItemDto)
  @ApiBadRequestResponse({
    type: CampaignValidationErrorDto,
    description: 'Malformed filter or sort value',
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid or expired token',
  })
  @ApiForbiddenResponse({ description: 'Not a brand account' })
  async findAll(
    @Request() request: { user: AuthenticatedAccount },
    @Query() query: CampaignFilterDto,
  ) {
    return this.campaignService.findAll(request.user.id, query);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Reopen a campaign with its deliverables',
    description:
      'Returns wizardStep so the client can jump back to the step in ' +
      'progress, and version to send along with the next write. warnings[] ' +
      'lists what is still missing before submit; it never blocks saving.',
  })
  @ApiOkResponse({
    description: 'Campaign, its deliverable list and draft warnings',
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid or expired token',
  })
  @ApiForbiddenResponse({ description: 'Not a brand account' })
  @ApiNotFoundResponse({ description: 'Campaign does not exist' })
  async findOne(
    @Request() request: { user: AuthenticatedAccount },
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CampaignDetail> {
    return this.campaignService.findDetail(request.user.id, id);
  }

  // FE nên debounce khoảng 2 giây; giới hạn này chỉ là lưới an toàn cho trường
  // hợp gõ tới đâu bắn request tới đó.
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Patch(':id')
  @ApiOperation({
    summary: 'Autosave a draft',
    description:
      'Absent field: left untouched. Field set to null: clears the previous ' +
      'value. Only wrong type, too long and invalid enum are rejected — ' +
      'missing data is normal for a draft. cashBudget is computed by the ' +
      'server and is rejected if sent. The response adds warnings[]: what ' +
      'is still missing before submit, always with HTTP 200. ' +
      'APPROVED campaign: non-core fields (title, keyMessage, sellingPoints, ' +
      'requiredHashtags, requiredMentions, requiredLinks, creatorAudienceNote, ' +
      'wizardStep) are edited in place; any other field needs ?revise=true, ' +
      'which moves the campaign back to DRAFT and refunds its escrow.',
  })
  @ApiQuery({
    name: 'expectedVersion',
    type: Number,
    description: 'Version the client holds, to guard against lost updates',
  })
  @ApiQuery({
    name: 'revise',
    required: false,
    type: Boolean,
    description:
      'Confirm editing core fields of an APPROVED campaign: it goes back to DRAFT and must be submitted again',
  })
  @ApiOkResponse({ type: Campaign })
  @ApiBadRequestResponse({
    type: CampaignValidationErrorDto,
    description:
      'Invalid body or expectedVersion, or revise=true without any core field',
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid or expired token',
  })
  @ApiForbiddenResponse({ description: 'Not a brand account' })
  @ApiNotFoundResponse({ description: 'Campaign does not exist' })
  @ApiConflictResponse({
    description:
      'Version has changed (7000), or revise=true on a campaign that is not APPROVED (7001)',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'Campaign is in a state that cannot be edited (7001), core fields of an APPROVED campaign ' +
      'sent without revise=true (7011, errors[] lists every field), or revise=true while the ' +
      'campaign already has collaborations or pending applications (7024)',
  })
  async update(
    @Request() request: { user: AuthenticatedAccount },
    @Param('id', ParseUUIDPipe) id: string,
    @Query('expectedVersion') expectedVersion: string,
    @Body() dto: UpdateCampaignDto,
    @Query('revise') revise?: string,
  ): Promise<Campaign & { warnings: CampaignIssue[] }> {
    return this.campaignService.updateDraft(
      request.user.id,
      id,
      this.parseExpectedVersion(expectedVersion),
      dto,
      revise === 'true',
    );
  }

  @Put(':id/deliverables')
  @ApiOperation({
    summary: 'Sync the whole deliverable list',
    description:
      'Send the current state of step 3, not a sequence of operations. A ' +
      'row with an id is updated, without an id is inserted, and absent ' +
      'from the array is DELETED. position is assigned by the server from ' +
      'the element order.',
  })
  @ApiOkResponse({ type: CampaignDeliverablesResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid or expired token',
  })
  @ApiForbiddenResponse({ description: 'Not a brand account' })
  @ApiNotFoundResponse({ description: 'Campaign does not exist' })
  @ApiConflictResponse({ description: 'Version has changed' })
  @ApiUnprocessableEntityResponse({
    description: 'Campaign is in a state that cannot be edited',
  })
  async putDeliverables(
    @Request() request: { user: AuthenticatedAccount },
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SyncDeliverablesDto,
  ): Promise<CampaignDeliverablesSync> {
    return this.campaignService.syncDeliverables(
      request.user.id,
      id,
      dto.expectedVersion,
      dto.deliverables,
      dto.confirmClear ?? false,
    );
  }

  @Post(':id/submit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Submit a campaign for admin review',
    description:
      'Freezes an immutable snapshot and moves to PENDING_APPROVAL. On ' +
      'missing data it returns 422 with errors[] and the campaign keeps ' +
      'its current state.',
  })
  @ApiOkResponse({ type: CampaignSubmittedResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid or expired token',
  })
  @ApiForbiddenResponse({
    description:
      'Brand is not VERIFIED (7002), or was rejected with a reason that bars resubmit (7019)',
  })
  @ApiNotFoundResponse({ description: 'Campaign does not exist' })
  @ApiConflictResponse({ description: 'Version has changed' })
  @ApiUnprocessableEntityResponse({
    description: 'Data is not ready for review, or wrong state',
  })
  async submit(
    @Request() request: { user: AuthenticatedAccount },
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CampaignVersionDto,
  ): Promise<CampaignSubmittedResponseDto> {
    const { campaign, revisionNumber, submissionId } =
      await this.submitService.submit(request.user.id, id, dto.expectedVersion);

    return {
      id: campaign.id,
      status: campaign.status,
      version: campaign.version,
      revisionNumber,
      submissionId,
      submittedAt: campaign.submittedAt,
    };
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Cancel a campaign',
    description:
      'Moves the campaign to CANCELLED. Escrow not reserved by a ' +
      'collaboration goes back to the brand wallet now; reserved amounts ' +
      'return when each open collaboration is cancelled, or go to the ' +
      'creator when it completes.',
  })
  @ApiOkResponse({ type: CampaignTransitionResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid or expired token',
  })
  @ApiNotFoundResponse({ description: 'Campaign does not exist' })
  @ApiConflictResponse({ description: 'Version has changed' })
  @ApiUnprocessableEntityResponse({
    description: 'Campaign is already cancelled',
  })
  async cancel(
    @Request() request: { user: AuthenticatedAccount },
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CampaignVersionDto,
  ): Promise<CampaignTransitionResponseDto> {
    const campaign = await this.submitService.cancel(
      request.user.id,
      id,
      dto.expectedVersion,
    );
    return {
      id: campaign.id,
      status: campaign.status,
      version: campaign.version,
    };
  }

  @Post(':id/withdraw')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Withdraw a campaign from admin review',
    description:
      'Moves PENDING_APPROVAL back to DRAFT so the brand can edit again. ' +
      'The open review submission is invalidated; submitting again opens ' +
      'a new revision.',
  })
  @ApiOkResponse({ type: CampaignTransitionResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid or expired token',
  })
  @ApiNotFoundResponse({ description: 'Campaign does not exist' })
  @ApiConflictResponse({
    description: 'Version has changed, or admin already decided',
  })
  async withdraw(
    @Request() request: { user: AuthenticatedAccount },
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CampaignVersionDto,
  ): Promise<CampaignTransitionResponseDto> {
    const campaign = await this.submitService.withdraw(
      request.user.id,
      id,
      dto.expectedVersion,
    );
    return {
      id: campaign.id,
      status: campaign.status,
      version: campaign.version,
    };
  }

  @Post(':id/close-recruitment')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Close recruitment before the application deadline',
    description:
      'Brand ends recruitment early on an APPROVED campaign: pending ' +
      'invitations are cancelled, escrow not reserved by a collaboration ' +
      'goes back to the brand wallet, and applicationDeadline is set to now. ' +
      'Running collaborations continue. Cannot be undone.',
  })
  @ApiOkResponse({ type: CampaignTransitionResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid or expired token',
  })
  @ApiNotFoundResponse({ description: 'Campaign does not exist' })
  @ApiConflictResponse({ description: 'Version has changed' })
  @ApiUnprocessableEntityResponse({
    description:
      'Campaign is not APPROVED (7001), or recruitment is already closed (7015)',
  })
  async closeRecruitment(
    @Request() request: { user: AuthenticatedAccount },
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CampaignVersionDto,
  ): Promise<CampaignTransitionResponseDto> {
    const campaign = await this.submitService.closeRecruitment(
      request.user.id,
      id,
      dto.expectedVersion,
    );
    return {
      id: campaign.id,
      status: campaign.status,
      version: campaign.version,
    };
  }

  @Post(':id/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Complete an APPROVED campaign',
    description:
      'Brand ends the campaign early. Recruitment closes as in ' +
      'close-recruitment, pending invitations are cancelled and unused escrow ' +
      'goes back to the brand wallet. Every collaboration must be completed ' +
      'or cancelled first. Campaigns also complete automatically once ' +
      'recruitment is closed and no collaboration is running. Cannot be undone.',
  })
  @ApiOkResponse({ type: CampaignTransitionResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid or expired token',
  })
  @ApiNotFoundResponse({ description: 'Campaign does not exist' })
  @ApiConflictResponse({ description: 'Version has changed' })
  @ApiUnprocessableEntityResponse({
    description:
      'Campaign is not APPROVED (7001), or collaborations are still active, ' +
      'submitted or disputed (7012)',
  })
  async complete(
    @Request() request: { user: AuthenticatedAccount },
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CampaignVersionDto,
  ): Promise<CampaignTransitionResponseDto> {
    const campaign = await this.submitService.complete(
      request.user.id,
      id,
      dto.expectedVersion,
    );
    return {
      id: campaign.id,
      status: campaign.status,
      version: campaign.version,
    };
  }

  /* expectedVersion đi qua query nên luôn là chuỗi. */
  private parseExpectedVersion(raw: string): number {
    const version = Number(raw);
    if (!Number.isInteger(version) || version < 1) {
      throw new BadRequestException('expectedVersion must be an integer >= 1');
    }
    return version;
  }

  /* Header đi thẳng vào key Redis nên phải chặn độ dài, cùng lý do
   * AppThrottlerGuard chặn email dài bất thường. Chuỗi rỗng coi như không gửi.
   */
  private normalizeIdempotencyKey(raw?: string): string | undefined {
    const key = raw?.trim();
    if (!key) {
      return undefined;
    }
    if (key.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
      throw new BadRequestException(
        `${CAMPAIGN_IDEMPOTENCY_HEADER} must be at most ${MAX_IDEMPOTENCY_KEY_LENGTH} characters`,
      );
    }
    return key;
  }
}
