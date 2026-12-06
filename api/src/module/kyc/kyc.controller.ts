import {
  BadRequestException,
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
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  KYC_OPEN_THROTTLE_LIMIT,
  KYC_SUBMIT_THROTTLE_LIMIT,
  KYC_THROTTLE_TTL_MS,
  KYC_UPLOAD_THROTTLE_LIMIT,
} from './constants/kyc.constants';
import type { Response } from 'express';
import { ERole } from '../../common/enum/roles.enum';
import { JwtAuthGuard } from '../../security/jwt-auth.guard';
import { RolesGuard } from '../../security/roles.guard';
import { Roles } from '../../security/roles.decorator';
import { AuthenticatedAccount } from '../auth/types/authenticated.types';
import {
  KycDocumentDto,
  KycMineResponseDto,
  KycSubmissionDto,
  KycTierQueryDto,
  UploadKycDocumentDto,
} from './dto/kyc.dto';
import { KycService } from './kyc.service';
import { KycRole } from './types/kyc.types';

@ApiTags('KYC')
@ApiBearerAuth('access-token')
@Roles(ERole.BRAND, ERole.CREATOR)
// JwtAuthGuard chạy trước để nạp request.user, RolesGuard mới có cái để đọc.
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('kyc/submissions')
export class KycController {
  constructor(private readonly kycService: KycService) {}

  @Post()
  @ApiOperation({
    summary: 'Open a KYC submission for one tier of your account',
    description:
      'KYC thuộc account, không theo vai trò: đổi brand ↔ creator vẫn giữ. ' +
      'Tier 1 (cá nhân) cần để rút tiền và gửi campaign; tier 2 (doanh nghiệp) ' +
      'cần để gửi campaign. Đã có hồ sơ đang mở thì trả lại chính nó. Lần ' +
      'trước bị từ chối thì mở lượt kế tiếp và kế thừa tài liệu cũ.',
  })
  @ApiCreatedResponse({ type: KycSubmissionDto })
  @ApiBadRequestResponse({ description: 'Malformed tier' })
  @ApiUnauthorizedResponse({
    description: 'Token is missing, invalid or expired',
  })
  @ApiForbiddenResponse({ description: 'KYC attempts exhausted' })
  @ApiConflictResponse({ description: 'KYC is already verified for this tier' })
  @ApiTooManyRequestsResponse({
    description: `More than ${KYC_OPEN_THROTTLE_LIMIT} requests per minute`,
  })
  @Throttle({
    default: { limit: KYC_OPEN_THROTTLE_LIMIT, ttl: KYC_THROTTLE_TTL_MS },
  })
  async open(
    @Request() request: { user: AuthenticatedAccount },
    @Query() query: KycTierQueryDto,
  ) {
    return this.kycService.openSubmission(request.user.id, query.tier);
  }

  @Post('/me/documents')
  @UseInterceptors(FileInterceptor('file'))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Upload one document to your open submission',
    description:
      'Tier is derived from docType: 3/4/5 go to identity (tier 1), 1/2 go to business (tier 2).',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'docType'],
      properties: {
        file: { type: 'string', format: 'binary' },
        docType: { type: 'integer', example: 3 },
      },
    },
  })
  @ApiCreatedResponse({ type: KycDocumentDto })
  @ApiBadRequestResponse({
    description: 'Unsupported file type, too large, or malformed docType',
  })
  @ApiUnauthorizedResponse({
    description: 'Token is missing, invalid or expired',
  })
  @ApiNotFoundResponse({ description: 'No open submission' })
  @ApiConflictResponse({ description: 'Submission is under review' })
  @ApiTooManyRequestsResponse({
    description: `More than ${KYC_UPLOAD_THROTTLE_LIMIT} uploads per minute`,
  })
  @Throttle({
    default: { limit: KYC_UPLOAD_THROTTLE_LIMIT, ttl: KYC_THROTTLE_TTL_MS },
  })
  async uploadDocument(
    @Request() request: { user: AuthenticatedAccount },
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() dto: UploadKycDocumentDto,
  ) {
    if (!file) {
      throw new BadRequestException('file is required');
    }
    return this.kycService.uploadDocument(
      request.user.id,
      dto.docType,
      file.buffer,
      file.originalname ?? null,
    );
  }

  @Get('/me/documents/:documentId')
  @ApiOperation({ summary: 'Stream/Download your own uploaded document' })
  @ApiOkResponse({ description: 'File binary stream' })
  @ApiUnauthorizedResponse({
    description: 'Token is missing, invalid or expired',
  })
  @ApiForbiddenResponse({ description: 'Forbidden access to this document' })
  @ApiNotFoundResponse({ description: 'Document not found' })
  async downloadMyDocument(
    @Request() request: { user: AuthenticatedAccount },
    @Param('documentId', ParseUUIDPipe) documentId: string,
    @Res() res: Response,
  ) {
    const { document, streamResult } = await this.kycService.getDocumentForUser(
      request.user.id,
      documentId,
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

  @Post('/me/submit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Send your submission of one tier to the review queue',
  })
  @ApiOkResponse({ type: KycSubmissionDto })
  @ApiBadRequestResponse({
    description: 'Missing required documents, or malformed tier',
  })
  @ApiUnauthorizedResponse({
    description: 'Token is missing, invalid or expired',
  })
  @ApiNotFoundResponse({ description: 'No open submission' })
  @ApiTooManyRequestsResponse({
    description: `More than ${KYC_SUBMIT_THROTTLE_LIMIT} requests per minute`,
  })
  @Throttle({
    default: { limit: KYC_SUBMIT_THROTTLE_LIMIT, ttl: KYC_THROTTLE_TTL_MS },
  })
  async submit(
    @Request() request: { user: AuthenticatedAccount },
    @Query() query: KycTierQueryDto,
  ) {
    return this.kycService.submit(
      request.user.id,
      query.tier,
      this.role(request.user),
    );
  }

  @Get('/me')
  @ApiOperation({
    summary:
      'Your latest submission of one tier, its documents and attempts left',
  })
  @ApiOkResponse({ type: KycMineResponseDto })
  @ApiBadRequestResponse({ description: 'Malformed tier' })
  @ApiUnauthorizedResponse({
    description: 'Token is missing, invalid or expired',
  })
  async findMine(
    @Request() request: { user: AuthenticatedAccount },
    @Query() query: KycTierQueryDto,
  ) {
    return this.kycService.findMine(request.user.id, query.tier);
  }

  private role(user: AuthenticatedAccount): KycRole {
    if (
      user.accountRole !== ERole.BRAND &&
      user.accountRole !== ERole.CREATOR
    ) {
      throw new BadRequestException('kyc applies to brand or creator only');
    }
    return user.accountRole;
  }
}
