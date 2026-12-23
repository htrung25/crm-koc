import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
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
import { ERole } from '../../common/enum/roles.enum';
import { JwtAuthGuard } from '../../security/jwt-auth.guard';
import { RolesGuard } from '../../security/roles.guard';
import { Roles } from '../../security/roles.decorator';
import { AuthenticatedAccount } from '../auth/types/authenticated.types';
import { CollaborationService } from './collaboration.service';
import { CollaborationDto } from './dto/collaboration.dto';
import { CollaborationFilterDto } from './dto/collaboration-filter.dto';
import { CreateCollaborationDto } from './dto/create-collaboration.dto';
import { UpdateCollaborationStatusDto } from './dto/update-collaboration-status.dto';
import { ProposePriceDto } from './dto/propose-price.dto';
import { AcceptPriceDto } from './dto/accept-price.dto';
import { CollaborationActor } from './types/collaboration.types';

@ApiTags('Collaboration')
@ApiBearerAuth('access-token')
@Roles(ERole.BRAND)
// JwtAuthGuard chạy trước để nạp request.user, RolesGuard mới có cái để đọc.
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('brand/collaborations')
export class BrandCollaborationController {
  constructor(private readonly collaborationService: CollaborationService) {}

  @Get()
  @ApiOperation({ summary: 'List your own collaborations, paginated' })
  @ApiFilterResponse(CollaborationDto)
  @ApiBadRequestResponse({ description: 'Malformed filter or sort value' })
  @ApiUnauthorizedResponse({
    description: 'Token is missing, invalid or expired',
  })
  @ApiForbiddenResponse({ description: 'Not a brand account' })
  async findAll(
    @Request() request: { user: AuthenticatedAccount },
    @Query() query: CollaborationFilterDto,
  ) {
    // Phạm vi lấy từ token, không nhận từ query: nhận từ query là đọc được
    // giá đã chốt của brand khác.
    return this.collaborationService.findAll(this.actor(request.user), query);
  }

  @Post()
  @ApiOperation({ summary: 'Start a collaboration with a creator' })
  @ApiCreatedResponse({ type: CollaborationDto })
  @ApiBadRequestResponse({
    description:
      'Malformed body, creator is your own account, or creator is not active',
  })
  @ApiUnauthorizedResponse({
    description: 'Token is missing, invalid or expired',
  })
  @ApiForbiddenResponse({ description: 'Not a brand account' })
  @ApiNotFoundResponse({ description: 'Brand or creator profile not found' })
  @ApiConflictResponse({
    description:
      'An open collaboration with this creator already exists, or the ' +
      'creator has a pending application (7022, applicationId in body): approve ' +
      'it via POST /brand/applications/:id/approve instead',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'Campaign is not approved or past its deadline (7001, 7015), price ' +
      'does not match (7005, 7006), campaign is full (7016), or escrow is ' +
      'missing (8200)',
  })
  async create(
    @Request() request: { user: AuthenticatedAccount },
    @Body() dto: CreateCollaborationDto,
  ) {
    // brandId lấy từ token: nhận từ body là tạo hợp tác hộ brand khác.
    return this.collaborationService.create(request.user.id, dto);
  }

  @Patch('/:id/status')
  @ApiOperation({
    summary: 'Move a collaboration to the next status',
    description:
      'Brand approves submissions (submitted -> completed), returns submissions (submitted) -> ' +
      'active), cancel, or open a dispute. Accepting tasks and submitting work are the creator is rights.',
  })
  @ApiOkResponse({ type: CollaborationDto })
  @ApiBadRequestResponse({
    description: 'Transition is not allowed, or dispute opened without reason',
  })
  @ApiUnauthorizedResponse({
    description: 'Token is missing, invalid or expired',
  })
  @ApiForbiddenResponse({
    description:
      'Not a brand account, or this transition belongs to the other party',
  })
  @ApiNotFoundResponse({
    description: 'Collaboration not found, or not yours',
  })
  @ApiConflictResponse({
    description: 'Someone else changed the status first',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'Campaign is suspended (7025), a price is still proposed (9000), or already paid out',
  })
  async updateStatus(
    @Request() request: { user: AuthenticatedAccount },
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCollaborationStatusDto,
  ) {
    return this.collaborationService.updateStatus(
      this.actor(request.user),
      id,
      dto.status,
      dto.reason,
    );
  }

  @Post('/:id/price-proposal')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Propose a new price while the collaboration is pending',
    description:
      'The new price cannot be lower than the campaign price. The new proposal overrides the previous one; if accepted by the creator, the new price becomes effective.',
  })
  @ApiOkResponse({ type: CollaborationDto })
  @ApiNotFoundResponse({ description: 'Collaboration not found, or not yours' })
  @ApiUnprocessableEntityResponse({
    description:
      'Not pending, price is below the campaign price, or campaign is suspended (7025)',
  })
  async proposePrice(
    @Request() request: { user: AuthenticatedAccount },
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ProposePriceDto,
  ) {
    return this.collaborationService.proposePrice(
      this.actor(request.user),
      id,
      dto.price,
    );
  }

  @Post('/:id/price-proposal/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Accept the creator's proposed price",
    description:
      'The difference from the previous price is deducted from your wallet and added to the campaign margin (or refunded, in the case of a price reduction).',
  })
  @ApiOkResponse({ type: CollaborationDto })
  @ApiNotFoundResponse({ description: 'Collaboration not found, or not yours' })
  @ApiConflictResponse({
    description: 'Proposed price changed (9001, current proposedPrice in body)',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'No proposal, own proposal, wallet cannot cover the difference, or campaign is suspended (7025)',
  })
  async acceptPrice(
    @Request() request: { user: AuthenticatedAccount },
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AcceptPriceDto,
  ) {
    return this.collaborationService.acceptPrice(
      this.actor(request.user),
      id,
      dto.expectedPrice,
    );
  }

  @Delete('/:id/price-proposal')
  @ApiOperation({ summary: 'Withdraw or decline the open price proposal' })
  @ApiOkResponse({ type: CollaborationDto })
  @ApiNotFoundResponse({ description: 'Collaboration not found, or not yours' })
  @ApiUnprocessableEntityResponse({
    description: 'Not pending, or campaign is suspended (7025)',
  })
  async withdrawPrice(
    @Request() request: { user: AuthenticatedAccount },
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.collaborationService.withdrawPrice(
      this.actor(request.user),
      id,
    );
  }

  /** Vai trò lấy từ guard của controller, không đọc lại accountRole trên token. */
  private actor(user: AuthenticatedAccount): CollaborationActor {
    return { id: user.id, role: ERole.BRAND };
  }
}
