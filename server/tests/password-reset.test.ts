import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { User } from '../src/models/User.js';
import { makeApp, signUp, testMailer, useTestDb } from './helpers.js';

useTestDb();

describe('forgot password', () => {
  const { app } = makeApp();

  const forgot = (email: string) => request(app).post('/api/auth/forgot').send({ email });
  const reset = (email: string, code: string, password = 'brand-new-pass') =>
    request(app).post('/api/auth/reset').send({ email, code, password });
  const login = (email: string, password: string) => request(app).post('/api/auth/login').send({ email, password });
  /** Lets the next code be sent without waiting out the 1-minute limit. */
  const skipCooldown = (email: string) =>
    User.updateOne({ email }, { verifyLastSentAt: new Date(Date.now() - 61_000) });

  it('emails a reset code and lets the user set a new password', async () => {
    const me = await signUp(app, 'Forgetful Gator');
    await skipCooldown(me.user.email);

    expect((await forgot(me.user.email)).body).toEqual({ ok: true });
    const last = testMailer.sent.at(-1)!;
    expect(last).toMatchObject({ email: me.user.email, purpose: 'reset' });

    const res = await reset(me.user.email, last.code);
    expect(res.status).toBe(200);
    expect(res.body.token).toEqual(expect.any(String));

    expect((await login(me.user.email, 'brand-new-pass')).status).toBe(200);
    expect((await login(me.user.email, 'password123')).status).toBe(401); // old password is gone
    expect((await reset(me.user.email, last.code)).status).toBe(400); // code works only once
  });

  it("answers the same for unknown emails and doesn't send anything", async () => {
    const before = testMailer.sent.length;
    const res = await forgot('nobody-here@ufl.edu');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(testMailer.sent.length).toBe(before);
  });

  it('sends at most one code a minute, but still answers ok', async () => {
    const me = await signUp(app);
    await skipCooldown(me.user.email);
    await forgot(me.user.email);
    const count = testMailer.countFor(me.user.email);
    expect((await forgot(me.user.email)).status).toBe(200);
    expect(testMailer.countFor(me.user.email)).toBe(count);
  });

  it("doesn't accept a sign-up code as a reset code", async () => {
    await request(app).post('/api/auth/register').send({ name: 'New Gator', email: 'mixup@ufl.edu', password: 'password123' });
    const signupCode = testMailer.codeFor('mixup@ufl.edu');
    expect((await reset('mixup@ufl.edu', signupCode)).status).toBe(400);
  });

  it('also verifies an unverified account, since the code proves the inbox', async () => {
    await request(app).post('/api/auth/register').send({ name: 'Never Verified', email: 'unverified@ufl.edu', password: 'password123' });
    await skipCooldown('unverified@ufl.edu');
    await forgot('unverified@ufl.edu');
    const res = await reset('unverified@ufl.edu', testMailer.codeFor('unverified@ufl.edu'));
    expect(res.status).toBe(200);
    expect((await User.findOne({ email: 'unverified@ufl.edu' }))?.emailVerified).toBe(true);
    expect((await login('unverified@ufl.edu', 'brand-new-pass')).status).toBe(200);
  });

  it('rejects wrong codes, short passwords, and stops after 5 wrong guesses', async () => {
    const me = await signUp(app);
    await skipCooldown(me.user.email);
    await forgot(me.user.email);
    const code = testMailer.codeFor(me.user.email);
    const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, '0');

    const short = await reset(me.user.email, code, '123');
    expect(short.status).toBe(400);
    expect(short.body.details.password).toBeDefined();

    for (let i = 0; i < 4; i++) expect((await reset(me.user.email, wrong)).status).toBe(400);
    expect((await reset(me.user.email, wrong)).status).toBe(429);
    expect((await reset(me.user.email, code)).status).toBe(429); // even the right code is dead now
    expect((await login(me.user.email, 'password123')).status).toBe(200); // password unchanged
  });
});
