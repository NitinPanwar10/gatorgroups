import { afterAll, beforeAll, beforeEach, inject } from 'vitest';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { MemoryCache } from '../src/lib/cache.js';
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

export function makeApp() {
  const cache = new MemoryCache();
  return { app: createApp({ cache }), cache };
}

let counter = 0;

/** Registers a fresh user and returns an authenticated supertest agent wrapper. */
export async function signUp(app: ReturnType<typeof makeApp>['app'], name = 'Test Gator') {
  counter += 1;
  const email = `user${counter}_${Date.now()}@ufl.edu`;
  const res = await request(app).post('/api/auth/register').send({ name, email, password: 'password123' });
  if (res.status !== 201) throw new Error(`signUp failed: ${res.status} ${JSON.stringify(res.body)}`);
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
