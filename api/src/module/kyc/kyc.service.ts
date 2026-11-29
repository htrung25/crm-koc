import {
  validateListQuery,
  applyEqualityFilters,
} from '../../common/util/list-query.util';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';
import { uniqueViolationOf } from '../../common/util/pg-error.util';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { EBusinessCode } from '../../common/enum/business-code.enum';
import {
  EKycDocumentType,
  EKycRejectReason,
  EKycStatus,
  EKycTier,
} from '../../common/enum/kyc.enum';
import { ERole } from '../../common/enum/roles.enum';
import { PaginatedResult, paginate } from '../../common/util/pagination.util';
import { StorageService } from '../../infra/storage/storage.service';
import { StorageLedgerService } from '../../infra/storage/storage-ledger.service';
import { AuthEntity } from '../auth/entities/auth.entity';
import { EmailQueueService } from '../../infra/email/email-queue.service';
import { StorageQueueService } from '../../infra/storage/storage-queue.service';
import {
  ALL_KYC_STATUSES,
  DOCUMENT_TIER,
  KYC_STATUS_LABEL,
  KYC_STATUSES_EXPIRED_ON_ACCOUNT_DELETION,
  KYC_TIER_LABEL,
  KYC_TRANSITIONS,
  OPEN_KYC_STATUSES,
  MAX_KYC_ATTEMPTS,
  REQUIRED_DOCUMENTS,
} from './constants/kyc.constants';
import {
  KycOpeningPlan,
  KycReviewCommand,
  KycTransitionActor,
} from './types/kyc.types';
import {
  ALLOWED_DOCUMENT_MIMES,
  STORAGE_PREFIX_PENDING,
} from './constants/kyc-storage.constants';
import { KYC_LIST_FIELDS } from './constants/kyc.constants';
import { KycListItem, KycRole, KycVerifiedNames } from './types/kyc.types';
import { KycDocument } from './entities/kyc-document.entity';
import { KycDocumentView } from './entities/kyc-document-view.entity';
import { KycSubmission } from './entities/kyc-submission.entity';
import { KycFilterDto, ReviewKycDto } from './dto/kyc.dto';
import { inspectFile } from '../../common/util/file-inspect.util';
import { DocumentStreamPayload } from './types/kyc.types';

@Injectable()
export class KycService {
  private readonly logger = new Logger(KycService.name);
  private readonly maxFileSize: number;
  private readonly validityDays: number;
  private readonly idHashKey: string;

  constructor(
    @InjectRepository(KycSubmission)
    private readonly submissionRepository: Repository<KycSubmission>,
    @InjectRepository(KycDocument)
    private readonly documentRepository: Repository<KycDocument>,
    @InjectRepository(KycDocumentView)
    private readonly viewRepository: Repository<KycDocumentView>,
    @InjectRepository(AuthEntity)
    private readonly authRepository: Repository<AuthEntity>,
    private readonly dataSource: DataSource,
    private readonly storage: StorageService,
    private readonly ledger: StorageLedgerService,
    private readonly emailQueue: EmailQueueService,
    private readonly storageQueue: StorageQueueService,
    configService: ConfigService,
  ) {
    // .env luôn trả chuỗi nên phải Number()
    this.maxFileSize = Number(
      configService.get('KYC_MAX_FILE_SIZE_BYTES', 10_485_760),
    );
    this.validityDays = Number(configService.get('KYC_VALIDITY_DAYS', 365));
    // Đọc lúc dùng (hashIdNumber), không chặn boot: thiếu khoá chỉ hỏng việc duyệt tầng 1.
    this.idHashKey = configService.get<string>('KYC_ID_HASH_KEY', '');
  }

  // ---------------------------------------------------------------- Customer

