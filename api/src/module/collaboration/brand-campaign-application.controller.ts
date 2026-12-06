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
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { ApiFilterResponse } from '../../common/dto/filter-response.dto';
import { ERole } from '../../common/enum/roles.enum';
import { JwtAuthGuard } from '../../security/jwt-auth.guard';
import { Roles } from '../../security/roles.decorator';
import { RolesGuard } from '../../security/roles.guard';
import { AuthenticatedAccount } from '../auth/types/authenticated.types';
import { CampaignApplicationService } from './campaign-application.service';
import { CampaignApplicationDto } from './dto/campaign-application.dto';
import { CampaignApplicationFilterDto } from './dto/campaign-application-filter.dto';
import { CollaborationDto } from './dto/collaboration.dto';
import { RejectApplicationDto } from './dto/reject-application.dto';

@ApiTags('Campaign Application')
@ApiBearerAuth('access-token')
@Roles(ERole.BRAND)
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('brand')
export class BrandCampaignApplicationController {
  constructor(
    private readonly applicationService: CampaignApplicationService,
  ) {}

  @Get('campaigns/:id/applications')
  @ApiOperation({ summary: 'Applications to your campaign, oldest first' })
  @ApiFilterResponse(CampaignApplicationDto)
  @ApiUnauthorizedResponse({
    description: 'Token is missing, invalid or expired',
  })
  @ApiForbiddenResponse({ description: 'Not a brand account' })
  @ApiNotFoundResponse({ description: 'Campaign does not exist, or not yours' })
  async findForCampaign(
    @Request() request: { user: AuthenticatedAccount },
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: CampaignApplicationFilterDto,
  ) {
    return this.applicationService.findForCampaign(request.user.id, id, query);
  }

  @Post('applications/:id/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Approve an application',
    description:
      'Creates an ACTIVE collaboration at cashUnitPrice and reserves it in escrow. ' +
      'If this fills the campaign, every other pending application is rejected.',
  })
  @ApiOkResponse({ type: CollaborationDto })
  @ApiBadRequestResponse({
    description:
      'Creator account is not active, or the application is from your own creator profile',
  })
  @ApiNotFoundResponse({ description: 'Application not found, or not yours' })
  @ApiConflictResponse({
    description:
      'Application is no longer pending, or the creator already has an open collaboration here',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'Campaign not approved (7001), deadline passed (7015), full (7016), or escrow missing (8200)',
  })
  async approve(
    @Request() request: { user: AuthenticatedAccount },
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.applicationService.approve(request.user.id, id);
  }

  @Post('applications/:id/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reject a pending application' })
  @ApiBody({ type: RejectApplicationDto, required: false })
  @ApiOkResponse({ type: CampaignApplicationDto })
  @ApiNotFoundResponse({ description: 'Application not found, or not yours' })
  @ApiBadRequestResponse({
    description:
      'rejectNote is not a string, is longer than 1000, or the body has unknown fields',
  })
  @ApiConflictResponse({ description: 'Application is no longer pending' })
  async reject(
    @Request() request: { user: AuthenticatedAccount },
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RejectApplicationDto,
  ) {
    return this.applicationService.reject(request.user.id, id, body.rejectNote);
  }
}
