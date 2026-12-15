/**
 * Chat load test.
 *
 * Creates USERS test students split into study groups of GROUP_SIZE, opens one
 * WebSocket per student, and has every student send a message every INTERVAL ms
 * for DURATION seconds. It measures:
 *
 *   - delivery latency: time from "send" until each other group member receives it
 *   - ack latency:      time from "send" until the server confirms it was saved
 *   - delivery ratio:   messages received / messages that should have been received
 *   - how connections spread across server instances, and how many deliveries
 *     crossed instances through Redis
 *
 * Settings come from environment variables (npm passes them through reliably):
 *   TARGET=http://localhost:4000   comma-separate several URLs to split users across them
 *   USERS=1000  GROUP_SIZE=10  DURATION=60 (s)  INTERVAL=3000 (ms)  RAMP_UP=20 (s)  KEEP=1 (keep test data)
 *
 * Run it from the project root:  USERS=1000 npm run loadtest
 * It writes straight to MongoDB to create the test users, so it must use the same
 * MONGO_URL and JWT_SECRET as the server (both come from server/.env).
 */
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import mongoose, { Types } from 'mongoose';
import { io, type Socket } from 'socket.io-client';
import { config } from '../src/config.js';
import { signToken } from '../src/lib/auth.js';
import { Course } from '../src/models/Course.js';
import { User } from '../src/models/User.js';
import { Group } from '../src/models/Group.js';
import { Message } from '../src/models/Message.js';

const env = (k: string, d: number) => (process.env[k] ? Number(process.env[k]) : d);
const opts = {
  targets: (process.env.TARGET ?? `http://localhost:${config.port}`).split(',').map((s) => s.trim()),
  users: env('USERS', 1000),
  groupSize: env('GROUP_SIZE', 10),
  durationS: env('DURATION', 60),
  intervalMs: env('INTERVAL', 3000),
  rampUpS: env('RAMP_UP', 20),
  keep: process.env.KEEP === '1',
};

const COURSE_CODE = 'LDT0001';
const EMAIL = (i: number) => `loadtest-${i}@ufl.edu`;
const PREFIX = 'lt|';
/** Set when the test ends, so our own disconnects aren't counted as drops. */
let finished = false;

interface VUser {
  idx: number;
  id: string;
  token: string;
  groupId: string;
  socket?: Socket;
  instance?: string;
  joined: boolean;
  seq: number;
  timers: NodeJS.Timeout[];
}

const stats = {
  connectMs: [] as number[],
  connectFailed: 0,
  joinFailed: 0,
  disconnects: 0,
  sent: 0,
  ackOk: 0,
  ackFailed: new Map<string, number>(),
  ackMs: [] as number[],
  expectedDeliveries: 0,
  delivered: 0,
  crossInstance: 0,
  deliveryMs: [] as number[],
};

function percentile(values: number[], p: number) {
  if (!values.length) return NaN;
  const sorted = Float64Array.from(values).sort();
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;
}

const fmt = (n: number) => (Number.isFinite(n) ? n.toFixed(1) : '–');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function checkFileLimit() {
  try {
    const limit = Number(execSync('ulimit -n', { shell: '/bin/bash' }).toString().trim());
    if (Number.isFinite(limit) && limit < opts.users + 200) {
      console.error(
        `\nYour open-file limit is ${limit}, but ${opts.users} sockets need more.\n` +
          `Run "ulimit -n 10240" in this terminal AND in the server's terminal, then try again.\n`,
      );
      process.exit(1);
    }
  } catch {
    /* "unlimited" or no bash: carry on */
  }
}

async function cleanup() {
  const course = await Course.findOne({ code: COURSE_CODE });
  if (course) {
    const groups = await Group.find({ course: course._id }).select('_id');
    await Message.deleteMany({ group: { $in: groups.map((g) => g._id) } });
    await Group.deleteMany({ course: course._id });
    await course.deleteOne();
  }
  await User.deleteMany({ email: /^loadtest-\d+@ufl\.edu$/ });
}

async function setup(): Promise<VUser[]> {
  await cleanup();
  const course = await Course.create({ code: COURSE_CODE, title: 'Load Test (safe to ignore)' });
  const users = await User.insertMany(
    Array.from({ length: opts.users }, (_, i) => ({
      name: `Load User ${i}`,
      email: EMAIL(i),
      passwordHash: 'not-a-login', // these accounts can't log in with a password
      emailVerified: true,
      courses: [course._id],
    })),
    { lean: true },
  );
  const groupDocs = [];
  for (let start = 0; start < users.length; start += opts.groupSize) {
    const members = users.slice(start, start + opts.groupSize).map((u) => u._id);
    groupDocs.push({
      course: course._id,
      owner: members[0],
      members,
      title: `Load group ${start / opts.groupSize}`,
      meetingTime: new Date(Date.now() + 2 * 3600_000),
      location: 'Load test',
      capacity: Math.max(2, opts.groupSize),
    });
  }
  const groups = await Group.insertMany(groupDocs, { lean: true });
  return users.map((u, i) => ({
    idx: i,
    id: (u._id as Types.ObjectId).toString(),
    token: signToken((u._id as Types.ObjectId).toString()),
    groupId: groups[Math.floor(i / opts.groupSize)]!._id.toString(),
    joined: false,
    seq: 0,
    timers: [],
  }));
}