  async openSubmission(
    accountId: string,
    tier: EKycTier,
  ): Promise<KycSubmission> {
    const first = this.planKycOpening(await this.findLatest(accountId, tier));
    if (first.kind === 'reuse') {
      return first.submission;
    }

    const { sources, keys } = await this.reserveCarryOver(
      first.carryOverFromSubmissionId,
    );
    let linked = false;
    try {
      return await this.dataSource.transaction(async (manager) => {
        const submissionRepo = manager.getRepository(KycSubmission);
        await manager.query(
          'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
          [`kyc-open:${accountId}:${tier}`],
        );
        const plan = this.planKycOpening(
          await this.findLatest(accountId, tier, submissionRepo),
        );
        if (plan.kind === 'reuse') {
          return plan.submission;
        }
        if (
          plan.carryOverFromSubmissionId !== first.carryOverFromSubmissionId
        ) {
          throw new ConflictException('kyc submission changed, try again');
        }
        const created = await submissionRepo.save(
          submissionRepo.create({
            accountId,
            tier,
            status: EKycStatus.DRAFT,
            attemptNo: plan.attemptNo,
          }),
        );
        await this.carryOverDocuments(sources, keys, created.id, manager);
        linked = true;
        return created;
      });
    } catch (error) {
      // Lớp an toàn cuối nếu khoá bị bỏ qua: trả hồ sơ đang mở thay vì 500.
      if (uniqueViolationOf(error) !== 'UQ_kyc_submissions_open_per_tier') {
        throw error;
      }
      const open = await this.findLatest(accountId, tier);
      if (!open || !OPEN_KYC_STATUSES.includes(open.status)) throw error;
      return open;
    } finally {
      // Key không được gắn vào hồ sơ nào (thua khoá, lỗi): đánh dấu bỏ để sweep dọn ngay.
      if (!linked) {
        for (const key of keys) {
          await this.ledger
            .markGarbage(key)
            .catch(() => undefined /* còn PENDING, sweep dọn sau grace */);
        }
      }
    }
  }

  /** Tải một tài liệu lên hồ sơ đang mở của tầng chứa docType. Nộp đè thì thay file cũ. */
  async uploadDocument(
    accountId: string,
    docType: EKycDocumentType,
    buffer: Buffer,
    originalName: string | null,
  ): Promise<KycDocument> {
    const tier = DOCUMENT_TIER[docType];
    const submission = this.requireEditableKyc(
      await this.findLatest(accountId, tier),
    );

    // Mime THẬT đọc từ magic bytes, không tin đuôi tên lẫn Content-Type.
    const inspected = await inspectFile(
      buffer,
      this.maxFileSize,
      ALLOWED_DOCUMENT_MIMES,
    );

    // Kiểm tra chống nộp lại đúng file vừa bị từ chối mà không chỉnh sửa
    const previousRejected = await this.submissionRepository.findOne({
      where: { accountId, tier, status: EKycStatus.REJECTED },
      order: { attemptNo: 'DESC', createdAt: 'DESC' },
    });
    if (previousRejected) {
      const rejectedDoc = await this.documentRepository.findOneBy({
        submissionId: previousRejected.id,
        docType,
      });
      if (
        rejectedDoc?.checksum &&
        rejectedDoc.checksum === inspected.checksum
      ) {
        throw new BadRequestException({
          businessCode: EBusinessCode.KYC_UNSUPPORTED_FILE,
          message:
            'cannot re-upload the exact identical document that was previously rejected; please provide clearer or updated documents',
        });
      }
    }

    const storageKey = this.storage.generateKey(STORAGE_PREFIX_PENDING);
    // Ghi ledger TRƯỚC khi put: object tồn tại mà không ai biết thì sweep
    // không bao giờ dọn được.
    await this.ledger.markPending(storageKey);
    await this.storage.put(storageKey, buffer, inspected.mimeType);

    // Thay file cũ cùng loại: xoá object cũ sau khi lưu file mới, tránh mồ côi
    const existing = await this.documentRepository.findOneBy({
      submissionId: submission.id,
      docType,
    });

    const saved = await this.dataSource.transaction(async (manager) => {
      const row = await manager.getRepository(KycDocument).save(
        this.documentRepository.create({
          id: existing?.id, // nếu có existing thì update tại chỗ
          submissionId: submission.id,
          docType,
          storageKey,
          originalName,
          mimeType: inspected.mimeType,
          sizeBytes: inspected.sizeBytes,
          checksum: inspected.checksum,
        }),
      );
      await this.ledger.markLinked(storageKey, manager);
      if (existing) {
        await this.ledger.markGarbage(existing.storageKey, manager);
      }
      return row;
    });

    // KHÔNG xoá object cũ tại đây: sweep lo, và nó retry được. Xoá đồng bộ ở
    // đây là lặp lại đúng lỗi cũ — I/O mạng cạnh transaction, hỏng thì mồ côi.
    return saved;
  }

