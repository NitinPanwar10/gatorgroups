import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { Conversation, pairKeyOf, type IConversation } from '../models/Conversation.js';
import { ConversationReport, DirectMessage, type IDirectMessage } from '../models/DirectMessage.js';
import { User } from '../models/User.js';
import { Group } from '../models/Group.js';
import { Course } from '../models/Course.js';
import { Textbook } from '../models/Textbook.js';
import { requireAuth, uid } from '../middleware/auth.js';
import { objectId, parse } from '../middleware/validate.js';
import { HttpError, badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { displayCourseCode } from '../lib/auth.js';
import type { AppServer } from '../socket.js';

/**
 * Direct messages.
 *
 * Who can start a thread with whom (decided once, when the thread is opened):
 *   - members of the same study group                 -> active right away
 *   - a textbook seller, from their listing             -> active right away
 *   - the organiser of a group you're looking at        -> message request
 *   - someone who has added the same course as you      -> message request
 *   - anyone else                                       -> not allowed
 * A request shows up under "Requests" for the other person, who can accept or
 * decline it. Until then the sender can send at most 3 messages. Either person
 * can block the other at any time, which stops all messages both ways.
 */

const startSchema = z.object({
  userId: z.string(),
  groupId: z.string().optional(),
  textbookId: z.string().optional(),
});
const sendSchema = z.object({ body: z.string().trim().min(1).max(2000) });
const historySchema = z.object({
  before: z.coerce.date().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
const reportSchema = z.object({ reason: z.string().trim().max(500).optional() });

export const REQUEST_MESSAGE_LIMIT = 3;
const SEND_LIMIT = { messages: 15, windowMs: 10_000 };

type Decision = { status: 'active' | 'request'; context?: string };

const idOf = (x: Types.ObjectId | string) => x.toString();
const otherMember = (c: Pick<IConversation, 'members'>, me: string) => c.members.find((m) => idOf(m.user) !== me)!;
const myMember = (c: Pick<IConversation, 'members'>, me: string) => c.members.find((m) => idOf(m.user) === me)!;

async function isBlockedBetween(a: string, b: string) {
  return !!(await User.exists({ $or: [{ _id: a, blocked: b }, { _id: b, blocked: a }] }));
}

/** Applies the rules above. Throws 403 if these two people may not message. */
async function decide(me: string, other: string, ctx: { groupId?: string; textbookId?: string }): Promise<Decision> {
  if (ctx.textbookId) {
    const book = await Textbook.findById(objectId(ctx.textbookId, 'Listing')).select('seller title').lean();
    if (book && idOf(book.seller) === other) return { status: 'active', context: `Textbook: ${book.title}` };
  }
  if (ctx.groupId) {
    const group = await Group.findById(objectId(ctx.groupId, 'Group')).select('members owner title').lean();
    if (group) {
      const members = group.members.map(idOf);
      if (members.includes(me) && members.includes(other)) return { status: 'active', context: `Study group: ${group.title}` };
      if (idOf(group.owner) === other) return { status: 'request', context: `Study group: ${group.title}` };
    }
  }
  const sharedGroup = await Group.findOne({ members: { $all: [new Types.ObjectId(me), new Types.ObjectId(other)] } })
    .select('title')
    .lean();
  if (sharedGroup) return { status: 'active', context: `Study group: ${sharedGroup.title}` };

  const [a, b] = await Promise.all([User.findById(me).select('courses').lean(), User.findById(other).select('courses').lean()]);
  const mine = new Set((a?.courses ?? []).map(idOf));
  const shared = (b?.courses ?? []).find((c) => mine.has(idOf(c)));
  if (shared) {
    const course = await Course.findById(shared).select('code').lean();
    return { status: 'request', context: course ? `Classmates in ${displayCourseCode(course.code)}` : undefined };
  }
  throw forbidden('You can only message people you share a study group or a course with');
}

function viewerStatus(c: IConversation, me: string) {
  if (c.status === 'request') return c.requestedBy && idOf(c.requestedBy) === me ? 'request_sent' : 'request_received';
  return c.status; // 'active' | 'declined'
}

export function dmMessageDTO(m: Pick<IDirectMessage, '_id' | 'conversation' | 'sender' | 'body' | 'createdAt'>) {
  return {
    id: m._id.toString(),
    conversationId: m.conversation.toString(),
    senderId: m.sender.toString(),
    body: m.body,
    createdAt: m.createdAt,
  };
}

function conversationDTO(c: IConversation, me: string, names: Map<string, string>, blockedByMe: Set<string>) {
  const other = idOf(otherMember(c, me).user);
  return {
    id: c._id.toString(),
    other: { id: other, name: names.get(other) ?? 'Unknown' },
    status: viewerStatus(c, me),
    context: c.context ?? null,
    lastMessage: c.lastMessage
      ? { body: c.lastMessage.body, fromMe: idOf(c.lastMessage.sender) === me, createdAt: c.lastMessage.createdAt }
      : null,
    lastMessageAt: c.lastMessageAt ?? null,
    unread: myMember(c, me).unread ?? 0,
    blockedByMe: blockedByMe.has(other),
  };
}

/** Everyone can see a thread with messages; an empty one only by whoever opened it. Declined requests disappear for the person who declined. */
function visibleTo(c: IConversation, me: string) {
  if (c.status === 'declined' && (!c.requestedBy || idOf(c.requestedBy) !== me)) return false;
  return !!c.lastMessageAt || idOf(c.startedBy) === me;
}

async function describe(convs: IConversation[], me: string) {
  const otherIds = convs.map((c) => otherMember(c, me).user);
  const [others, self] = await Promise.all([
    User.find({ _id: { $in: otherIds } }).select('name').lean(),
    User.findById(me).select('blocked').lean(),
  ]);
  const names = new Map(others.map((u) => [idOf(u._id), u.name]));
  const blocked = new Set((self?.blocked ?? []).map(idOf));
  return convs.map((c) => conversationDTO(c, me, names, blocked));
}

/** Members only. Anyone else gets a 404, so thread ids can't be probed. */
async function loadForMember(id: string | undefined, me: string) {
  const conv = await Conversation.findOne({ _id: objectId(id, 'Conversation'), 'members.user': me });
  if (!conv) throw notFound('Conversation not found');
  return conv;
}

/** Simple per-user send limit (per server instance). */
const recentSends = new Map<string, number[]>();
function checkSendRate(me: string) {
  const now = Date.now();
  const times = (recentSends.get(me) ?? []).filter((t) => now - t < SEND_LIMIT.windowMs);
  if (times.length >= SEND_LIMIT.messages) throw new HttpError(429, 'Slow down a little');
  times.push(now);
  recentSends.set(me, times);
}

/** Mounted at /api/dms */
export function dmsRouter(realtime: { io?: AppServer } = {}) {
  const r = Router();
  r.use(requireAuth);
  const io = () => realtime.io;
  const push = (userIds: string[], event: 'dm:updated' | 'dm:read', conversationId: string) =>
    userIds.forEach((u) => io()?.to(`user:${u}`).emit(event, { conversationId }));

  // Inbox: chats and incoming requests, newest first, plus the total unread count.
  r.get('/', async (req, res) => {
    const me = uid(req);
    const convs = (
      await Conversation.find({ 'members.user': me }).sort({ lastMessageAt: -1, createdAt: -1 }).limit(200).lean<IConversation[]>()
    ).filter((c) => visibleTo(c, me));
    const all = await describe(convs, me);
    res.json({
      chats: all.filter((c) => c.status !== 'request_received'),
      requests: all.filter((c) => c.status === 'request_received'),
      unread: all.reduce((n, c) => n + c.unread, 0),
    });
  });

  // Just the badge number for the navigation bar.
  r.get('/unread', async (req, res) => {
    const me = new Types.ObjectId(uid(req));
    const [row] = await Conversation.aggregate<{ n: number }>([
      { $match: { 'members.user': me, status: { $ne: 'declined' } } },
      { $unwind: '$members' },
      { $match: { 'members.user': me } },
      { $group: { _id: null, n: { $sum: '$members.unread' } } },
    ]);
    res.json({ count: row?.n ?? 0 });
  });

  // Open (or reopen) a thread with someone.
  r.post('/', async (req, res) => {
    const me = uid(req);
    const body = parse(startSchema, req.body);
    const other = objectId(body.userId, 'User');
    if (other === me) throw badRequest("You can't message yourself");
    const otherUser = await User.findOne({ _id: other, emailVerified: true }).select('_id').lean();
    if (!otherUser) throw notFound('User not found');
    if (await isBlockedBetween(me, other)) throw forbidden("You can't message this person");

    const pairKey = pairKeyOf(me, other);
    const existing = await Conversation.findOne({ pairKey });
    if (existing) {
      // A thread that started as a request becomes active once you also share a group.
      if (existing.status === 'request') {
        const d = await decide(me, other, body).catch(() => null);
        if (d?.status === 'active') {
          existing.status = 'active';
          await existing.save();
        }
      }
      const [dto] = await describe([existing.toObject()], me);
      return res.json({ conversation: dto });
    }

    const decision = await decide(me, other, body);
    let conv;
    try {
      conv = await Conversation.create({
        pairKey,
        members: [{ user: me }, { user: other }],
        status: decision.status,
        startedBy: me,
        requestedBy: decision.status === 'request' ? me : undefined,
        context: decision.context,
      });
    } catch (err) {
      // Both people clicked "Message" at the same moment: the unique pairKey
      // index let exactly one insert through, so use that thread.
      if ((err as { code?: number }).code !== 11000) throw err;
      conv = await Conversation.findOne({ pairKey });
      if (!conv) throw err;
    }
    const [dto] = await describe([conv.toObject()], me);
    res.status(201).json({ conversation: dto });
  });

  r.get('/:id', async (req, res) => {
    const me = uid(req);
    const conv = await loadForMember(req.params.id, me);
    const [dto] = await describe([conv.toObject()], me);
    res.json({ conversation: dto });
  });

  r.get('/:id/messages', async (req, res) => {
    const me = uid(req);
    const conv = await loadForMember(req.params.id, me);
    const { before, limit } = parse(historySchema, req.query);
    const messages = await DirectMessage.find({ conversation: conv._id, ...(before ? { createdAt: { $lt: before } } : {}) })
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();
    res.json({ messages: messages.reverse().map(dmMessageDTO), hasMore: messages.length === limit });
  });

  r.post('/:id/messages', async (req, res) => {
    const me = uid(req);
    const { body } = parse(sendSchema, req.body);
    const conv = await loadForMember(req.params.id, me);
    const other = idOf(otherMember(conv, me).user);

    if (conv.status === 'declined') {
      throw forbidden(conv.requestedBy && idOf(conv.requestedBy) === me ? 'They declined your message request' : 'You declined this request');
    }
    if (await isBlockedBetween(me, other)) throw forbidden("You can't message this person");

    let accept = false;
    if (conv.status === 'request') {
      if (conv.requestedBy && idOf(conv.requestedBy) === me) {
        // Until accepted, a request is capped, so it can't be used to spam someone.
        const sent = await DirectMessage.countDocuments({ conversation: conv._id, sender: me });
        if (sent >= REQUEST_MESSAGE_LIMIT) {
          throw new HttpError(429, `You can send ${REQUEST_MESSAGE_LIMIT} messages until they accept your request`, undefined, 'REQUEST_LIMIT');
        }
      } else {
        accept = true; // replying to a request accepts it
      }
    }
    checkSendRate(me);

    const msg = await DirectMessage.create({ conversation: conv._id, sender: me, body });
    // One update: preview, my read marker, and +1 unread for the other person.
    await Conversation.updateOne(
      { _id: conv._id },
      {
        $set: {
          lastMessage: { body: msg.body, sender: msg.sender, createdAt: msg.createdAt },
          lastMessageAt: msg.createdAt,
          'members.$[me].unread': 0,
          'members.$[me].lastReadAt': msg.createdAt,
          ...(accept ? { status: 'active' } : {}),
        },
        $inc: { 'members.$[other].unread': 1 },
      },
      { arrayFilters: [{ 'me.user': new Types.ObjectId(me) }, { 'other.user': new Types.ObjectId(other) }] },
    );

    const dto = dmMessageDTO(msg);
    for (const u of [me, other]) io()?.to(`user:${u}`).emit('dm:message', dto);
    if (accept) push([me, other], 'dm:updated', conv.id);
    res.status(201).json({ message: dto });
  });

  r.post('/:id/read', async (req, res) => {
    const me = uid(req);
    const conv = await loadForMember(req.params.id, me);
    await Conversation.updateOne(
      { _id: conv._id, 'members.user': new Types.ObjectId(me) },
      { $set: { 'members.$.unread': 0, 'members.$.lastReadAt': new Date() } },
    );
    push([me], 'dm:read', conv.id); // updates the badge in my other tabs
    res.json({ ok: true });
  });

  const respond = (accept: boolean) => async (req: import('express').Request<{ id: string }>, res: import('express').Response) => {
    const me = uid(req);
    const conv = await loadForMember(req.params.id, me);
    if (conv.status !== 'request' || !conv.requestedBy || idOf(conv.requestedBy) === me) {
      throw badRequest('There is no message request to answer here');
    }
    conv.status = accept ? 'active' : 'declined';
    if (!accept) myMember(conv, me).unread = 0;
    await conv.save();
    push([me, idOf(conv.requestedBy)], 'dm:updated', conv.id);
    const [dto] = await describe([conv.toObject()], me);
    res.json({ conversation: dto });
  };
  r.post('/:id/accept', respond(true));
  r.post('/:id/decline', respond(false));

  r.post('/:id/block', async (req, res) => {
    const me = uid(req);
    const conv = await loadForMember(req.params.id, me);
    const other = otherMember(conv, me).user;
    await User.updateOne({ _id: me }, { $addToSet: { blocked: other } });
    push([me], 'dm:updated', conv.id);
    res.json({ blocked: true });
  });

  r.post('/:id/unblock', async (req, res) => {
    const me = uid(req);
    const conv = await loadForMember(req.params.id, me);
    await User.updateOne({ _id: me }, { $pull: { blocked: otherMember(conv, me).user } });
    push([me], 'dm:updated', conv.id);
    res.json({ blocked: false });
  });

  r.post('/:id/report', async (req, res) => {
    const me = uid(req);
    const { reason } = parse(reportSchema, req.body);
    const conv = await loadForMember(req.params.id, me);
    try {
      await ConversationReport.create({ conversation: conv._id, reporter: me, reported: otherMember(conv, me).user, reason });
    } catch (err) {
      if ((err as { code?: number }).code === 11000) throw conflict('You already reported this conversation');
      throw err;
    }
    res.status(201).json({ reported: true });
  });

  return r;
}
