import { BankAccount } from '../../module/payment/entities/bank-account.entity';
import { Withdrawal } from '../../module/payment/entities/withdrawal.entity';
import { Wallet } from '../../module/payment/entities/wallet.entity';
import { WalletTransaction } from '../../module/payment/entities/wallet-transaction.entity';
import { Deposit } from '../../module/payment/entities/deposit.entity';
import { Escrow } from '../../module/payment/entities/escrow.entity';
import { Logger, Module, OnModuleInit } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { SnakeNamingStrategy } from './snake-naming.strategy';
import { DataSource, DataSourceOptions } from 'typeorm';
import { addTransactionalDataSource } from 'typeorm-transactional';
import { AuthEntity } from '../../module/auth/entities/auth.entity';
import { BrandProfile } from '../../module/brand/entities/brand-profile.entity';
import { CreatorProfile } from '../../module/creator/entities/creator-profile.entity';
import { SessionEvent } from '../../module/auth/entities/session-event.entity';
import { AdminUser } from '../../module/admin/entities/admin-user.entity';
import { SystemConfiguration } from '../../module/system-configuration/entities/system-configuration.entity';
import { SocialAccount } from '../../module/creator/entities/social-account.entity';
import { Collaboration } from '../../module/collaboration/entities/collaboration.entity';
import { KycSubmission } from '../../module/kyc/entities/kyc-submission.entity';
import { KycDocument } from '../../module/kyc/entities/kyc-document.entity';
import { KycDocumentView } from '../../module/kyc/entities/kyc-document-view.entity';
import { StorageObject } from '../../common/entities/storage-object.entity';
import { AuditLog } from '../../module/admin/entities/audit-log.entity';
import { AdminNotification } from '../../module/admin/entities/admin-notification.entity';
import { Campaign } from '../../module/brand/entities/campaign.entity';
import { CampaignCategory } from '../../module/brand/entities/campaign-category.entity';
import { CampaignDeliverable } from '../../module/brand/entities/campaign-deliverable.entity';
import { CampaignAsset } from '../../module/brand/entities/campaign-asset.entity';
import { CampaignStatusHistory } from '../../module/brand/entities/campaign-status-history.entity';
import { CampaignReviewSubmission } from '../../module/brand/entities/campaign-review-submission.entity';
import { CampaignApplication } from '../../module/collaboration/entities/campaign-application.entity';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const databaseURL = config.get<string>('DATABASE_URL');
        const isTsRunTime = __filename.endsWith('.ts');
        const migrationGlobals = isTsRunTime
          ? ['migrations/*.ts']
          : ['dist/migrations/*.js'];
        if (databaseURL) {
          return {
            type: 'postgres',
            url: databaseURL,
            entities: [
              BankAccount,
              Withdrawal,
              Wallet,
              WalletTransaction,
              Deposit,
              Escrow,
              AuthEntity,
              BrandProfile,
              CreatorProfile,
              SessionEvent,
              AdminUser,
              SystemConfiguration,
              SocialAccount,
              Collaboration,
              KycSubmission,
              KycDocument,
              KycDocumentView,
              StorageObject,
              AuditLog,
              AdminNotification,
              CampaignCategory,
              Campaign,
              CampaignDeliverable,
              CampaignAsset,
              CampaignStatusHistory,
              CampaignReviewSubmission,
              CampaignApplication,
            ],
            migrations: migrationGlobals,
            migrationsRun: false,
            synchronize: false,
            logging: ['error', 'schema'],
            namingStrategy: new SnakeNamingStrategy(),
            extra: { connectionTimeoutMillis: 10_000 },
          };
        }

        const host = config.get<string>('DATABASE_HOST', 'localhost');
        const port = config.get<number>('DATABASE_PORT', 5432);
        const username = config.get<string>('DATABASE_USERNAME', 'postgres');
        const password = config.get<string>('DATABASE_PASSWORD', '');
        const database = config.get<string>('DATABASE_NAME', 'crm_koc');
        const sslEnabled =
          config.get<string>('DATABASE_SSL_ENABLED', 'false') === 'true';

        return {
          type: 'postgres',
          host,
          port,
          username,
          password,
          database,
          entities: [
            BankAccount,
            Withdrawal,
            Wallet,
            WalletTransaction,
            Deposit,
            Escrow,
            AuthEntity,
            BrandProfile,
            CreatorProfile,
            SessionEvent,
            AdminUser,
            SystemConfiguration,
            SocialAccount,
            Collaboration,
            KycSubmission,
            KycDocument,
            KycDocumentView,
            StorageObject,
            AuditLog,
            AdminNotification,
            CampaignCategory,
            Campaign,
            CampaignDeliverable,
            CampaignAsset,
            CampaignStatusHistory,
            CampaignReviewSubmission,
            CampaignApplication,
          ],
          migrations: migrationGlobals,
          migrationsRun: false,
          synchronize: false,
          logging: ['error', 'schema'],
          namingStrategy: new SnakeNamingStrategy(),
          ssl: sslEnabled ? { rejectUnauthorized: false } : false,
          // Pool cạn thì request lỗi sau 10s thay vì treo vô hạn.
          extra: { connectionTimeoutMillis: 10_000 },
        };
      },
      // Bọc DataSource lại để typeorm-transactional lái được mọi repository
      // vào transaction đang chạy. Thiếu bước này thì @Transactional() vô tác dụng.
      dataSourceFactory: (options?: DataSourceOptions) => {
        if (!options) {
          throw new Error('Thiếu DataSourceOptions');
        }
        return Promise.resolve(
          addTransactionalDataSource(new DataSource(options)),
        );
      },
    }),
  ],
  providers: [],
})
export class DatabaseModule implements OnModuleInit {
  private readonly logger = new Logger(DatabaseModule.name);
  constructor(private readonly dataSource: DataSource) {}

  async onModuleInit() {
    try {
      await this.dataSource.query('SELECT 1');
      this.logger.log('Database connected');
    } catch (err) {
      this.logger.error('Database connected failed: ', err);
      throw err;
    }
  }
}
