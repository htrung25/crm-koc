import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Request,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { ERole } from '../../common/enum/roles.enum';
import { JwtAuthGuard } from '../../security/jwt-auth.guard';
import { Roles } from '../../security/roles.decorator';
import { RolesGuard } from '../../security/roles.guard';
import { IpWhitelistGuard } from './ip-whitelist.guard';
import { AuthenticatedAccount } from '../auth/types/authenticated.types';
import { CampaignReviewService } from './campaign-review.service';
import { CampaignAssetRevisionQueryDto } from '../brand/dto/campaign-asset.dto';
import { toAssetStreamFile } from '../../common/util/campaign-asset.util';
import {
  CampaignDecisionDto,
  CampaignDecisionResponseDto,
} from './dto/campaign-decision.dto';
import { CampaignReviewItemDto } from './dto/campaign-review-list.dto';
import {
  CampaignReviewDetailResponseDto,
  CampaignReviewDiffItemDto,
  CampaignReviewDiffQueryDto,
} from './dto/campaign-review-detail.dto';
import { MAX_CHANGE_REQUEST_ROUNDS } from './constants/campaign-review.constants';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { ApiFilterResponse } from '../../common/dto/filter-response.dto';

@ApiTags('Admin-Campaign')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, RolesGuard, IpWhitelistGuard)
@Roles(ERole.ADMIN)
@Controller('admin/campaign-reviews')
export class CampaignReviewController {
  constructor(private readonly reviews: CampaignReviewService) {}

  @Get()
  @ApiOperation({
    summary: 'Campaign review queue',
    description:
      'Open submissions of campaigns still PENDING_APPROVAL, oldest first. ' +
      'Use id as submissionId and campaignVersion as expectedCampaignVersion ' +
      'when calling /decision.',
  })
  @ApiFilterResponse(CampaignReviewItemDto)
  @ApiBadRequestResponse({ description: 'Invalid page or limit' })
  @ApiUnauthorizedResponse({ description: 'Invalid or expired session' })
  @ApiForbiddenResponse({ description: 'Admin role/IP required' })
  findQueue(@Query() query: PaginationDto) {
    return this.reviews.findQueue(query);
  }

  @Get(':submissionId')
  @ApiOperation({
    summary: 'One campaign review, as submitted',
    description:
      'Content comes from the submission snapshot, not the live campaign. ' +
      'automatedChecks re-runs the approve rules against current policy; ' +
      'policy compares the floor and category policy at submission with now.',
  })
  @ApiOkResponse({ type: CampaignReviewDetailResponseDto })
  @ApiUnauthorizedResponse({ description: 'Invalid or expired session' })
  @ApiForbiddenResponse({ description: 'Admin role/IP required' })
  @ApiNotFoundResponse({ description: 'Campaign review does not exist' })
  @ApiConflictResponse({ description: 'Submission snapshot is invalid' })
  findOne(@Param('submissionId', ParseUUIDPipe) submissionId: string) {
    return this.reviews.findOne(submissionId);
  }

  @Get(':submissionId/diff')
  @ApiOperation({
    summary: 'Changes between two revisions of a campaign',
    description:
      'Compares this submission with revision `against` (default: previous). ' +
      'Deliverables match by id (by position if either side lacks ids), ' +
      'assets by storage key. Index in path: removed items use their index ' +
      'in `against`, changed and added items their index in this submission.',
  })
  @ApiOkResponse({ type: [CampaignReviewDiffItemDto] })
  @ApiNoContentResponse({ description: 'Revision 1 has no previous revision' })
  @ApiBadRequestResponse({
    description: 'Invalid against, or against is not lower than this revision',
  })
  @ApiUnauthorizedResponse({ description: 'Invalid or expired session' })
  @ApiForbiddenResponse({ description: 'Admin role/IP required' })
  @ApiNotFoundResponse({
    description: 'Campaign review or the revision to compare does not exist',
  })
  async diff(
    @Param('submissionId', ParseUUIDPipe) submissionId: string,
    @Query() query: CampaignReviewDiffQueryDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CampaignReviewDiffItemDto[] | undefined> {
    const changes = await this.reviews.diff(submissionId, query.against);
    if (changes === null) {
      response.status(HttpStatus.NO_CONTENT);
      return undefined;
    }
    return changes;
  }

  @Get(':submissionId/asset')
  @ApiOperation({
    summary: 'Download an asset of the submitted revision',
    description:
      'Picks the file by kind and position from the submission snapshot, so ' +
      'it is the file the brand submitted, even if the live campaign changed.',
  })
  @ApiOkResponse({
    description: 'File stream',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiBadRequestResponse({ description: 'Invalid kind or position' })
  @ApiUnauthorizedResponse({ description: 'Invalid or expired session' })
  @ApiForbiddenResponse({ description: 'Admin role/IP required' })
  @ApiNotFoundResponse({
    description:
      'Campaign review, asset in the snapshot, or file content does not exist',
  })
  async readAsset(
    @Param('submissionId', ParseUUIDPipe) submissionId: string,
    @Query() query: CampaignAssetRevisionQueryDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    return toAssetStreamFile(
      await this.reviews.readAsset(submissionId, query.kind, query.position),
      response,
    );
  }

  @Post(':submissionId/decision')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Approve, request changes or reject the latest open review',
    description:
      'approve re-checks current policy and locks the budget in escrow. ' +
      `request_changes needs feedbackItems and is limited to ${MAX_CHANGE_REQUEST_ROUNDS} rounds per campaign. ` +
      'reject needs reasonCode (feedbackItems too when reasonCode=other). ' +
      'The brand is emailed after commit. Any admin with an allowed IP may decide.',
  })
  @ApiOkResponse({ type: CampaignDecisionResponseDto })
  @ApiBadRequestResponse({
    description:
      'Invalid body, field not allowed for the decision, or fieldPath not in the submission',
  })
  @ApiUnauthorizedResponse({ description: 'Invalid or expired session' })
  @ApiForbiddenResponse({
    description: 'Admin role/IP required, or brand KYC no longer verified',
  })
  @ApiNotFoundResponse({ description: 'Campaign review does not exist' })
  @ApiConflictResponse({
    description: 'Stale revision/version or already decided',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'approve: policy/checklist/balance not satisfied. ' +
      'request_changes: feedback empty (7008) or rounds used up (7020). ' +
      'reject: reasonCode missing (7021) or other without feedback (7008)',
  })
  decide(
    @Request() request: { user: AuthenticatedAccount },
    @Param('submissionId', ParseUUIDPipe) submissionId: string,
    @Body() dto: CampaignDecisionDto,
  ): Promise<CampaignDecisionResponseDto> {
    return this.reviews.decide(submissionId, dto, request.user.id);
  }
}