  /** Chuyển hồ sơ sang PENDING. Thiếu giấy tờ bắt buộc thì không cho nộp. */
  async submit(
    accountId: string,
    tier: EKycTier,
    actor: KycRole,
  ): Promise<KycSubmission> {
    const submission = this.requireEditableKyc(
      await this.findLatest(accountId, tier),
    );

    const documents = await this.documentRepository.findBy({
      submissionId: submission.id,
    });
    const owned = new Set(documents.map((doc) => doc.docType));
    const missing = REQUIRED_DOCUMENTS[tier].filter((type) => !owned.has(type));
    if (missing.length > 0) {
      throw new BadRequestException({
        businessCode: EBusinessCode.KYC_MISSING_DOCUMENTS,
        message: `missing documents: ${missing
          .map((type) => EKycDocumentType[type])
          .join(', ')}`,
      });
    }

    const saved = await this.submissionRepository.save(
      this.submitKyc(submission, actor),
    );
    return this.withoutNotificationClaim(saved);
  }

  /**
   * Gọi trong transaction xoá account. notified_at = now(): không gửi email
   * "hết hạn" tới địa chỉ đã xoá.
   */
  async expireForDeletedAccount(accountId: string): Promise<void> {
    await this.submissionRepository
      .createQueryBuilder()
      .update(KycSubmission)
      .set({
        status: EKycStatus.EXPIRED,
        notifiedAt: () => 'now()',
        notificationClaimToken: null,
        notificationClaimUntil: null,
      })
      .where('account_id = :accountId AND status IN (:...statuses)', {
        accountId,
        statuses: KYC_STATUSES_EXPIRED_ON_ACCOUNT_DELETION,
      })
      .execute();
  }

  async isVerified(accountId: string, tier: EKycTier): Promise<boolean> {
    return (await this.findValid(accountId, tier)) !== null;
  }

  /** Nhãn các tầng trong `tiers` chưa VERIFIED hoặc đã hết hạn. */
  async missingTiers(
    accountId: string,
    tiers: readonly EKycTier[],
  ): Promise<string[]> {
    const verified = await Promise.all(
      tiers.map((tier) => this.isVerified(accountId, tier)),
    );
    return tiers
      .filter((_, i) => !verified[i])
      .map((tier) => KYC_TIER_LABEL[tier]);
  }

  /** Họ tên tầng 1 và tên pháp nhân tầng 2 còn hiệu lực (null nếu chưa có). */
  async verifiedNames(accountId: string): Promise<KycVerifiedNames> {
    const [identity, business] = await Promise.all([
      this.findValid(accountId, EKycTier.IDENTITY),
      this.findValid(accountId, EKycTier.BUSINESS),
    ]);
    return {
      identity: identity?.fullName ?? null,
      business: business?.legalName ?? null,
    };
  }

  /** Hồ sơ mới nhất của người gọi ở một tầng, kèm số lượt còn lại. */
  async findMine(
    accountId: string,
    tier: EKycTier,
  ): Promise<{
    submission: KycSubmission | null;
    documents: KycDocument[];
    attemptsLeft: number;
  }> {
    const submission = await this.findLatest(accountId, tier);
    if (!submission) {
      return {
        submission: null,
        documents: [],
        attemptsLeft: MAX_KYC_ATTEMPTS,
      };
    }

    const documents = await this.documentRepository.findBy({
      submissionId: submission.id,
    });
    return {
      submission,
      documents,
      attemptsLeft: Math.max(0, MAX_KYC_ATTEMPTS - submission.attemptNo),
    };
  }

