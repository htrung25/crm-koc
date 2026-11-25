import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import {
  EKycRejectReason,
  EKycStatus,
  EKycTier,
} from '../../../common/enum/kyc.enum';
import { AuthEntity } from '../../auth/entities/auth.entity';

@Entity('kyc_submissions')
export class KycSubmission {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  accountId: string;

  /** Chỉ để processor lấy email/tên trong một truy vấn. Không cascade. */
  @ManyToOne(() => AuthEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'account_id' })
  account: AuthEntity;

  /** KYC theo account: tầng 1 cá nhân, tầng 2 doanh nghiệp. */
  @Column({ type: 'smallint' })
  tier: EKycTier;

  // Dữ liệu admin đọc từ giấy tờ lúc duyệt (Mức 1). Tầng 1:
  @Column({ type: 'varchar', length: 255, nullable: true })
  fullName: string | null;

  /** HMAC-SHA256 số CCCD; không lưu số đầy đủ ở đâu. */
  @Column({ type: 'char', length: 64, nullable: true, select: false })
  idNumberHash?: string | null;

  @Column({ type: 'char', length: 4, nullable: true })
  idNumberLast4: string | null;

  @Column({ type: 'date', nullable: true })
  dateOfBirth: string | null;

  @Column({ type: 'date', nullable: true })
  idExpiresAt: string | null;

  // Tầng 2:
  @Column({ type: 'varchar', length: 255, nullable: true })
  legalName: string | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  taxCode: string | null;

  @Column({ type: 'smallint', default: EKycStatus.DRAFT })
  status: EKycStatus;

  /** 1..3. MORE_INFO không làm tăng số này. */
  @Column({ type: 'smallint', default: 1 })
  attemptNo: number;

  /** Chỗ móc sẵn cho module rút tiền; hiện luôn false. */
  @Column({ type: 'boolean', default: false })
  priority: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  submittedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  reviewedAt: Date | null;

  @Column({ type: 'uuid', nullable: true })
  reviewedBy: string | null;

  @Column({ type: 'smallint', nullable: true })
  rejectReason: EKycRejectReason | null;

  /** Bắt buộc khi rejectReason = OTHER; DB có CHECK ràng buộc. */
  @Column({ type: 'text', nullable: true })
  reviewNote: string | null;

  /** Chỉ có giá trị khi status = VERIFIED. Job expire-verified quét cột này. */
  @Column({ type: 'timestamptz', nullable: true })
  expiresAt: Date | null;

  /** SendGrid đã nhận email cho trạng thái hiện tại; không phải xác nhận delivery. */
  @Column({ type: 'timestamptz', nullable: true })
  notifiedAt: Date | null;

  /** Token sở hữu lease, chặn worker cũ ghi vào claim đã được thu hồi. */
  @Column({ type: 'uuid', nullable: true, select: false })
  notificationClaimToken?: string | null;

  @Column({ type: 'timestamptz', nullable: true, select: false })
  notificationClaimUntil?: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
