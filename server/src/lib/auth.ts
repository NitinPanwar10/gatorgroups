import jwt from 'jsonwebtoken';
import { config } from '../config.js';

export interface TokenPayload {
  sub: string; // user id
}

export function signToken(userId: string): string {
  return jwt.sign({ sub: userId } satisfies TokenPayload, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn,
  } as jwt.SignOptions);
}

/** Returns the user id, or null if the token is missing, expired or forged. */
export function verifyToken(token: string | undefined | null): string | null {
  if (!token) return null;
  try {
    const payload = jwt.verify(token, config.jwtSecret) as TokenPayload;
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch {
    return null;
  }
}

export function isAllowedEmail(email: string): boolean {
  const domain = email.toLowerCase().split('@')[1];
  if (!domain) return false;
  // Allow subdomains too, e.g. "cise.ufl.edu".
  return config.allowedEmailDomains.some((d) => domain === d || domain.endsWith(`.${d}`));
}

/** "cop 5536", "COP-5536" and "cop5536" all become "COP5536". */
export function normalizeCourseCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** "COP5536" -> "COP 5536" for display. */
export function displayCourseCode(code: string): string {
  const m = code.match(/^([A-Z]{3})(\d{4}[A-Z]?)$/);
  return m ? `${m[1]} ${m[2]}` : code;
}

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
