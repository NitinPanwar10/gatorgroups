import { afterAll, beforeAll, beforeEach, inject } from 'vitest';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { MemoryCache } from '../src/lib/cache.js';
import type { CodePurpose, Mailer } from '../src/lib/mailer.js';
import { Course } from '../src/models/Course.js';

/** Connects to the test database and wipes it before each test. */
export function useTestDb() {
  beforeAll(async () => {
    const uri = inject('mongoUri');
    if (!uri) throw new Error('No test database. Run without SKIP_DB=1.');
    await mongoose.connect(uri, { dbName: 'gatorgroups_test' });
    // Build unique indexes up front so duplicate checks behave like production.
    await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
  });

  beforeEach(async () => {
    const collections = await mongoose.connection.db!.collections();
    await Promise.all(collections.map((c) => c.deleteMany({})));
  });

  afterAll(async () => {
    await mongoose.disconnect();
  });
}

/** Records verification codes instead of emailing them. */
export class TestMailer implements Mailer {
  codes = new Map<string, string>();
  sent: { email: string; code: string; purpose: CodePurpose }[] = [];
  fail = false;
  async sendCode(to: { email: string }, code: string, purpose: CodePurpose) {
    if (this.fail) throw new Error('mail provider down');
    this.codes.set(to.email, code);
    this.sent.push({ email: to.email, code, purpose });
  }
  /** How many emails went to this address. */
  countFor(email: string) {
    return this.sent.filter((m) => m.email === email.toLowerCase()).length;
  }
  codeFor(email: string) {
    const code = this.codes.get(email.toLowerCase());
    if (!code) throw new Error(`no code was sent to ${email}`);
    return code;
  }
}

/** Shared by every app built in tests, so signUp() can read the codes. */
export const testMailer = new TestMailer();

export function makeApp(opts: { requireEmailVerification?: boolean } = {}) {
  const cache = new MemoryCache();
  return { app: createApp({ cache, mailer: testMailer, ...opts }), cache, mailer: testMailer };
}

let counter = 0;

/** Registers a fresh user and returns an authenticated supertest agent wrapper. */
export async function signUp(app: ReturnType<typeof makeApp>['app'], name = 'Test Gator') {
  counter += 1;
  const email = `user${counter}_${Date.now()}@ufl.edu`;
  const reg = await request(app).post('/api/auth/register').send({ name, email, password: 'password123' });
  if (reg.status !== 201) throw new Error(`signUp failed: ${reg.status} ${JSON.stringify(reg.body)}`);
  // Full sign-up: register, then confirm the emailed code to get a token.
  const res = await request(app).post('/api/auth/verify').send({ email, code: testMailer.codeFor(email) });
  if (res.status !== 200) throw new Error(`verify failed: ${res.status} ${JSON.stringify(res.body)}`);
  const token: string = res.body.token;
  const auth = { Authorization: `Bearer ${token}` };
  return {
    token,
    user: res.body.user as { id: string; name: string; email: string },
    get: (url: string) => request(app).get(url).set(auth),
    post: (url: string, body?: object) => request(app).post(url).set(auth).send(body),
    patch: (url: string, body?: object) => request(app).patch(url).set(auth).send(body),
    del: (url: string) => request(app).delete(url).set(auth),
  };
}

export async function makeCourse(code = 'COP5536', title = 'Advanced Data Structures') {
  return Course.create({ code, title, department: 'CISE' });
}

export const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
