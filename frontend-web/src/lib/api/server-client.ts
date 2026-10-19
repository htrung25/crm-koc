import { clientIpOf, type ClientContext } from './client-context';

export function apiBaseUrl(): string {
  const url = process.env.API_URL;
  if (!url) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Missing environment variable API_URL');
    }
    return 'http://localhost:3000';
  }
  return url;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly body: unknown = null
  ) {
    super(message);
    this.name = 'ApiError';
  }

  private field(key: string): string | undefined {
    if (typeof this.body !== 'object' || this.body === null) return undefined;
    const value = (this.body as Record<string, unknown>)[key];
    return typeof value === 'string' ? value : undefined;
  }

  get businessCode(): string | number | undefined {
    if (typeof this.body !== 'object' || this.body === null) return undefined;
    const value = (this.body as Record<string, unknown>).businessCode;
    return typeof value === 'string' || typeof value === 'number'
      ? value
      : undefined;
  }

  /** Có ở 422 IP_WHITELIST_WOULD_LOCK_YOU_OUT, đã chuẩn hoá về IPv4. */
  get clientIp(): string | undefined {
    return this.field('clientIp');
  }
}

/** Nest trả message dạng string hoặc string[] (ValidationPipe). */
function extractMessage(body: unknown, fallback: string): string {
  if (typeof body === 'object' && body !== null && 'message' in body) {
    const message = (body as { message: unknown }).message;
    if (typeof message === 'string') return message;
    if (Array.isArray(message) && typeof message[0] === 'string') {
      return message.join(', ');
    }
  }
  return fallback;
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  token?: string;
  /* Bắt buộc với các endpoint mà backend xét nguồn: /login/admin (IP whitelist),
    /login, /verify-otp (throttle theo email+IP) và /refresh (đối chiếu IP/UA 
    với lúc đăng nhập). */
  clientContext?: ClientContext;
};

/** Header mang nguồn gốc request (thiết bị, IP, UA). Route tự fetch (multipart, stream) cũng phải dùng hàm này. */
export function clientContextHeaders(
  clientContext?: ClientContext | null
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (!clientContext) return headers;

  if (clientContext.deviceId) {
    headers['x-device-id'] = clientContext.deviceId;
  }

  // nginx trước API ghi đè x-real-ip và nối IP của Vercel vào x-forwarded-for,
  // nên IP trình duyệt đi riêng qua x-client-ip; API chỉ tin khi secret khớp.
  const ip = clientIpOf(clientContext);
  const proxySecret = process.env.INTERNAL_PROXY_SECRET;
  if (ip && proxySecret) {
    headers['x-client-ip'] = ip;
    headers['x-proxy-secret'] = proxySecret;
  }

  if (clientContext.userAgent) {
    headers['user-agent'] = clientContext.userAgent;
  }

  return headers;
}

function buildHeaders({
  body,
  token,
  clientContext,
}: RequestOptions): HeadersInit {
  const headers = clientContextHeaders(clientContext);
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

export async function apiRequest<T>(
  endpoint: string,
  options: RequestOptions = {}
): Promise<T> {
  const { method = 'GET', body } = options;
  let response: Response;

  try {
    response = await fetch(`${apiBaseUrl()}${endpoint}`, {
      method,
      headers: buildHeaders(options),
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
  } catch {
    // Backend chưa chạy / sai host: phân biệt rõ với lỗi nghiệp vụ 4xx.
    throw new ApiError(
      'Không kết nối được tới máy chủ. Vui lòng thử lại.',
      503,
      {
        businessCode: 'NETWORK_UNREACHABLE',
      }
    );
  }

  const raw = await response.text();

  let data: unknown = null;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      // Gateway/proxy chết thường trả HTML. Ném ApiError để route trả lỗi sạch
      // thay vì để SyntaxError lọt ra thành 500 kèm stack.
      throw new ApiError(
        response.ok
          ? 'Máy chủ trả về dữ liệu không hợp lệ.'
          : `Máy chủ gặp sự cố (${response.status}).`,
        response.ok ? 502 : response.status,
        {
          businessCode: response.ok
            ? 'INVALID_SERVER_RESPONSE'
            : 'SERVER_ERROR',
        }
      );
    }
  }

  if (!response.ok) {
    throw new ApiError(
      extractMessage(data, `Yêu cầu thất bại (${response.status})`),
      response.status,
      // Không có body thì gắn mã tổng hợp; có body thì giữ nguyên để
      // businessCode thật của backend không bị che.
      data ?? { businessCode: 'REQUEST_FAILED' }
    );
  }

  return data as T;
}
