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
import { toAssetStreamFile } from '../../common/util/campaign-asset.util';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { ApiFilterResponse } from '../../common/dto/filter-response.dto';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { ECampaignAssetKind } from '../../common/enum/campaign.enum';
import { ERole } from '../../common/enum/roles.enum';
import { JwtAuthGuard } from '../../security/jwt-auth.guard';
import { Roles } from '../../security/roles.decorator';
import { RolesGuard } from '../../security/roles.guard';
import { AuthenticatedAccount } from '../auth/types/authenticated.types';
import { CampaignApplicationService } from './campaign-application.service';
import { REAPPLY_COOLDOWN_HOURS } from './constants/campaign-application.constants';
import { ApplyCampaignDto } from './dto/apply-campaign.dto';
import {
  CampaignApplicationDto,
  OpenCampaignItemDto,
} from './dto/campaign-application.dto';
import { CampaignApplicationFilterDto } from './dto/campaign-application-filter.dto';

@ApiTags('Campaign Application')
@ApiBearerAuth('access-token')
@Roles(ERole.CREATOR)
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('creator')
export class CreatorCampaignController {
  constructor(
    private readonly applicationService: CampaignApplicationService,
  ) {}

  @Get('campaigns')
  @ApiOperation({
    summary: 'Campaigns open for applications',
    description:
      'APPROVED and recruitingStartAt <= now < applicationDeadline, closing soonest first. ' +
      'Full campaigns are listed with slots.remaining = 0.',
  })
  @ApiFilterResponse(OpenCampaignItemDto)
  @ApiUnauthorizedResponse({
    description: 'Token is missing, invalid or expired',
  })
  @ApiForbiddenResponse({ description: 'Not a creator account' })
  async findOpenCampaigns(@Query() query: PaginationDto) {
    return this.applicationService.findOpenCampaigns(query);
  }

  @Get('campaigns/:id')
  @ApiOperation({
    summary: 'Campaign brief with slots and your latest application',
    description:
      'Reload this before opening the application form: slots.remaining = 0 means full.',
  })
  @ApiOkResponse({
    description:
      '{ campaign, deliverables, slots, productImages, referenceFiles, myApplication }; ' +
      'productImages and referenceFiles are the current assets of each kind by position ' +
      '(id, position, originalName, mimeType, sizeBytes)',
  })
  @ApiNotFoundResponse({
    description: 'Campaign does not exist or is not approved',
  })
  async findOpenCampaign(
    @Request() request: { user: AuthenticatedAccount },
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.applicationService.findOpenCampaign(request.user.id, id);
  }

  @Get('campaigns/:id/reference-files/:assetId')
  @ApiOperation({
    summary: 'Download a current reference file of an approved campaign',
  })
  @ApiOkResponse({
    description: 'File stream',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({
    description:
      'Campaign is not approved, or the asset is not a current reference file of it',
  })
  async readReferenceFile(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    return toAssetStreamFile(
      await this.applicationService.readAsset(
        id,
        assetId,
        ECampaignAssetKind.REFERENCE_FILE,
      ),
      response,
    );
  }

  @Get('campaigns/:id/product-images/:assetId')
  @ApiOperation({
    summary: 'Download a current product image of an approved campaign',
  })
  @ApiOkResponse({
    description: 'File stream',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiNotFoundResponse({
    description:
      'Campaign is not approved, or the asset is not a current product image of it',
  })
  async readProductImage(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('assetId', ParseUUIDPipe) assetId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    return toAssetStreamFile(
      await this.applicationService.readAsset(
        id,
        assetId,
        ECampaignAssetKind.PRODUCT_IMAGE,
      ),
      response,
      // Ảnh khoá khi APPROVED nên cache được; danh sách cuộn lại không tải lại.
      'private, max-age=3600',
    );
  }

  @Post('campaigns/:id/applications')
  @ApiOperation({ summary: 'Apply to a campaign' })
  @ApiCreatedResponse({ type: CampaignApplicationDto })
  @ApiBadRequestResponse({
    description:
      'Invalid body (expectedCashUnitPrice is required), or the campaign is your own',
  })
  @ApiNotFoundResponse({ description: 'Campaign or creator profile not found' })
  @ApiConflictResponse({
    description:
      'You already have a pending application or an open collaboration in this campaign, ' +
      'or its price is no longer expectedCashUnitPrice (7026, current cashUnitPrice in body)',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'Recruiting not started (7017), deadline passed (7015), campaign full (7016), ' +
      `rejected by the brand less than ${REAPPLY_COOLDOWN_HOURS}h ago (7023, retryAt in body), ` +
      'campaign has no escrow (8200), or you do not meet its criteria (7018, errors[] lists why)',
  })
  async apply(
    @Request() request: { user: AuthenticatedAccount },
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApplyCampaignDto,
  ) {
    return this.applicationService.apply(request.user.id, id, dto);
  }

  @Get('applications')
  @ApiOperation({ summary: 'Your applications, newest first' })
  @ApiFilterResponse(CampaignApplicationDto)
  async findMine(
    @Request() request: { user: AuthenticatedAccount },
    @Query() query: CampaignApplicationFilterDto,
  ) {
    return this.applicationService.findMine(request.user.id, query);
  }

  @Post('applications/:id/withdraw')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Withdraw a pending application' })
  @ApiOkResponse({ type: CampaignApplicationDto })
  @ApiNotFoundResponse({ description: 'Application not found, or not yours' })
  @ApiConflictResponse({ description: 'Application is no longer pending' })
  async withdraw(
    @Request() request: { user: AuthenticatedAccount },
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.applicationService.withdraw(request.user.id, id);
  }
}
