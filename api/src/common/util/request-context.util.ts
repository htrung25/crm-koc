import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';

// Request đang xử lý: audit log lấy IP ở đây thay vì trông vào từng nơi gọi tự truyền.
export const requestContext = new AsyncLocalStorage<Request>();

export function requestContextMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  requestContext.run(req, next);
}
