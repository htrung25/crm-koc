import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  Request,
  Res,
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
import type { Response } from 'express';
import { ApiFilterResponse } from '../../common/dto/filter-response.dto';
import { ERole } from '../../common/enum/roles.enum';
import { JwtAuthGuard } from '../../security/jwt-auth.guard';
import { RolesGuard } from '../../security/roles.guard';
import { Roles } from '../../security/roles.decorator';
import { IpWhitelistGuard } from '../admin/ip-whitelist.guard';
import { SuperAdminGuard } from '../admin/super-admin.guard';
import { AuthenticatedAccount } from '../auth/types/authenticated.types';
import { KycFilterDto, KycSubmissionDto, ReviewKycDto } from './dto/kyc.dto';
import { KycService } from './kyc.service';
import { extractClientIp } from '../../common/util/ip.util';

@ApiTags('Admin-KYC')
@ApiBearerAuth('access-token')
// Thứ tự guard có ý nghĩa: JwtAuthGuard chạy trước để nạp request.user,
// RolesGuard mới có cái để đọc.
@UseGuards(JwtAuthGuard, RolesGuard, IpWhitelistGuard)
@Roles(ERole.ADMIN)
@Controller('admin/kyc')
export class KycAdminController {
  constructor(private readonly kycService: KycService) {}

  @Get()
  @ApiOperation({
    summary: 'Review queue: priority first, then submission order',
  })
  @ApiFilterResponse(KycSubmissionDto)
  @ApiBadRequestResponse({ description: 'Malformed filter value' })
  @ApiUnauthorizedResponse({
    description: 'Token is missing, invalid or expired',
  })
  @ApiForbiddenResponse({ description: 'Requires admin role' })
  async findAll(@Query() query: KycFilterDto) {
    return this.kycService.findAll(query);
  }

  @Get('/:id')
  @ApiOperation({ summary: 'One submission with its document metadata' })
  @ApiOkResponse({ type: KycSubmissionDto })
  @ApiUnauthorizedResponse({
    description: 'Token is missing, invalid or expired',
  })
  @ApiForbiddenResponse({ description: 'Requires admin role' })
  @ApiNotFoundResponse({ description: 'Submission not found' })
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.kycService.findById(id);
  }

  @Get('/:id/documents/:documentId')
  @ApiOperation({
    summary: 'Stream and view/download document by documentId with audit trail',
  })
  @ApiOkResponse({ description: 'File binary stream' })
  @ApiUnauthorizedResponse({
    description: 'Token is missing, invalid or expired',
  })
  @ApiForbiddenResponse({ description: 'Requires admin role' })
  @ApiNotFoundResponse({ description: 'Submission or document not found' })
  async downloadDocument(
    @Request()
    request: {
      user: AuthenticatedAccount;
      ip?: string;
      headers: Record<string, string | string[] | undefined>;
    },
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Res() res: Response,
  ) {
    const ipAddress = extractClientIp(request);
    const userAgent = (request.headers['user-agent'] as string) || null;

    const { document, streamResult } =
      await this.kycService.getDocumentForAdmin(
        id,
        documentId,
        request.user.id,
        {
          ipAddress,
          userAgent,
        },
      );

    res.set({
      'Content-Type':
        streamResult.contentType ||
        document.mimeType ||
        'application/octet-stream',
      'Content-Disposition': `inline; filename="${encodeURIComponent(
        document.originalName || `kyc-document-${document.id}`,
      )}"`,
      ...(streamResult.contentLength
        ? { 'Content-Length': streamResult.contentLength.toString() }
        : {}),
    });

    streamResult.stream.pipe(res);
  }

  // Quyền kyc.review tạm ánh xạ sang SuperAdminGuard: repo chỉ có hai mức
  // admin/super_admin, chưa có hệ thống permission chi tiết.
  @Patch('/:id/status')
  @UseGuards(SuperAdminGuard)
  @ApiOperation({
    summary: 'Approve, ask for more info, reject, or revoke. kyc.review only',
    description:
      'Rejecting the 3rd attempt goes straight to LOCKED: the user has no ' +
      'attempts left and the status must say so. Verifying requires the data ' +
      'read from the documents: tier 1 fullName, idNumber, dateOfBirth, ' +
      'idExpiresAt; tier 2 legalName, taxCode.',
  })
  @ApiOkResponse({ type: KycSubmissionDto })
  @ApiBadRequestResponse({
    description:
      'Transition not allowed, missing reason/note, or missing tier data on verify (6007)',
  })
  @ApiConflictResponse({
    description:
      'ID number already verified on another account (6005), or tax code shared with other accounts (6006, body.accountIds; resend with allowSharedTaxCode)',
  })
  @ApiUnauthorizedResponse({
    description: 'Token is missing, invalid or expired',
  })
  @ApiForbiddenResponse({
    description: 'Requires super admin role, or IP not whitelisted',
  })
  @ApiNotFoundResponse({ description: 'Submission not found' })
  async review(
    @Request() request: { user: AuthenticatedAccount },
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewKycDto,
  ) {
    // reviewerId lấy từ token, không nhận từ body.
    return this.kycService.review(id, dto, request.user.id);
  }
}
