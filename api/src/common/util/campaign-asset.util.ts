import { NotFoundException, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import type { Readable } from 'node:stream';
import type { ECampaignAssetKind } from '../enum/campaign.enum';
import type { StorageStreamResult } from '../../infra/storage/storage.service';
import type { CampaignSnapshot } from '../../module/brand/interfaces/campaign.interfaces';

export function findSnapshotAsset(
  snapshot: CampaignSnapshot | undefined,
  kind: ECampaignAssetKind,
  position: number,
) {
  const asset = snapshot?.assets.find(
    (item) => item.kind === kind && item.position === position,
  );
  if (
    !asset ||
    typeof asset.storageKey !== 'string' ||
    typeof asset.mimeType !== 'string' ||
    typeof asset.sizeBytes !== 'number'
  ) {
    throw new NotFoundException('revision asset does not exist');
  }
  return {
    storageKey: asset.storageKey,
    mimeType: asset.mimeType,
    sizeBytes: asset.sizeBytes,
    originalName:
      typeof asset.originalName === 'string' ? asset.originalName : null,
  };
}

export function toAssetStreamFile(
  payload: {
    asset: {
      originalName: string | null;
      mimeType: string;
      sizeBytes: number;
    };
    streamResult: StorageStreamResult;
  },
  response: Response,
  cacheControl = 'private, no-store',
): StreamableFile {
  response.setHeader('Cache-Control', cacheControl);
  response.setHeader('X-Content-Type-Options', 'nosniff');
  return new StreamableFile(payload.streamResult.stream as Readable, {
    type: payload.asset.mimeType,
    // Theo object thật trên storage; sizeBytes đã lưu chỉ là dự phòng.
    length: payload.streamResult.contentLength ?? payload.asset.sizeBytes,
    disposition: `attachment; filename*=UTF-8''${encodeURIComponent(payload.asset.originalName ?? 'asset').replace(/['()*]/g, (char) => '%' + char.charCodeAt(0).toString(16))}`,
  });
}