function connectUser(u: VUser): Promise<void> {
  const target = opts.targets[u.idx % opts.targets.length]!;
  const started = performance.now();
  return new Promise((resolve) => {
    const socket = io(target, {
      auth: { token: u.token },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true, // one real connection per user
      timeout: 20_000,
    });
    u.socket = socket;
    socket.once('connect_error', () => {
      stats.connectFailed++;
      resolve();
    });
    socket.once('connect', async () => {
      stats.connectMs.push(performance.now() - started);
      try {
        const res = await socket.timeout(15_000).emitWithAck('group:join', { groupId: u.groupId });
        if (res?.ok) {
          u.joined = true;
          u.instance = res.instance ?? 'unknown';
        } else stats.joinFailed++;
      } catch {
        stats.joinFailed++;
      }
      resolve();
    });
    socket.on('disconnect', () => {
      if (u.joined && !finished) stats.disconnects++;
    });
    socket.on('message:new', (m: { body: string; sender: { id: string } }) => {
      if (!m.body.startsWith(PREFIX) || m.sender.id === u.id) return;
      const [, , sentAt, senderInstance] = m.body.split('|');
      stats.deliveryMs.push(Date.now() - Number(sentAt));
      stats.delivered++;
      if (senderInstance && senderInstance !== u.instance) stats.crossInstance++;
    });
  });
}

function startSending(u: VUser, membersOnline: Map<string, number>) {
  const sendOne = async () => {
    if (!u.socket?.connected) return;
    const sentAt = Date.now();
    const body = `${PREFIX}${u.idx}-${u.seq++}|${sentAt}|${u.instance}`;
    stats.sent++;
    stats.expectedDeliveries += (membersOnline.get(u.groupId) ?? 1) - 1;
    try {
      const res = await u.socket.timeout(10_000).emitWithAck('message:send', { groupId: u.groupId, body });
      if (res?.ok) {
        stats.ackOk++;
        stats.ackMs.push(Date.now() - sentAt);
      } else {
        const reason = res?.error ?? 'unknown';
        stats.ackFailed.set(reason, (stats.ackFailed.get(reason) ?? 0) + 1);
      }
    } catch {
      stats.ackFailed.set('timeout', (stats.ackFailed.get('timeout') ?? 0) + 1);
    }
  };
  // Random start offset so users don't all send in the same millisecond.
  const first = setTimeout(() => {
    void sendOne();
    u.timers.push(setInterval(() => void sendOne(), opts.intervalMs));
  }, Math.random() * opts.intervalMs);
  u.timers.push(first);
}

