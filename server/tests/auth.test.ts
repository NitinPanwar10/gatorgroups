import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { makeApp, signUp, useTestDb } from './helpers.js';

useTestDb();

describe('auth', () => {
  const { app } = makeApp();

  it('registers a UF student and returns a token without the password hash', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Albert Gator', email: 'Albert@UFL.edu', password: 'password123' });
    expect(res.status).toBe(201);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.user).toMatchObject({ name: 'Albert Gator', email: 'albert@ufl.edu' });
    expect(JSON.stringify(res.body)).not.toContain('passwordHash');
  });

  it('accepts UF subdomains', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Cise Gator', email: 'someone@cise.ufl.edu', password: 'password123' });
    expect(res.status).toBe(201);
  });

  it('rejects non-UF emails, including look-alike domains', async () => {
    for (const email of ['someone@gmail.com', 'someone@fakeufl.edu', 'someone@ufl.edu.evil.com']) {
      const res = await request(app).post('/api/auth/register').send({ name: 'Nope', email, password: 'password123' });
      expect(res.status, email).toBe(400);
    }
  });

  it('rejects short passwords and duplicate emails', async () => {
    const short = await request(app).post('/api/auth/register').send({ name: 'A B', email: 'a@ufl.edu', password: '123' });
    expect(short.status).toBe(400);
    expect(short.body.details.password).toBeDefined();

    await request(app).post('/api/auth/register').send({ name: 'A B', email: 'dup@ufl.edu', password: 'password123' });
    const dup = await request(app).post('/api/auth/register').send({ name: 'A B', email: 'DUP@ufl.edu', password: 'password123' });
    expect(dup.status).toBe(409);
  });

  it('logs in with the right password only, with the same error for unknown emails', async () => {
    await request(app).post('/api/auth/register').send({ name: 'Log In', email: 'login@ufl.edu', password: 'password123' });

    const ok = await request(app).post('/api/auth/login').send({ email: 'login@ufl.edu', password: 'password123' });
    expect(ok.status).toBe(200);
    expect(ok.body.token).toEqual(expect.any(String));

    const wrong = await request(app).post('/api/auth/login').send({ email: 'login@ufl.edu', password: 'nope-nope' });
    const unknown = await request(app).post('/api/auth/login').send({ email: 'ghost@ufl.edu', password: 'nope-nope' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error).toBe(unknown.body.error);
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
