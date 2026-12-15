import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { createApp } from '../src/app.js';
import { MemoryCache } from '../src/lib/cache.js';
import { createSocketServer } from '../src/socket.js';
import { Message } from '../src/models/Message.js';
import { inHours, makeCourse, signUp, testMailer, useTestDb } from './helpers.js';

useTestDb();

/** Spins up the real HTTP + Socket.io server on a random port. */
const realtime: { io?: ReturnType<typeof createSocketServer>['io'] } = {};
const app = createApp({ cache: new MemoryCache(), realtime, mailer: testMailer });
const server = http.createServer(app);
const sockets = createSocketServer(server);
realtime.io = sockets.io;
let base = '';
const clients: Socket[] = [];

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, resolve));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  clients.forEach((c) => c.disconnect());
  await sockets.close();
  await new Promise((resolve) => server.close(resolve));
});

function client(token?: string): Promise<Socket> {
  const s = connect(base, { auth: { token }, transports: ['websocket'], reconnection: false });
  clients.push(s);
  return new Promise((resolve, reject) => {
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
}

const emit = <T = { ok: boolean; error?: string }>(s: Socket, event: string, payload: object) =>
  s.emitWithAck(event, payload) as Promise<T>;

const next = <T>(s: Socket, event: string, match: (p: T) => boolean = () => true) =>
  new Promise<T>((resolve) => {
    const handler = (p: T) => {
      if (match(p)) {
        s.off(event, handler);
        resolve(p);
      }
    };
    s.on(event, handler);
  });

describe('real-time chat', () => {
  it('rejects connections without a valid token', async () => {
    await expect(client()).rejects.toThrow('unauthorized');
    await expect(client('forged')).rejects.toThrow('unauthorized');
  });

  it('delivers messages to members in the room, saves them, and blocks outsiders', async () => {
    await makeCourse();
    const alice = await signUp(app, 'Alice');
    const bob = await signUp(app, 'Bob');
    const eve = await signUp(app, 'Eve');
    const { body } = await alice.post('/api/courses/COP5536/groups', {
      title: 'Heaps',
      meetingTime: inHours(5),
      location: 'Library West',
    });
    const groupId: string = body.group.id;
    await bob.post(`/api/groups/${groupId}/join`);

    const [a, b, e] = await Promise.all([client(alice.token), client(bob.token), client(eve.token)]);

    expect(await emit(e, 'group:join', { groupId })).toMatchObject({ ok: false });
    expect(await emit(e, 'group:join', { groupId: 'garbage' })).toMatchObject({ ok: false });

    expect(await emit(a, 'group:join', { groupId })).toMatchObject({ ok: true });
    const presence = next<{ online: { name: string }[] }>(a, 'presence', (p) => p.online.length === 2);
    expect(await emit(b, 'group:join', { groupId })).toMatchObject({ ok: true });
    expect((await presence).online.map((u) => u.name).sort()).toEqual(['Alice', 'Bob']);

    const received = next<{ body: string; sender: { name: string } }>(b, 'message:new');
    const ack = await emit<{ ok: boolean; message: { body: string } }>(a, 'message:send', { groupId, body: '  hello bob  ' });
    expect(ack.ok).toBe(true);
    expect(await received).toMatchObject({ body: 'hello bob', sender: { name: 'Alice' } });
    expect(await Message.countDocuments({ group: groupId })).toBe(1);

    // Eve never joined the room, so she can't post into it.
    expect(await emit(e, 'message:send', { groupId, body: 'let me in' })).toMatchObject({ ok: false });
    expect(await emit(a, 'message:send', { groupId, body: '   ' })).toMatchObject({ ok: false });

    // After Bob leaves through the API, his socket is removed from the room.
    await bob.post(`/api/groups/${groupId}/leave`);
    expect(await emit(b, 'message:send', { groupId, body: 'still here?' })).toMatchObject({ ok: false });
  });

  it('rate-limits message floods', async () => {
    await makeCourse('COT5405', 'Analysis of Algorithms');
    const alice = await signUp(app);
    const { body } = await alice.post('/api/courses/COT5405/groups', {
      title: 'Flows',
      meetingTime: inHours(5),
      location: 'CSE E404',
    });
    const groupId: string = body.group.id;
    const a = await client(alice.token);
    await emit(a, 'group:join', { groupId });

    const results = [];
    for (let i = 0; i < 12; i++) results.push(await emit(a, 'message:send', { groupId, body: `spam ${i}` }));
    expect(results.filter((r) => r.ok)).toHaveLength(10);
    expect(results.at(-1)).toMatchObject({ ok: false, error: 'Slow down a little' });
  });
});
