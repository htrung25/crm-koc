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
import { ApiFilterResponse } from '../../common/dto/filter-response.dto';
import { ERole } from '../../common/enum/roles.enum';
import { JwtAuthGuard } from '../../security/jwt-auth.guard';
import { Roles } from '../../security/roles.decorator';
import { RolesGuard } from '../../security/roles.guard';
import { AuthenticatedAccount } from '../auth/types/authenticated.types';
import { MAX_CAMPAIGN_SUSPENSION_DAYS } from '../brand/constants/campaign.constants';
import { CampaignTransitionResponseDto } from '../brand/dto/campaign-version.dto';
import { AdminCampaignService } from './admin-campaign.service';
import {
  AdminCampaignFilterDto,
  AdminCampaignItemDto,
  ResumeCampaignDto,
  SuspendCampaignDto,
} from './dto/admin-campaign.dto';
import { IpWhitelistGuard } from './ip-whitelist.guard';

@ApiTags('Admin-Campaign')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, RolesGuard, IpWhitelistGuard)
@Roles(ERole.ADMIN)
@ApiUnauthorizedResponse({ description: 'Invalid or expired session' })
@ApiForbiddenResponse({ description: 'Admin role/IP required' })
@Controller('admin/campaigns')
export class AdminCampaignController {
  constructor(private readonly campaigns: AdminCampaignService) {}

  @Get()
  @ApiOperation({ summary: 'List campaigns of every brand, paginated' })
  @ApiFilterResponse(AdminCampaignItemDto)
  @ApiBadRequestResponse({ description: 'Malformed filter' })
  findAll(@Query() query: AdminCampaignFilterDto) {
    return this.campaigns.findAll(query);
  }

  @Post(':id/suspend')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Suspend an approved campaign for investigation',
    description:
      'Freezes its collaborations (7025) and leaves the escrow untouched. ' +
      'The brand and creators currently working on it are emailed. Admins are ' +
      `reminded daily after ${MAX_CAMPAIGN_SUSPENSION_DAYS} days; it never resumes by itself.`,
  })
  @ApiOkResponse({ type: CampaignTransitionResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid body' })
  @ApiNotFoundResponse({ description: 'Campaign does not exist' })
  @ApiConflictResponse({
    description: 'Stale version or campaign is not approved (7000)',
  })
  suspend(
    @Request() request: { user: AuthenticatedAccount },
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SuspendCampaignDto,
  ): Promise<CampaignTransitionResponseDto> {
    return this.campaigns.suspend(request.user.id, id, dto);
  }

  @Post(':id/resume')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Resume a suspended campaign',
    description:
      'Back to approved. Application, submission and publish deadlines that ' +
      'were still open at suspension move later by the suspended duration.',
  })
  @ApiOkResponse({ type: CampaignTransitionResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid body' })
  @ApiNotFoundResponse({ description: 'Campaign does not exist' })
  @ApiConflictResponse({
    description: 'Stale version or campaign is not suspended (7000)',
  })
  resume(
    @Request() request: { user: AuthenticatedAccount },
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResumeCampaignDto,
  ): Promise<CampaignTransitionResponseDto> {
    return this.campaigns.resume(request.user.id, id, dto);
  }
}
