import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { User, publicUser } from '../models/User.js';
import { isAllowedEmail, signToken } from '../lib/auth.js';
import { badRequest, conflict, notFound, unauthorized } from '../lib/errors.js';
import { parse } from '../middleware/validate.js';
import { requireAuth, uid } from '../middleware/auth.js';
import { config } from '../config.js';

const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8).max(100),
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(100),
});

const profileSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  major: z.string().trim().max(80).optional(),
});

// Compared against when the email doesn't exist, so a failed login takes the same
// time either way and doesn't reveal which emails are registered.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);
const BCRYPT_ROUNDS = config.isTest ? 4 : 12;

export function authRouter() {
  const r = Router();

  r.post('/register', async (req, res) => {
    const body = parse(registerSchema, req.body);
    if (!isAllowedEmail(body.email)) {
      throw badRequest(`Use your ${config.allowedEmailDomains.map((d) => '@' + d).join(' or ')} email`);
    }
    if (await User.exists({ email: body.email })) throw conflict('An account with that email already exists');

    const passwordHash = await bcrypt.hash(body.password, BCRYPT_ROUNDS);
    const user = await User.create({ name: body.name, email: body.email, passwordHash });
    res.status(201).json({ token: signToken(user.id), user: publicUser(user) });
  });

  r.post('/login', async (req, res) => {
    const body = parse(loginSchema, req.body);
    const user = await User.findOne({ email: body.email }).select('+passwordHash');
    const ok = await bcrypt.compare(body.password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok) throw unauthorized('Wrong email or password');
    res.json({ token: signToken(user.id), user: publicUser(user) });
  });

  r.get('/me', requireAuth, async (req, res) => {
    const user = await User.findById(uid(req));
    if (!user) throw notFound('User not found');
    res.json({ user: publicUser(user) });
  });

  r.patch('/me', requireAuth, async (req, res) => {
    const body = parse(profileSchema, req.body);
    const user = await User.findByIdAndUpdate(uid(req), body, { new: true, runValidators: true });
    if (!user) throw notFound('User not found');
    res.json({ user: publicUser(user) });
  });

  return r;
}
