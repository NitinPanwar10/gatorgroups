import type { NextFunction, Request, Response } from 'express';
import { verifyToken } from '../lib/auth.js';
import { unauthorized } from '../lib/errors.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      userId?: string;
    }
  }
}

/** Reads "Authorization: Bearer <jwt>" and puts the user id on req.userId. */
export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
  const userId = verifyToken(token);
  if (!userId) return next(unauthorized());
  req.userId = userId;
  next();
}

/** For handlers behind requireAuth: returns the user id with a non-optional type. */
export function uid(req: Request): string {
  if (!req.userId) throw unauthorized();
  return req.userId;
}
