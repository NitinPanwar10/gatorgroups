import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { Redis } from 'ioredis';
import { isValidObjectId } from 'mongoose';
import { verifyToken } from './lib/auth.js';
import { User } from './models/User.js';
import { Group } from './models/Group.js';
import { Message } from './models/Message.js';
import { messageDTO, type PopulatedMessage } from './routes/groups.js';
import { Conversation } from './models/Conversation.js';
import type { dmMessageDTO } from './routes/dms.js';
import { config } from './config.js';
import { logger } from './lib/logger.js';
import { chatHandleDuration, chatMessages, socketsConnected } from './lib/metrics.js';

/**
 * Real-time chat.
 *
 * Rooms:
 *   user:<userId>   every socket of one user (lets the REST API kick a user out of a group room)
 *   group:<groupId> everyone currently viewing that group's chat
 */

type MessageDTO = ReturnType<typeof messageDTO>;
type DmMessageDTO = ReturnType<typeof dmMessageDTO>;
type UserRef = { id: string; name: string };
export type Ack = (res: { ok: true; message?: MessageDTO; instance?: string } | { ok: false; error: string }) => void;

// Payload types describe what a well-behaved client sends. Everything is still
// validated at runtime, because anyone can open a socket and send anything.
export interface ClientToServerEvents {
  'group:join': (p: { groupId: string }, ack: Ack) => void;
  'group:leave': (p: { groupId: string }, ack: Ack) => void;
  'message:send': (p: { groupId: string; body: string }, ack: Ack) => void;
  typing: (p: { groupId: string }) => void;
  'dm:typing': (p: { conversationId: string }) => void;
}

export interface ServerToClientEvents {
  'message:new': (m: MessageDTO) => void;
  presence: (p: { groupId: string; online: UserRef[] }) => void;
  typing: (p: { groupId: string; user: UserRef }) => void;
  'group:members': (p: { groupId: string; memberCount: number }) => void;
  'group:deleted': (p: { groupId: string }) => void;
  'dm:message': (m: DmMessageDTO) => void;
  'dm:typing': (p: { conversationId: string; user: UserRef }) => void;
  /** A thread changed (accepted, declined, blocked): refetch it. */
  'dm:updated': (p: { conversationId: string }) => void;
  /** I read a thread in another tab: refresh the unread badge. */
  'dm:read': (p: { conversationId: string }) => void;
}

