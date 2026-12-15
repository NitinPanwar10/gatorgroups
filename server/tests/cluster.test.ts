import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { createApp } from '../src/app.js';
import { MemoryCache } from '../src/lib/cache.js';
import { createSocketServer } from '../src/socket.js';
import { inHours, makeCourse, signUp, testMailer, useTestDb } from './helpers.js';

/**
 * Two server instances sharing one Redis, like two containers behind a load balancer.
 * Proves that chat, presence and "kick from room" work across instances.
 * Runs when TEST_REDIS_URL is set (CI sets it).
 */
const redisUrl = process.env.TEST_REDIS_URL;

useTestDb();

function startInstance(instanceId: string) {
  const realtime: { io?: ReturnType<typeof createSocketServer>['io'] } = {};
  const app = createApp({ cache: new MemoryCache(), realtime, mailer: testMailer });
  const server = http.createServer(app);
  const sockets = createSocketServer(server, { redisUrl, instanceId });
  realtime.io = sockets.io;
  return { app, server, sockets, url: '' };
}

describe.runIf(!!redisUrl)('two instances sharing Redis', () => {
  let a: ReturnType<typeof startInstance>;
  let b: ReturnType<typeof startInstance>;
  const clients: Socket[] = [];

  beforeAll(async () => {
    a = startInstance('test-a');
    b = startInstance('test-b');
    for (const inst of [a, b]) {
      await new Promise<void>((resolve) => inst.server.listen(0, resolve));
      inst.url = `http://localhost:${(inst.server.address() as AddressInfo).port}`;
      await inst.sockets.ready;
    }
  });

  afterAll(async () => {
    clients.forEach((c) => c.disconnect());
    // Let the "user went offline" presence updates cross between instances first.
    await new Promise((r) => setTimeout(r, 300));
    await Promise.all([a, b].map((inst) => inst.sockets.close()));
    await Promise.all([a, b].map((inst) => new Promise((resolve) => inst.server.close(resolve))));
  });

  const client = (url: string, token: string) =>
    new Promise<Socket>((resolve, reject) => {
      const s = connect(url, { auth: { token }, transports: ['websocket'], reconnection: false });
      clients.push(s);
      s.on('connect', () => resolve(s));
      s.on('connect_error', reject);
    });

  const next = <T>(s: Socket, event: string, match: (p: T) => boolean = () => true) =>
    new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`timed out waiting for ${event}`)), 5000);
      const handler = (p: T) => {
        if (!match(p)) return;
        clearTimeout(t);
        s.off(event, handler);
        resolve(p);
      };
      s.on(event, handler);
    });

  it('delivers a message from a user on instance A to a user on instance B', async () => {
    await makeCourse();
    const alice = await signUp(a.app, 'Alice');
    const bob = await signUp(a.app, 'Bob');
    const { body } = await alice.post('/api/courses/COP5536/groups', {
      title: 'Cross-instance',
      meetingTime: inHours(4),
      location: 'Library West',
    });
    const groupId: string = body.group.id;
    await bob.post(`/api/groups/${groupId}/join`);

    const onA = await client(a.url, alice.token);
    const onB = await client(b.url, bob.token);

    const joinA = await onA.emitWithAck('group:join', { groupId });
    const presenceOnA = next<{ online: { name: string }[] }>(onA, 'presence', (p) => p.online.length === 2);
    const joinB = await onB.emitWithAck('group:join', { groupId });
    expect([joinA.instance, joinB.instance]).toEqual(['test-a', 'test-b']);

    // Presence is computed across both instances.
    expect((await presenceOnA).online.map((u) => u.name).sort()).toEqual(['Alice', 'Bob']);

    // A -> B and B -> A.
    const gotOnB = next<{ body: string }>(onB, 'message:new');
    await onA.emitWithAck('message:send', { groupId, body: 'hello from A' });
    expect((await gotOnB).body).toBe('hello from A');

    const gotOnA = next<{ body: string }>(onA, 'message:new', (m) => m.body === 'hello from B');
    await onB.emitWithAck('message:send', { groupId, body: 'hello from B' });
    expect((await gotOnA).body).toBe('hello from B');

    // Bob leaves through instance A's REST API; his socket lives on instance B
    // and must still be removed from the room.
    await bob.post(`/api/groups/${groupId}/leave`);
    await new Promise((r) => setTimeout(r, 100));
    const res = await onB.emitWithAck('message:send', { groupId, body: 'am I still in?' });
    expect(res).toMatchObject({ ok: false });
  });
});
