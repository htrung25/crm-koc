// Phần tối thiểu của request mà extractClientIp cần: Express Request lẫn request
// của throttler đều thoả.
export interface ClientIpSource {
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
}