async function main() {
  if (opts.groupSize < 2 || opts.groupSize > 50) throw new Error('GROUP_SIZE must be 2–50');
  if (opts.intervalMs < 1000) console.warn('INTERVAL under 1000 ms will hit the per-user rate limit (10 messages / 10 s).');
  checkFileLimit();

  console.log(
    `\nGatorGroups chat load test\n  target(s): ${opts.targets.join(', ')}\n  ${opts.users} users in groups of ${opts.groupSize}, ` +
      `1 message per user every ${opts.intervalMs / 1000}s for ${opts.durationS}s (ramp-up ${opts.rampUpS}s)\n`,
  );

  await mongoose.connect(config.mongoUrl);
  process.stdout.write('Creating test users and groups… ');
  const users = await setup();
  console.log('done');

  // Watch our own event loop: if the load generator itself is overloaded,
  // the latencies it reports are inflated and the result shouldn't be trusted.
  const loopDelay = monitorEventLoopDelay({ resolution: 10 });
  loopDelay.enable();

  process.stdout.write(`Connecting ${opts.users} sockets over ${opts.rampUpS}s… `);
  const gap = (opts.rampUpS * 1000) / opts.users;
  const connecting: Promise<void>[] = [];
  for (const u of users) {
    connecting.push(connectUser(u));
    if (gap >= 1) await sleep(gap);
  }
  await Promise.all(connecting);
  const joined = users.filter((u) => u.joined);
  console.log(`${joined.length} joined, ${stats.connectFailed} failed to connect, ${stats.joinFailed} failed to join`);
  if (!joined.length) throw new Error('No users could connect. Is the server running with the same JWT_SECRET?');

  const membersOnline = new Map<string, number>();
  for (const u of joined) membersOnline.set(u.groupId, (membersOnline.get(u.groupId) ?? 0) + 1);
  const perInstance = new Map<string, number>();
  for (const u of joined) perInstance.set(u.instance!, (perInstance.get(u.instance!) ?? 0) + 1);

  console.log(`Sending for ${opts.durationS}s…`);
  const sendStart = Date.now();
  joined.forEach((u) => startSending(u, membersOnline));
  const progress = setInterval(() => {
    const s = Math.round((Date.now() - sendStart) / 1000);
    process.stdout.write(`\r  ${s}s  sent ${stats.sent}  delivered ${stats.delivered}  p95 so far ${fmt(percentile(stats.deliveryMs.slice(-20000), 95))} ms   `);
  }, 1000);
  await sleep(opts.durationS * 1000);
  users.forEach((u) => u.timers.forEach((t) => clearTimeout(t)));
  const sendSeconds = (Date.now() - sendStart) / 1000;
  clearInterval(progress);
  console.log('\nWaiting 5s for messages still in flight…');
  await sleep(5000);
  loopDelay.disable();

  finished = true;
  users.forEach((u) => u.socket?.disconnect());
  const deliveryRatio = stats.expectedDeliveries ? stats.delivered / stats.expectedDeliveries : 0;
  const result = {
    at: new Date().toISOString(),
    settings: opts,
    connections: {
      attempted: opts.users,
      joined: joined.length,
      connectFailed: stats.connectFailed,
      joinFailed: stats.joinFailed,
      droppedDuringTest: stats.disconnects,
      connectMs: { p50: percentile(stats.connectMs, 50), p95: percentile(stats.connectMs, 95) },
      perInstance: Object.fromEntries(perInstance),
    },
    messages: {
      sent: stats.sent,
      sentPerSecond: stats.sent / sendSeconds,
      acked: stats.ackOk,
      ackFailures: Object.fromEntries(stats.ackFailed),
      ackMs: { p50: percentile(stats.ackMs, 50), p95: percentile(stats.ackMs, 95), p99: percentile(stats.ackMs, 99) },
    },
    deliveries: {
      expected: stats.expectedDeliveries,
      delivered: stats.delivered,
      ratio: deliveryRatio,
      perSecond: stats.delivered / sendSeconds,
      crossInstance: stats.crossInstance,
      latencyMs: {
        p50: percentile(stats.deliveryMs, 50),
        p95: percentile(stats.deliveryMs, 95),
        p99: percentile(stats.deliveryMs, 99),
        max: stats.deliveryMs.length ? stats.deliveryMs.reduce((m, v) => (v > m ? v : m), 0) : NaN,
      },
    },
    loadGenerator: {
      eventLoopDelayP99Ms: loopDelay.percentile(99) / 1e6,
    },
  };

  const line = '─'.repeat(60);
  console.log(`\n${line}\nRESULTS\n${line}`);
  console.log(`Connections   ${result.connections.joined}/${opts.users} joined   connect p95 ${fmt(result.connections.connectMs.p95)} ms   dropped ${stats.disconnects}`);
  if (perInstance.size > 1 || opts.targets.length > 1) {
    console.log(`Instances     ${[...perInstance].map(([k, v]) => `${k}: ${v}`).join('   ')}`);
  }
  console.log(`Messages      ${stats.sent} sent (${fmt(result.messages.sentPerSecond)}/s)   ${stats.ackOk} saved   failures: ${JSON.stringify(result.messages.ackFailures)}`);
  console.log(`Ack latency   p50 ${fmt(result.messages.ackMs.p50)} ms   p95 ${fmt(result.messages.ackMs.p95)} ms   p99 ${fmt(result.messages.ackMs.p99)} ms`);
  console.log(`Deliveries    ${stats.delivered}/${stats.expectedDeliveries} (${(deliveryRatio * 100).toFixed(2)}%)   ${fmt(result.deliveries.perSecond)}/s`);
  if (perInstance.size > 1) {
    console.log(`              ${stats.crossInstance} (${((stats.crossInstance / Math.max(1, stats.delivered)) * 100).toFixed(1)}%) crossed instances through Redis`);
  }
  console.log(`Latency       p50 ${fmt(result.deliveries.latencyMs.p50)} ms   p95 ${fmt(result.deliveries.latencyMs.p95)} ms   p99 ${fmt(result.deliveries.latencyMs.p99)} ms   max ${fmt(result.deliveries.latencyMs.max)} ms`);
  console.log(`Load generator event-loop delay p99: ${fmt(result.loadGenerator.eventLoopDelayP99Ms)} ms ${result.loadGenerator.eventLoopDelayP99Ms > 50 ? '(high: the test machine itself was busy, so latencies are inflated)' : '(fine)'}`);
  console.log(line);

  mkdirSync('loadtest/results', { recursive: true });
  const file = `loadtest/results/chat-${result.at.replace(/[:.]/g, '-')}.json`;
  writeFileSync(file, JSON.stringify(result, null, 2));
  console.log(`Saved ${file}`);

  if (!opts.keep) {
    await cleanup();
    console.log('Removed the test users, groups and messages (set KEEP=1 to keep them).');
  }
  await mongoose.disconnect();
  process.exit(0);
}

main().catch(async (err) => {
  console.error('\nLoad test failed:', err.message ?? err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