  /** Người dùng xem/tải tài liệu trong hồ sơ của chính mình. */
  async getDocumentForUser(
    accountId: string,
    documentId: string,
  ): Promise<DocumentStreamPayload> {
    const document = await this.documentRepository.findOneBy({
      id: documentId,
    });
    if (!document) {
      throw new NotFoundException('document not found');
    }

    const submission = await this.submissionRepository.findOneBy({
      id: document.submissionId,
      accountId,
    });
    if (!submission) {
      throw new ForbiddenException('you do not have access to this document');
    }

    const streamResult = await this.storage.getStream(document.storageKey);
    return { document, streamResult };
  }

  // --------------------------------------------------------------------- admin

  /** Hàng đợi: ưu tiên trước, còn lại theo thứ tự nộp. */
  async findAll(query: KycFilterDto): Promise<PaginatedResult<KycListItem>> {
    query = validateListQuery(KycFilterDto, query);
    const qb = this.submissionRepository
      .createQueryBuilder('kyc')
      .select(KYC_LIST_FIELDS.map((field) => `kyc.${field}`));

    applyEqualityFilters(qb, 'kyc', { status: query.status, tier: query.tier });

    qb.orderBy('kyc.priority', 'DESC')
      .addOrderBy('kyc.submittedAt', 'ASC')
      // khoá thứ tự bằng id để phân trang ổn định khi trùng submittedAt
      .addOrderBy('kyc.id', 'ASC');

    return paginate(qb, query);
  }

  async findById(
    id: string,
  ): Promise<{ submission: KycSubmission; documents: KycDocument[] }> {
    const submission = await this.submissionRepository.findOneBy({ id });
    if (!submission) {
      throw new NotFoundException('kyc submission not found');
    }
    const documents = await this.documentRepository.findBy({
      submissionId: id,
    });
    return { submission, documents };
  }

  /**
   * Admin tải/xem tài liệu KYC: Ghi audit log TRƯỚC khi trả nội dung file stream.
   */
  async getDocumentForAdmin(
    submissionId: string,
    documentId: string,
    adminId: string,
    context: { ipAddress?: string | null; userAgent?: string | null },
  ): Promise<DocumentStreamPayload> {
    const document = await this.documentRepository.findOneBy({
      id: documentId,
      submissionId,
    });
    if (!document) {
      throw new NotFoundException('document not found in this submission');
    }

    // Ghi log audit trước khi stream file
    await this.recordDocumentView(document, adminId, context);

    const streamResult = await this.storage.getStream(document.storageKey);
    return { document, streamResult };
  }

  /* Duyệt / xin bổ sung / từ chối / thu hồi với Pessimistic Lock chống race condition.*/
  async review(
    id: string,
    dto: ReviewKycDto,
    reviewerId: string,
  ): Promise<KycSubmission> {
    const saved = await this.dataSource
      .transaction(async (manager) => {
        const submissionRepo = manager.getRepository(KycSubmission);
        const submission = await submissionRepo
          .createQueryBuilder('kyc')
          .setLock('pessimistic_write')
          .where('kyc.id = :id', { id })
          .getOne();

        if (!submission) {
          throw new NotFoundException('kyc submission not found');
        }

        const reviewed = this.reviewKyc(
          submission,
          dto,
          reviewerId,
          this.validityDays,
        );
        if (
          reviewed.status === EKycStatus.VERIFIED &&
          reviewed.tier === EKycTier.BUSINESS &&
          !dto.allowSharedTaxCode
        ) {
          await this.assertTaxCodeUnshared(submissionRepo, reviewed);
        }
        return submissionRepo.save(reviewed);
      })
      .catch((error: unknown) => {
        if (
          uniqueViolationOf(error) === 'UQ_kyc_submissions_verified_id_number'
        ) {
          throw new ConflictException({
            businessCode: EBusinessCode.KYC_ID_NUMBER_IN_USE,
            message: 'this ID number is already verified on another account',
          });
        }
        throw error;
      });

    try {
      await this.emailQueue.enqueueKycStatus(saved.id, saved.status);
    } catch (error) {
      this.logger.warn(
        `review: enqueue send-kyc-status thất bại cho submission ${saved.id}: ${(error as Error).message}`,
      );
    }
    if (saved.status === EKycStatus.VERIFIED) {
      try {
        await this.storageQueue.enqueuePromoteDocuments(saved.id);
      } catch (error) {
        this.logger.warn(
          `review: enqueue promote-documents thất bại cho submission ${saved.id}: ${(error as Error).message}`,
        );
      }
    }

    return this.withoutNotificationClaim(saved);
  }

