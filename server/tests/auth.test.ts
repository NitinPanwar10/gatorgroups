import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { User } from '../src/models/User.js';
import { makeApp, signUp, testMailer, useTestDb } from './helpers.js';

useTestDb();

const register = (app: ReturnType<typeof makeApp>['app'], email: string, extra: object = {}) =>
  request(app)
    .post('/api/auth/register')
    .send({ name: 'Albert Gator', email, password: 'password123', ...extra });

const verify = (app: ReturnType<typeof makeApp>['app'], email: string, code: string) =>
  request(app).post('/api/auth/verify').send({ email, code });

/** A code that is guaranteed not to be the real one. */
const wrongCode = (real: string) => String((Number(real) + 1) % 1_000_000).padStart(6, '0');

describe('registration and email verification', () => {
  const { app } = makeApp();

  it('registers without logging in, and emails a 6-digit code', async () => {
    const res = await register(app, 'Albert@UFL.edu');
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ needsVerification: true, email: 'albert@ufl.edu', emailSent: true });
    expect(res.body.token).toBeUndefined();
    expect(testMailer.codeFor('albert@ufl.edu')).toMatch(/^\d{6}$/);
  });

  it('never stores the code in plain text', async () => {
    await register(app, 'hashcheck@ufl.edu');
    const code = testMailer.codeFor('hashcheck@ufl.edu');
    const raw = await User.findOne({ email: 'hashcheck@ufl.edu' }).select('+verifyCodeHash').lean();
    expect(raw?.verifyCodeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(raw)).not.toContain(code);
  });

  it('logs in after the right code, and the code only works once', async () => {
    await register(app, 'right@ufl.edu');
    const code = testMailer.codeFor('right@ufl.edu');

    expect((await verify(app, 'right@ufl.edu', wrongCode(code))).status).toBe(400);
    const ok = await verify(app, 'right@ufl.edu', code);
    expect(ok.status).toBe(200);
    expect(ok.body.token).toEqual(expect.any(String));
    expect(JSON.stringify(ok.body)).not.toContain('passwordHash');

    expect((await verify(app, 'right@ufl.edu', code)).status).toBe(400); // already verified
    const login = await request(app).post('/api/auth/login').send({ email: 'right@ufl.edu', password: 'password123' });
    expect(login.status).toBe(200);
  });

  it('kills the code after 5 wrong guesses, even if the 6th guess is right', async () => {
    await register(app, 'guesser@ufl.edu');
    const code = testMailer.codeFor('guesser@ufl.edu');
    const bad = wrongCode(code);
    for (let i = 0; i < 4; i++) expect((await verify(app, 'guesser@ufl.edu', bad)).status).toBe(400);
    const fifth = await verify(app, 'guesser@ufl.edu', bad);
    expect(fifth.status).toBe(429);
    expect(fifth.body.code).toBe('TOO_MANY_ATTEMPTS');
    expect((await verify(app, 'guesser@ufl.edu', code)).status).toBe(429);
  });

  it('rejects expired codes', async () => {
    await register(app, 'late@ufl.edu');
    const code = testMailer.codeFor('late@ufl.edu');
    await User.updateOne({ email: 'late@ufl.edu' }, { verifyCodeExpires: new Date(Date.now() - 1000) });
    const res = await verify(app, 'late@ufl.edu', code);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/expired/);
  });

  it('limits resends to one a minute, and a new code replaces the old one', async () => {
    await register(app, 'resend@ufl.edu');
    const first = testMailer.codeFor('resend@ufl.edu');

    const tooSoon = await request(app).post('/api/auth/resend').send({ email: 'resend@ufl.edu' });
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.body.details.retryAfterSec).toBeGreaterThan(0);

    await User.updateOne({ email: 'resend@ufl.edu' }, { verifyLastSentAt: new Date(Date.now() - 61_000) });
    expect((await request(app).post('/api/auth/resend').send({ email: 'resend@ufl.edu' })).status).toBe(200);
    const second = testMailer.codeFor('resend@ufl.edu');
    if (second !== first) expect((await verify(app, 'resend@ufl.edu', first)).status).toBe(400);
    expect((await verify(app, 'resend@ufl.edu', second)).status).toBe(200);
  });

  it("doesn't reveal whether an email is registered through resend", async () => {
    const unknown = await request(app).post('/api/auth/resend').send({ email: 'nobody@ufl.edu' });
    expect(unknown.status).toBe(200);
    expect(unknown.body).toEqual({ ok: true });
  });

  it('tells an unverified user with the right password to confirm their email', async () => {
    await register(app, 'pending@ufl.edu');
    const res = await request(app).post('/api/auth/login').send({ email: 'pending@ufl.edu', password: 'password123' });
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ code: 'EMAIL_NOT_VERIFIED', details: { email: 'pending@ufl.edu' } });
    expect(res.body.token).toBeUndefined();

    // A wrong password still gets the generic error, so this can't be probed.
    const wrong = await request(app).post('/api/auth/login').send({ email: 'pending@ufl.edu', password: 'nope-nope' });
    expect(wrong.status).toBe(401);
  });

  it('lets the real owner re-register an unverified email, but not a verified one', async () => {
    await register(app, 'claimed@ufl.edu', { name: 'Someone Else' });
    const again = await register(app, 'claimed@ufl.edu', { name: 'Real Owner' });
    expect(again.status).toBe(201);

    await User.updateOne({ email: 'claimed@ufl.edu' }, { verifyLastSentAt: new Date(Date.now() - 61_000) });
    await request(app).post('/api/auth/resend').send({ email: 'claimed@ufl.edu' });
    const ok = await verify(app, 'claimed@ufl.edu', testMailer.codeFor('claimed@ufl.edu'));
    expect(ok.body.user.name).toBe('Real Owner');

    expect((await register(app, 'claimed@ufl.edu')).status).toBe(409);
  });

  it('still creates the account when the email provider is down, and reports it', async () => {
    testMailer.fail = true;
    try {
      const res = await register(app, 'outage@ufl.edu');
      expect(res.status).toBe(201);
      expect(res.body.emailSent).toBe(false);
    } finally {
      testMailer.fail = false;
    }
    // No cooldown after a failed send, so the user can retry straight away.
    expect((await request(app).post('/api/auth/resend').send({ email: 'outage@ufl.edu' })).status).toBe(200);
  });

  it('can be switched off: then registering logs in directly', async () => {
    const { app: open } = makeApp({ requireEmailVerification: false });
    const res = await register(open, 'open@ufl.edu');
    expect(res.status).toBe(201);
    expect(res.body.token).toEqual(expect.any(String));
  });
});

