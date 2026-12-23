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
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { ApiFilterResponse } from '../../common/dto/filter-response.dto';
import { ERole } from '../../common/enum/roles.enum';
import { JwtAuthGuard } from '../../security/jwt-auth.guard';
import { RolesGuard } from '../../security/roles.guard';
import { Roles } from '../../security/roles.decorator';
import { IpWhitelistGuard } from './ip-whitelist.guard';
import { AuthenticatedAccount } from '../auth/types/authenticated.types';
import { CollaborationService } from '../collaboration/collaboration.service';
import { CollaborationDto } from '../collaboration/dto/collaboration.dto';
import { CollaborationFilterDto } from '../collaboration/dto/collaboration-filter.dto';
import { AdminCollaborationService } from './admin-collaboration.service';
import { ResolveDisputeDto } from './dto/resolve-dispute.dto';

@ApiTags('Admin-Collaboration')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, RolesGuard, IpWhitelistGuard)
@Roles(ERole.ADMIN)
@Controller('admin/collaborations')
export class AdminCollaborationController {
  constructor(
    private readonly collaborationService: CollaborationService,
    private readonly adminCollaborationService: AdminCollaborationService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List all collaborations, paginated' })
  @ApiFilterResponse(CollaborationDto)
  @ApiBadRequestResponse({ description: 'Malformed filter or sort value' })
  @ApiUnauthorizedResponse({
    description: 'Token is missing, invalid or expired',
  })
  @ApiForbiddenResponse({ description: 'Requires admin role' })
  async findAll(
    @Request() request: { user: AuthenticatedAccount },
    @Query() query: CollaborationFilterDto,
  ) {
    return this.collaborationService.findAll(
      { id: request.user.id, role: ERole.ADMIN },
      query,
    );
  }

  @Get('/:id')
  @ApiOperation({ summary: 'One collaboration' })
  @ApiOkResponse({ type: CollaborationDto })
  @ApiUnauthorizedResponse({
    description: 'Token is missing, invalid or expired',
  })
  @ApiForbiddenResponse({ description: 'Requires admin role' })
  @ApiNotFoundResponse({ description: 'Collaboration not found' })
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.collaborationService.findById(id);
  }

  @Post('/:id/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Resolve a disputed collaboration',
    description:
      'Chỉ áp dụng cho hợp tác DISPUTED. completed: trả tiền cho creator; ' +
      'cancelled: nhả suất ký quỹ về campaign; active: trả bài cho creator làm lại.',
  })
  @ApiOkResponse({ type: CollaborationDto })
  @ApiBadRequestResponse({
    description: 'Malformed body, or collaboration is not disputed',
  })
  @ApiUnauthorizedResponse({
    description: 'Token is missing, invalid or expired',
  })
  @ApiForbiddenResponse({ description: 'Requires admin role' })
  @ApiNotFoundResponse({ description: 'Collaboration not found' })
  @ApiConflictResponse({
    description: 'Someone else changed the status first',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'Already paid out, only completed is allowed; or campaign is suspended (7025)',
  })
  async resolve(
    @Request() request: { user: AuthenticatedAccount },
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveDisputeDto,
  ) {
    // adminId lấy từ token, không nhận từ body.
    return this.adminCollaborationService.resolveDispute(
      request.user.id,
      id,
      dto,
    );
  }
}