  /** Ghi audit TRƯỚC khi trả nội dung: request đứt giữa chừng vẫn để lại vết. */
  async recordDocumentView(
    document: KycDocument,
    viewedBy: string,
    context: { ipAddress?: string | null; userAgent?: string | null },
  ): Promise<void> {
    await this.viewRepository.save(
      this.viewRepository.create({
        documentId: document.id,
        submissionId: document.submissionId,
        viewedBy,
        ipAddress: context.ipAddress ?? null,
        userAgent: context.userAgent ?? null,
      }),
    );
  }

  // ---------------------------------------------------------------- KYC rules

  private planKycOpening(latest: KycSubmission | null): KycOpeningPlan {
    if (!latest) {
      return {
        kind: 'create',
        attemptNo: 1,
        carryOverFromSubmissionId: null,
      };
    }

    if (OPEN_KYC_STATUSES.includes(latest.status)) {
      return { kind: 'reuse', submission: latest };
    }

    if (
      latest.status === EKycStatus.LOCKED ||
      (latest.status === EKycStatus.REJECTED &&
        latest.attemptNo >= MAX_KYC_ATTEMPTS)
    ) {
      throw new ForbiddenException({
        businessCode: EBusinessCode.KYC_ATTEMPTS_EXHAUSTED,
        message: 'kyc attempts exhausted, contact support',
      });
    }

    if (latest.status === EKycStatus.VERIFIED) {
      throw new ConflictException('kyc is already verified for this tier');
    }

    return {
      kind: 'create',
      attemptNo:
        latest.status === EKycStatus.REJECTED ? latest.attemptNo + 1 : 1,
      carryOverFromSubmissionId: latest.id,
    };
  }

  private requireEditableKyc(latest: KycSubmission | null): KycSubmission {
    if (!latest || !OPEN_KYC_STATUSES.includes(latest.status)) {
      throw new NotFoundException('no open kyc submission');
    }
    if (latest.status === EKycStatus.PENDING) {
      throw new ConflictException('kyc submission is under review');
    }
    return latest;
  }

  private submitKyc(
    submission: KycSubmission,
    actor: KycRole,
    occurredAt = new Date(),
  ): KycSubmission {
    KycService.assertKycTransition(
      submission.status,
      EKycStatus.PENDING,
      actor,
    );
    submission.status = EKycStatus.PENDING;
    submission.notificationClaimToken = null;
    submission.notificationClaimUntil = null;
    submission.submittedAt = occurredAt;
    return submission;
  }

  private reviewKyc(
    submission: KycSubmission,
    command: KycReviewCommand,
    reviewerId: string,
    validityDays: number,
    occurredAt = new Date(),
  ): KycSubmission {
    KycService.assertKycTransition(
      submission.status,
      command.status,
      ERole.ADMIN,
    );
    this.assertReviewCommand(command);

    const next =
      command.status === EKycStatus.REJECTED &&
      submission.attemptNo >= MAX_KYC_ATTEMPTS
        ? EKycStatus.LOCKED
        : command.status;

    submission.status = next;
    submission.reviewedAt = occurredAt;
    submission.reviewedBy = reviewerId;
    submission.rejectReason = command.rejectReason ?? null;
    submission.reviewNote = command.reviewNote ?? null;
    submission.notifiedAt = null;
    submission.notificationClaimToken = null;
    submission.notificationClaimUntil = null;

    if (next === EKycStatus.VERIFIED) {
      const expiresAt = new Date(occurredAt);
      expiresAt.setDate(expiresAt.getDate() + validityDays);
      this.applyReviewData(submission, command, occurredAt);
      // Hết hạn KYC không được muộn hơn hạn CCCD.
      const idExpiry = submission.idExpiresAt
        ? new Date(`${submission.idExpiresAt}T23:59:59.999Z`)
        : null;
      submission.expiresAt =
        idExpiry && idExpiry < expiresAt ? idExpiry : expiresAt;
    }

    return submission;
  }

