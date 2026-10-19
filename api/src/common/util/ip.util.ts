import { timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import {
  CLIENT_IP_HEADER,
  PROXY_SECRET_HEADER,
} from '../constants/client-ip.constants';
import type { ClientIpSource } from '../types/client-ip.types';

// Web đi qua Next trên Vercel nên req.ip là IP của Vercel: Next gửi IP trình
// duyệt kèm secret chung, khớp secret mới tin. Còn lại req.ip (trust proxy 1 =
// IP nginx thấy, đúng cho mobile). Không đọc X-Forwarded-For: client tự khai được.
export function extractClientIp(req: ClientIpSource): string {
  return (
    trustedProxyIp(req) || req.ip || req.socket?.remoteAddress || '0.0.0.0'
  );
}

function trustedProxyIp(req: ClientIpSource): string | null {
  const secret = process.env.INTERNAL_PROXY_SECRET;
  const sent = req.headers?.[PROXY_SECRET_HEADER];
  const ip = req.headers?.[CLIENT_IP_HEADER];
  if (!secret || typeof sent !== 'string' || typeof ip !== 'string') {
    return null;
  }
  const expected = Buffer.from(secret);
  const actual = Buffer.from(sent);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return null;
  }
  const trimmed = ip.trim();
  return isIP(trimmed) ? trimmed : null;
}