describe('auth rules', () => {
  const { app } = makeApp();

  it('accepts UF subdomains', async () => {
    expect((await register(app, 'someone@cise.ufl.edu')).status).toBe(201);
  });

  it('rejects non-UF emails, including look-alike domains', async () => {
    for (const email of ['someone@gmail.com', 'someone@fakeufl.edu', 'someone@ufl.edu.evil.com']) {
      expect((await register(app, email)).status, email).toBe(400);
    }
  });

  it('rejects short passwords', async () => {
    const short = await register(app, 'short@ufl.edu', { password: '123' });
    expect(short.status).toBe(400);
    expect(short.body.details.password).toBeDefined();
  });

  it('gives the same error for a wrong password and an unknown email', async () => {
    await signUp(app, 'Log In');
    const unknown = await request(app).post('/api/auth/login').send({ email: 'ghost@ufl.edu', password: 'nope-nope' });
    expect(unknown.status).toBe(401);
    expect(unknown.body.error).toBe('Wrong email or password');
  });

  it('protects routes and returns the current user', async () => {
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    expect((await request(app).get('/api/auth/me').set('Authorization', 'Bearer forged')).status).toBe(401);

    const me = await signUp(app, 'Me Myself');
    const res = await me.get('/api/auth/me');
    expect(res.status).toBe(200);
    expect(res.body.user.name).toBe('Me Myself');

    const updated = await me.patch('/api/auth/me', { major: 'Computer Science' });
    expect(updated.body.user.major).toBe('Computer Science');
  });
});