  /** Mức 1: ghi dữ liệu admin đọc từ giấy tờ. Thiếu trường của tầng → 400. */
  private applyReviewData(
    submission: KycSubmission,
    command: KycReviewCommand,
    occurredAt: Date,
  ): void {
    const required =
      submission.tier === EKycTier.IDENTITY
        ? (['fullName', 'idNumber', 'dateOfBirth', 'idExpiresAt'] as const)
        : (['legalName', 'taxCode'] as const);
    const missing = required.filter((field) => !command[field]?.trim());
    if (missing.length) {
      throw new BadRequestException({
        businessCode: EBusinessCode.KYC_REVIEW_DATA_REQUIRED,
        message: `verifying ${KYC_TIER_LABEL[submission.tier]} kyc requires: ${missing.join(', ')}`,
      });
    }

    if (submission.tier === EKycTier.BUSINESS) {
      submission.legalName = command.legalName!.trim();
      submission.taxCode = command.taxCode!.trim();
      return;
    }

    const today = occurredAt.toISOString().slice(0, 10);
    if (command.dateOfBirth! >= today) {
      throw new BadRequestException('dateOfBirth must be in the past');
    }
    if (command.idExpiresAt! <= today) {
      throw new BadRequestException(
        'ID card has expired; reject with expired_document instead',
      );
    }
    submission.fullName = command.fullName!.trim();
    submission.idNumberHash = this.hashIdNumber(command.idNumber!);
    submission.idNumberLast4 = command.idNumber!.slice(-4);
    submission.dateOfBirth = command.dateOfBirth!;
    submission.idExpiresAt = command.idExpiresAt!;
  }

  /** HMAC có khoá: CCCD chỉ 12 chữ số, hash trần dò ngược được. */
  private hashIdNumber(idNumber: string): string {
    if (!this.idHashKey || this.idHashKey.length < 32) {
      throw new ServiceUnavailableException(
        'KYC_ID_HASH_KEY is not configured',
      );
    }
    return createHmac('sha256', this.idHashKey).update(idNumber).digest('hex');
  }

  /** Mã số thuế dùng chung được, nhưng admin phải xác nhận bằng allowSharedTaxCode. */
  private async assertTaxCodeUnshared(
    submissionRepo: Repository<KycSubmission>,
    submission: KycSubmission,
  ): Promise<void> {
    const others = await submissionRepo
      .createQueryBuilder('kyc')
      .select('DISTINCT kyc.accountId', 'accountId')
      .where('kyc.tier = :tier', { tier: EKycTier.BUSINESS })
      .andWhere('kyc.status = :verified', { verified: EKycStatus.VERIFIED })
      .andWhere('kyc.taxCode = :taxCode', { taxCode: submission.taxCode })
      .andWhere('kyc.accountId <> :accountId', {
        accountId: submission.accountId,
      })
      .getRawMany<{ accountId: string }>();
    if (others.length) {
      throw new ConflictException({
        businessCode: EBusinessCode.KYC_TAX_CODE_IN_USE,
        message:
          'tax code is already verified on other accounts; resend with allowSharedTaxCode to confirm',
        accountIds: others.map((row) => row.accountId),
      });
    }
  }