interface SocketData {
  userId: string;
  name: string;
  /** Timestamps of recent messages, for a simple per-socket rate limit. */
  sent: number[];
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export type AppServer = Server<ClientToServerEvents, ServerToClientEvents, {}, SocketData>;

const RATE_LIMIT = { messages: 10, windowMs: 10_000 };
const RATE_LIMITED = 'Slow down a little';
const room = (groupId: string) => `group:${groupId}`;
const noop: Ack = () => {};

export interface SocketServerOptions {
  /** Defaults to REDIS_URL. With Redis, several server instances share rooms. */
  redisUrl?: string;
  /** Defaults to INSTANCE_ID. */
  instanceId?: string;
}

export function createSocketServer(httpServer: HttpServer, opts: SocketServerOptions = {}) {
  const redisUrl = 'redisUrl' in opts ? opts.redisUrl : config.redisUrl;
  const instanceId = opts.instanceId ?? config.instanceId;
  const io: AppServer = new Server(httpServer, {
    cors: { origin: config.clientOrigins, credentials: true },
  });

  // The Redis adapter publishes every room broadcast on Redis pub/sub. Each server
  // instance subscribes and delivers it to its own sockets in that room, so a user
  // on server A and a user on server B see the same chat.
  let pub: Redis | undefined;
  let sub: Redis | undefined;
  let ready: Promise<void> = Promise.resolve();
  if (redisUrl) {
    pub = new Redis(redisUrl);
    sub = pub.duplicate();
    io.adapter(createAdapter(pub, sub));
    const whenReady = (r: Redis) =>
      r.status === 'ready' ? Promise.resolve() : new Promise<void>((resolve) => r.once('ready', () => resolve()));
    ready = Promise.all([whenReady(pub), whenReady(sub)]).then(() => undefined);
  }

  // Authenticate once, during the handshake.
  io.use(async (socket, next) => {
    try {
      const userId = verifyToken(socket.handshake.auth?.token as string | undefined);
      const user = userId ? await User.findById(userId).select('name').lean() : null;
      if (!userId || !user) return next(new Error('unauthorized'));
      socket.data = { userId, name: user.name, sent: [] };
      next();
    } catch (err) {
      next(err as Error);
    }
  });

  async function broadcastPresence(groupId: string) {
    const sockets = await io.in(room(groupId)).fetchSockets();
    const online = new Map<string, string>();
    for (const s of sockets) online.set(s.data.userId, s.data.name);
    io.to(room(groupId)).emit('presence', {
      groupId,
      online: [...online].map(([id, name]) => ({ id, name })),
    });
  }

  const isMember = async (groupId: unknown, userId: string) =>
    typeof groupId === 'string' && isValidObjectId(groupId) && !!(await Group.exists({ _id: groupId, members: userId }));

  /** A thrown error becomes a failed ack instead of an unhandled rejection. */
  const safe = (ack: unknown, fn: (reply: Ack) => Promise<void>) => {
    const reply = typeof ack === 'function' ? (ack as Ack) : noop;
    fn(reply).catch((err) => {
      logger.error({ err }, 'socket handler failed');
      reply({ ok: false, error: 'Something went wrong' });
    });
  };

  io.on('connection', (socket) => {
    const { userId } = socket.data;
    void socket.join(`user:${userId}`);
    socketsConnected.inc();
    logger.debug({ userId, socketId: socket.id }, 'socket connected');
    socket.on('disconnect', (reason) => {
      socketsConnected.dec();
      logger.debug({ userId, socketId: socket.id, reason }, 'socket disconnected');
    });

    socket.on('group:join', (p, ack) =>
      safe(ack, async (reply) => {
        const groupId = p?.groupId;
        if (!(await isMember(groupId, userId))) return reply({ ok: false, error: 'Join the group first' });
        await socket.join(room(groupId));
        reply({ ok: true, instance: instanceId });
        await broadcastPresence(groupId);
      }),
    );

    socket.on('group:leave', (p, ack) =>
      safe(ack, async (reply) => {
        const groupId = p?.groupId;
        if (typeof groupId !== 'string') return reply({ ok: false, error: 'Bad group' });
        await socket.leave(room(groupId));
        reply({ ok: true });
        await broadcastPresence(groupId);
      }),
    );

    socket.on('message:send', (p, ack) =>
      safe(ack, async (send) => {
        const timer = chatHandleDuration.startTimer();
        const reply: Ack = (res) => {
          chatMessages.inc({ result: res.ok ? 'ok' : res.error === RATE_LIMITED ? 'rate_limited' : 'rejected' });
          if (res.ok) timer();
          send(res);
        };
        const groupId = p?.groupId;
        const body = p?.body;
        if (typeof groupId !== 'string' || typeof body !== 'string') return reply({ ok: false, error: 'Bad message' });
        const text = body.trim();
        if (!text || text.length > 2000) return reply({ ok: false, error: 'Messages must be 1–2000 characters' });

        const now = Date.now();
        socket.data.sent = socket.data.sent.filter((t) => now - t < RATE_LIMIT.windowMs);
        if (socket.data.sent.length >= RATE_LIMIT.messages) return reply({ ok: false, error: RATE_LIMITED });

        // Re-check membership on every send: the user may have left in another tab.
        if (!socket.rooms.has(room(groupId)) || !(await isMember(groupId, userId))) {
          return reply({ ok: false, error: 'You are not in this group' });
        }
        socket.data.sent.push(now);

        const msg = await Message.create({ group: groupId, sender: userId, body: text });
        const dto = messageDTO({
          ...(msg.toObject() as unknown as PopulatedMessage),
          sender: { _id: msg.sender, name: socket.data.name },
        });
        io.to(room(groupId)).emit('message:new', dto);
        reply({ ok: true, message: dto });
      }),
    );

    socket.on('typing', (p) => {
      const groupId = p?.groupId;
      if (typeof groupId === 'string' && socket.rooms.has(room(groupId))) {
        socket.to(room(groupId)).emit('typing', { groupId, user: { id: userId, name: socket.data.name } });
      }
    });

    // DM typing indicator: only to the other member, and only if neither blocked the other.
    socket.on('dm:typing', (p) =>
      safe(undefined, async () => {
        const conversationId = p?.conversationId;
        if (typeof conversationId !== 'string' || !isValidObjectId(conversationId)) return;
        const conv = await Conversation.findOne({ _id: conversationId, 'members.user': userId, status: { $ne: 'declined' } })
          .select('members.user')
          .lean();
        const other = conv?.members.map((m) => m.user.toString()).find((u) => u !== userId);
        if (!other) return;
        if (await User.exists({ $or: [{ _id: userId, blocked: other }, { _id: other, blocked: userId }] })) return;
        socket.to(`user:${other}`).emit('dm:typing', { conversationId, user: { id: userId, name: socket.data.name } });
      }),
    );

    // "disconnecting" fires while the socket still knows its rooms.
    socket.on('disconnecting', () => {
      const groups = [...socket.rooms].filter((r) => r.startsWith('group:')).map((r) => r.slice(6));
      // Recompute presence once the socket has actually left.
      setImmediate(() => groups.forEach((g) => void broadcastPresence(g).catch(() => {})));
    });
  });

  return {
    io,
    /** Resolves once the Redis pub/sub connections are up (immediately without Redis). */
    ready,
    async close() {
      // Disconnect clients first, then give the last presence updates (which
      // travel through Redis to the other instances) a moment to finish before
      // the Redis connections close underneath them.
      io.disconnectSockets(true);
      if (pub) await new Promise((r) => setTimeout(r, 250));
      await io.close();
      await Promise.all([pub?.quit().catch(() => {}), sub?.quit().catch(() => {})]);
    },
  };
}
