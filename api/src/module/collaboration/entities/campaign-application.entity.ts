import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import {
  ECampaignApplicationRejectReason,
  ECampaignApplicationStatus,
} from '../../../common/enum/campaign-application.enum';
import { Campaign } from '../../brand/entities/campaign.entity';
import { CreatorProfile } from '../../creator/entities/creator-profile.entity';

// Đồng bộ với migration CreateCampaignApplications.
@Index('UQ_campaign_applications_pending', ['campaignId', 'creatorId'], {
  unique: true,
  where: '"status" = 1',
})
@Entity('campaign_applications')
export class CampaignApplication {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  campaignId: string;

  @ManyToOne(() => Campaign, { onDelete: 'RESTRICT', onUpdate: 'CASCADE' })
  @JoinColumn({ name: 'campaign_id' })
  campaign?: Campaign;

  @Column({ type: 'uuid' })
  creatorId: string;

  @ManyToOne(() => CreatorProfile, {
    onDelete: 'RESTRICT',
    onUpdate: 'CASCADE',
  })
  @JoinColumn({ name: 'creator_id' })
  creator?: CreatorProfile;

  @Column({ type: 'smallint', default: ECampaignApplicationStatus.PENDING })
  status: ECampaignApplicationStatus;

  @Column({ type: 'varchar', length: 2000, nullable: true })
  message: string | null;

  @Column({ type: 'smallint', nullable: true })
  rejectReason: ECampaignApplicationRejectReason | null;

  @Column({ type: 'varchar', length: 1000, nullable: true })
  rejectNote: string | null;

  @Column({ type: 'uuid', nullable: true })
  collaborationId: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  decidedAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