  static assertKycTransition(
    current: EKycStatus,
    next: EKycStatus,
    actor: KycTransitionActor,
  ): void {
    const transitions = KYC_TRANSITIONS[current];
    const actors = transitions[next];
    const from = KYC_STATUS_LABEL[current];
    const to = KYC_STATUS_LABEL[next];

    if (!actors) {
      const allowed = ALL_KYC_STATUSES.filter(
        (status) => transitions[status],
      ).map((status) => KYC_STATUS_LABEL[status]);
      throw new BadRequestException(
        allowed.length === 0
          ? `${from} is a final status and cannot be changed`
          : `cannot change status from ${from} to ${to}; allowed: ${allowed.join(', ')}`,
      );
    }

    if (!actors.includes(actor)) {
      throw new ForbiddenException(
        `only ${actors.join(' or ')} can change status from ${from} to ${to}`,
      );
    }
  }

  /** Chỉ dùng khi duyệt hồ sơ. */
  private assertReviewCommand(command: KycReviewCommand): void {
    if (
      command.status === EKycStatus.MORE_INFO &&
      !command.reviewNote?.trim()
    ) {
      throw new BadRequestException(
        'reviewNote is required when asking for more info',
      );
    }

    if (command.status !== EKycStatus.REJECTED) {
      return;
    }
    if (command.rejectReason === undefined) {
      throw new BadRequestException('rejectReason is required when rejecting');
    }
    if (
      command.rejectReason === EKycRejectReason.OTHER &&
      !command.reviewNote?.trim()
    ) {
      throw new BadRequestException(
        "reviewNote is required when rejectReason is 'other'",
      );
    }
  }

  // -------------------------------------------------------------------- private

  /** save() giữ cả field select:false vừa gán; không trả lease nội bộ hay hash CCCD ra API. */
  private withoutNotificationClaim(submission: KycSubmission): KycSubmission {
    const {
      notificationClaimToken,
      notificationClaimUntil,
      idNumberHash,
      ...result
    } = submission;
    return result;
  }

  private findLatest(
    accountId: string,
    tier: EKycTier,
    repo: Repository<KycSubmission> = this.submissionRepository,
  ): Promise<KycSubmission | null> {
    return repo.findOne({
      where: { accountId, tier },
      order: { attemptNo: 'DESC', createdAt: 'DESC' },
    });
  }

  /** Hồ sơ mới nhất nếu VERIFIED và còn hạn; hết hiệu lực ngay tại expiresAt. */
  private async findValid(
    accountId: string,
    tier: EKycTier,
  ): Promise<KycSubmission | null> {
    const latest = await this.findLatest(accountId, tier);
    return latest?.status === EKycStatus.VERIFIED &&
      latest.expiresAt != null &&
      latest.expiresAt.getTime() > Date.now()
      ? latest
      : null;
  }

  // Giấy tờ còn hiệu lực của lượt trước và key mới đã ghi ledger PENDING.
  private async reserveCarryOver(
    fromSubmissionId: string | null,
  ): Promise<{ sources: KycDocument[]; keys: string[] }> {
    if (!fromSubmissionId) return { sources: [], keys: [] };
    const sources = (
      await this.documentRepository.findBy({ submissionId: fromSubmissionId })
    ).filter((doc) => !doc.deletedAt);
    const keys = sources.map(() =>
      this.storage.generateKey(STORAGE_PREFIX_PENDING),
    );
    for (const key of keys) {
      await this.ledger.markPending(key);
    }
    return { sources, keys };
  }

  // Copy vào các key đã giữ chỗ; chỉ dùng connection của transaction đang chạy.
  private async carryOverDocuments(
    sources: KycDocument[],
    keys: string[],
    toSubmissionId: string,
    manager: EntityManager,
  ): Promise<void> {
    if (!sources.length) return;
    await Promise.all(
      sources.map((doc, i) => this.storage.copy(doc.storageKey, keys[i])),
    );
    await manager.getRepository(KycDocument).save(
      sources.map((doc, i) =>
        this.documentRepository.create({
          submissionId: toSubmissionId,
          docType: doc.docType,
          storageKey: keys[i],
          originalName: doc.originalName,
          mimeType: doc.mimeType,
          sizeBytes: doc.sizeBytes,
          checksum: doc.checksum,
        }),
      ),
    );
    // linkPending: sweep đã nhận object quá hạn thì không được hồi sinh nó.
    for (const key of keys) {
      await this.ledger.linkPending(key, manager);
    }
  }
}
