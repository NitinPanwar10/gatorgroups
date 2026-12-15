import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { User } from '../models/User.js';
import { config } from '../config.js';
import { logger } from './logger.js';
import type { CodePurpose, Mailer } from './mailer.js';

/**
 * One-time email codes, used both to confirm a UF email and to reset a password.
 *
 * - 6 random digits from a cryptographic RNG.
 * - Stored only as an HMAC (keyed with JWT_SECRET), never in plain text, so a
 *   database leak doesn't reveal live codes.
 * - Expire after 15 minutes; 5 wrong guesses and the code is dead (a new one must be sent).
 * - A new code can be sent at most once a minute per account.
 */
export const CODE_TTL_MS = 15 * 60_000;
export const MAX_ATTEMPTS = 5;
export const RESEND_COOLDOWN_MS = 60_000;

const hash = (email: string, code: string) =>
  createHmac('sha256', config.jwtSecret).update(`${email.toLowerCase()}:${code}`).digest('hex');

export type IssueResult = { sent: true } | { sent: false; reason: 'cooldown'; retryAfterSec: number } | { sent: false; reason: 'send_failed' };

/**
 * Creates a fresh code for the user and emails it, unless one was sent less than a minute ago.
 * A new code replaces any pending one, whatever it was for.
 */
export async function issueCode(userId: string, mailer: Mailer, purpose: CodePurpose = 'verify'): Promise<IssueResult> {
  const user = await User.findById(userId).select('+verifyLastSentAt name email');
  if (!user) throw new Error('user not found');

  const since = user.verifyLastSentAt ? Date.now() - user.verifyLastSentAt.getTime() : Infinity;
  if (since < RESEND_COOLDOWN_MS) {
    return { sent: false, reason: 'cooldown', retryAfterSec: Math.ceil((RESEND_COOLDOWN_MS - since) / 1000) };
  }

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  user.verifyCodeHash = hash(user.email, code);
  user.verifyCodePurpose = purpose;
  user.verifyCodeExpires = new Date(Date.now() + CODE_TTL_MS);
  user.verifyAttempts = 0;
  user.verifyLastSentAt = new Date();
  await user.save();

  try {
    await mailer.sendCode({ email: user.email, name: user.name }, code, purpose);
    return { sent: true };
  } catch (err) {
    logger.error({ err, userId }, 'sending verification email failed');
    // Let them retry right away instead of waiting out the cooldown.
    await User.updateOne({ _id: user._id }, { $unset: { verifyLastSentAt: 1 } });
    return { sent: false, reason: 'send_failed' };
  }
}

export type CheckResult = 'ok' | 'wrong' | 'expired' | 'too_many_attempts' | 'no_code';

/**
 * Checks a submitted code. Counts every wrong guess. A code only works for the
 * purpose it was sent for, so a sign-up code can't be used to reset a password.
 * Success also marks the email verified: either way, the person proved they read that inbox.
 */
export async function checkCode(userId: string, code: string, purpose: CodePurpose = 'verify'): Promise<CheckResult> {
  const user = await User.findById(userId).select('+verifyCodeHash +verifyCodeExpires +verifyAttempts +verifyCodePurpose email');
  if (!user?.verifyCodeHash || !user.verifyCodeExpires) return 'no_code';
  if ((user.verifyCodePurpose ?? 'verify') !== purpose) return 'no_code';
  if ((user.verifyAttempts ?? 0) >= MAX_ATTEMPTS) return 'too_many_attempts';
  if (user.verifyCodeExpires.getTime() < Date.now()) return 'expired';

  const expected = Buffer.from(user.verifyCodeHash, 'hex');
  const actual = Buffer.from(hash(user.email, code), 'hex');
  // Constant-time comparison: response time doesn't leak how close a guess was.
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    await User.updateOne({ _id: user._id }, { $inc: { verifyAttempts: 1 } });
    return (user.verifyAttempts ?? 0) + 1 >= MAX_ATTEMPTS ? 'too_many_attempts' : 'wrong';
  }

  await User.updateOne(
    { _id: user._id },
    {
      $set: { emailVerified: true },
      $unset: { verifyCodeHash: 1, verifyCodePurpose: 1, verifyCodeExpires: 1, verifyAttempts: 1, verifyLastSentAt: 1 },
    },
  );
  return 'ok';
}
