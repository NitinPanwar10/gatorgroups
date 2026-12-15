import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { User, publicUser } from '../models/User.js';
import { isAllowedEmail, signToken } from '../lib/auth.js';
import { HttpError, badRequest, conflict, notFound, tooManyRequests, unauthorized } from '../lib/errors.js';
import { parse } from '../middleware/validate.js';
import { requireAuth, uid } from '../middleware/auth.js';
import { config } from '../config.js';
import type { Mailer } from '../lib/mailer.js';
import { checkCode, issueCode } from '../lib/verification.js';

const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8).max(100),
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(100),
});

const verifySchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit code'),
});

const resendSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
});

const forgotSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
});

const resetSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit code'),
  password: z.string().min(8).max(100),
});

const profileSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  major: z.string().trim().max(80).optional(),
});

// Compared against when the email doesn't exist, so a failed login takes the same
// time either way and doesn't reveal which emails are registered.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);
const BCRYPT_ROUNDS = config.isTest ? 4 : 12;

export interface AuthOptions {
  mailer: Mailer;
  requireEmailVerification: boolean;
}

export function authRouter({ mailer, requireEmailVerification }: AuthOptions) {
  const r = Router();

  /**
   * With verification on, registering does NOT log you in: it emails a code,
   * and POST /verify returns the token once the code is right.
   */
  r.post('/register', async (req, res) => {
    const body = parse(registerSchema, req.body);
    if (!isAllowedEmail(body.email)) {
      throw badRequest(`Use your ${config.allowedEmailDomains.map((d) => '@' + d).join(' or ')} email`);
    }
    const passwordHash = await bcrypt.hash(body.password, BCRYPT_ROUNDS);
    const existing = await User.findOne({ email: body.email });

    if (existing?.emailVerified || (existing && !requireEmailVerification)) {
      throw conflict('An account with that email already exists');
    }

    // An unverified account nobody has proven they own: let the real owner
    // register again (new name/password) instead of being locked out.
    const user = existing
      ? Object.assign(existing, { name: body.name, passwordHash })
      : new User({ name: body.name, email: body.email, passwordHash, emailVerified: !requireEmailVerification });
    await user.save();

    if (!requireEmailVerification) {
      return res.status(201).json({ token: signToken(user.id), user: publicUser(user) });
    }
    const result = await issueCode(user.id, mailer);
    res.status(201).json({
      needsVerification: true,
      email: user.email,
      emailSent: result.sent,
      retryAfterSec: !result.sent && result.reason === 'cooldown' ? result.retryAfterSec : undefined,
    });
  });

  r.post('/verify', async (req, res) => {
    const { email, code } = parse(verifySchema, req.body);
    const user = await User.findOne({ email });
    // Same message whether or not the account exists.
    if (!user) throw badRequest('That code is not right');
    if (user.emailVerified) throw badRequest('This email is already verified. Log in instead.', undefined);

    const result = await checkCode(user.id, code);
    switch (result) {
      case 'ok': {
        const fresh = await User.findById(user.id);
        return res.json({ token: signToken(user.id), user: publicUser(fresh!) });
      }
      case 'wrong':
        throw badRequest('That code is not right');
      case 'expired':
        throw badRequest('That code has expired. Send a new one.', undefined);
      case 'too_many_attempts':
        throw new HttpError(429, 'Too many wrong tries. Send a new code.', undefined, 'TOO_MANY_ATTEMPTS');
      case 'no_code':
        throw badRequest('Send a new code first.');
    }
  });

  // Always answers the same way for unknown or already-verified emails,
  // so this endpoint can't be used to find out who has an account.
  r.post('/resend', async (req, res) => {
    const { email } = parse(resendSchema, req.body);
    const user = await User.findOne({ email });
    if (!user || user.emailVerified) return res.json({ ok: true });

    const result = await issueCode(user.id, mailer);
    if (!result.sent && result.reason === 'cooldown') {
      throw tooManyRequests(`Wait ${result.retryAfterSec}s before asking for another code`, {
        retryAfterSec: result.retryAfterSec,
      });
    }
    if (!result.sent) throw new HttpError(502, "We couldn't send the email right now. Try again in a minute.");
    res.json({ ok: true });
  });

  /**
   * Forgot password, step 1: email a reset code.
   * Always answers { ok: true }, for unknown emails and within the 1-minute
   * resend limit too, so it can't be used to find out who has an account.
   */
  r.post('/forgot', async (req, res) => {
    const { email } = parse(forgotSchema, req.body);
    const user = await User.findOne({ email });
    if (user) await issueCode(user.id, mailer, 'reset');
    res.json({ ok: true });
  });

  /**
   * Forgot password, step 2: the code plus a new password. Logs the user in.
   * Works for unverified accounts too: reading the code proves the inbox is theirs.
   */
  r.post('/reset', async (req, res) => {
    const { email, code, password } = parse(resetSchema, req.body);
    const user = await User.findOne({ email });
    if (!user) throw badRequest('That code is not right');

    const result = await checkCode(user.id, code, 'reset');
    switch (result) {
      case 'ok':
        break;
      case 'wrong':
        throw badRequest('That code is not right');
      case 'expired':
        throw badRequest('That code has expired. Send a new one.');
      case 'too_many_attempts':
        throw new HttpError(429, 'Too many wrong tries. Send a new code.', undefined, 'TOO_MANY_ATTEMPTS');
      case 'no_code':
        throw badRequest('That code is not right. Send a new one.');
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    await User.updateOne({ _id: user._id }, { $set: { passwordHash } });
    const fresh = await User.findById(user.id);
    res.json({ token: signToken(user.id), user: publicUser(fresh!) });
  });

  r.post('/login', async (req, res) => {
    const body = parse(loginSchema, req.body);
    const user = await User.findOne({ email: body.email }).select('+passwordHash');
    const ok = await bcrypt.compare(body.password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok) throw unauthorized('Wrong email or password');

    // Right password, but the email was never confirmed: send a code (if one
    // wasn't just sent) and tell the client to show the code screen.
    if (requireEmailVerification && !user.emailVerified) {
      await issueCode(user.id, mailer);
      throw new HttpError(403, 'Confirm your UF email first. We sent you a code.', { email: user.email }, 'EMAIL_NOT_VERIFIED');
    }
    res.json({ token: signToken(user.id), user: publicUser(user) });
  });

  r.get('/me', requireAuth, async (req, res) => {
    const user = await User.findById(uid(req));
    if (!user) throw notFound('User not found');
    res.json({ user: publicUser(user) });
  });

  r.patch('/me', requireAuth, async (req, res) => {
    const body = parse(profileSchema, req.body);
    const user = await User.findByIdAndUpdate(uid(req), body, { returnDocument: 'after', runValidators: true });
    if (!user) throw notFound('User not found');
    res.json({ user: publicUser(user) });
  });

  return r;
}
