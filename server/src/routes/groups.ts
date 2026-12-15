import { Router } from 'express';
import { Types } from 'mongoose';
import type { AppServer } from '../socket.js';
import { z } from 'zod';
import { Group, type IGroup } from '../models/Group.js';
import { Message } from '../models/Message.js';
import { User } from '../models/User.js';
import { requireAuth, uid } from '../middleware/auth.js';
import { objectId, parse } from '../middleware/validate.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { courseDTO, findCourseByCode, userRef } from '../lib/dto.js';
import type { ICourse } from '../models/Course.js';

/** Groups stay listed for 3 hours after they start, so in-progress sessions still show. */
export const upcomingCutoff = () => new Date(Date.now() - 3 * 60 * 60 * 1000);

const MAX_DAYS_AHEAD = 120;

const createSchema = z
  .object({
    title: z.string().trim().min(3).max(100),
    description: z.string().trim().max(1000).optional(),
    meetingTime: z.coerce.date(),
    durationMins: z.coerce.number().int().min(15).max(480).default(90),
    isOnline: z.boolean().default(false),
    location: z.string().trim().max(120).optional(),
    meetingLink: z.string().trim().url().max(300).optional(),
    capacity: z.coerce.number().int().min(2).max(50).default(8),
  })
  .superRefine((g, ctx) => {
    if (g.meetingTime.getTime() < Date.now() - 5 * 60 * 1000) {
      ctx.addIssue({ code: 'custom', path: ['meetingTime'], message: 'Pick a time in the future' });
    }
    if (g.meetingTime.getTime() > Date.now() + MAX_DAYS_AHEAD * 24 * 60 * 60 * 1000) {
      ctx.addIssue({ code: 'custom', path: ['meetingTime'], message: `Pick a time within ${MAX_DAYS_AHEAD} days` });
    }
    if (g.isOnline && !g.meetingLink) {
      ctx.addIssue({ code: 'custom', path: ['meetingLink'], message: 'Online groups need a meeting link' });
    }
    if (!g.isOnline && !g.location) {
      ctx.addIssue({ code: 'custom', path: ['location'], message: 'In-person groups need a location' });
    }
  });

const historySchema = z.object({
  before: z.coerce.date().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

type PopulatedGroup = Omit<IGroup, 'course' | 'owner' | 'members'> & {
  course: ICourse | Types.ObjectId;
  owner: { _id: Types.ObjectId; name: string } | Types.ObjectId;
  members: ({ _id: Types.ObjectId; name: string } | Types.ObjectId)[];
};

const idOf = (x: { _id: Types.ObjectId } | Types.ObjectId) => (x instanceof Types.ObjectId ? x : x._id);

export function groupDTO(g: PopulatedGroup, viewerId: string, opts: { withMembers?: boolean } = {}) {
  const isMember = g.members.some((m) => idOf(m).toString() === viewerId);
  return {
    id: g._id.toString(),
    course: g.course instanceof Types.ObjectId ? { id: g.course.toString() } : courseDTO(g.course),
    title: g.title,
    description: g.description ?? null,
    meetingTime: g.meetingTime,
    durationMins: g.durationMins,
    isOnline: g.isOnline,
    location: g.location ?? null,
    // The meeting link is only shown to members, so random people can't drop into a call.
    meetingLink: isMember ? (g.meetingLink ?? null) : null,
    capacity: g.capacity,
    memberCount: g.members.length,
    owner: userRef(g.owner),
    isMember,
    isOwner: idOf(g.owner).toString() === viewerId,
    members: opts.withMembers ? g.members.map((m) => userRef(m)) : undefined,
  };
}

async function loadGroup(id: string | undefined) {
  const group = await Group.findById(objectId(id, 'Group'))
    .populate('course')
    .populate('owner', 'name')
    .populate('members', 'name')
    .lean<PopulatedGroup>();
  if (!group) throw notFound('Group not found');
  return group;
}

/** Mounted at /api/courses/:code/groups */
export function courseGroupsRouter() {
  const r = Router({ mergeParams: true });
  r.use(requireAuth);

  r.get('/', async (req, res) => {
    const course = await findCourseByCode((req.params as { code?: string }).code);
    const groups = await Group.find({ course: course._id, meetingTime: { $gte: upcomingCutoff() } })
      .sort({ meetingTime: 1 })
      .limit(100)
      .populate('course')
      .populate('owner', 'name')
      .lean<PopulatedGroup[]>();
    res.json({ groups: groups.map((g) => groupDTO(g, uid(req))) });
  });

  r.post('/', async (req, res) => {
    const course = await findCourseByCode((req.params as { code?: string }).code);
    const body = parse(createSchema, req.body);
    const me = uid(req);
    const group = await Group.create({
      ...body,
      // Keep only the field that matches the meeting type.
      location: body.isOnline ? undefined : body.location,
      meetingLink: body.isOnline ? body.meetingLink : undefined,
      course: course._id,
      owner: me,
      members: [me],
    });
    // Creating a group for a course implies you're taking it.
    await User.updateOne({ _id: me }, { $addToSet: { courses: course._id } });
    res.status(201).json({ group: groupDTO(await loadGroup(group.id), me, { withMembers: true }) });
  });

  return r;
}

/** Mounted at /api/groups */
export function groupsRouter(realtime: { io?: AppServer } = {}) {
  const r = Router();
  const io = () => realtime.io;
  r.use(requireAuth);

  r.get('/:id', async (req, res) => {
    const group = await loadGroup(req.params.id);
    res.json({ group: groupDTO(group, uid(req), { withMembers: true }) });
  });

  r.post('/:id/join', async (req, res) => {
    const id = objectId(req.params.id, 'Group');
    const me = new Types.ObjectId(uid(req));
    // One atomic update: only succeeds if I'm not already in and there's a free seat.
    // Two people racing for the last seat can't both get it.
    const updated = await Group.findOneAndUpdate(
      { _id: id, members: { $ne: me }, $expr: { $lt: [{ $size: '$members' }, '$capacity'] } },
      { $addToSet: { members: me } },
      { returnDocument: 'after' },
    );
    if (!updated) {
      const group = await Group.findById(id).lean();
      if (!group) throw notFound('Group not found');
      if (group.members.some((m) => m.equals(me))) throw conflict('You are already in this group');
      throw conflict('This group is full');
    }
    await User.updateOne({ _id: me }, { $addToSet: { courses: updated.course } });
    const group = await loadGroup(id);
    io()?.to(`group:${id}`).emit('group:members', { groupId: id, memberCount: group.members.length });
    res.json({ group: groupDTO(group, me.toString(), { withMembers: true }) });
  });

  r.post('/:id/leave', async (req, res) => {
    const id = objectId(req.params.id, 'Group');
    const me = uid(req);
    const group = await Group.findById(id);
    if (!group) throw notFound('Group not found');
    if (!group.members.some((m) => m.equals(me))) throw badRequest('You are not in this group');

    group.members = group.members.filter((m) => !m.equals(me));
    if (group.members.length === 0) {
      // Last person out: remove the group and its chat.
      await Promise.all([group.deleteOne(), Message.deleteMany({ group: group._id })]);
      io()?.to(`group:${id}`).emit('group:deleted', { groupId: id });
      return res.json({ deleted: true });
    }
    if (group.owner.equals(me)) group.owner = group.members[0]!; // hand over ownership
    await group.save();
    io()?.to(`group:${id}`).emit('group:members', { groupId: id, memberCount: group.members.length });
    // Kick this user's sockets out of the chat room.
    io()?.in(`user:${me}`).socketsLeave(`group:${id}`);
    res.json({ deleted: false });
  });

  r.delete('/:id', async (req, res) => {
    const id = objectId(req.params.id, 'Group');
    const group = await Group.findById(id);
    if (!group) throw notFound('Group not found');
    if (!group.owner.equals(uid(req))) throw forbidden('Only the organiser can delete this group');
    await Promise.all([group.deleteOne(), Message.deleteMany({ group: group._id })]);
    io()?.to(`group:${id}`).emit('group:deleted', { groupId: id });
    res.status(204).end();
  });

  // Chat history, newest first, paged with ?before=<createdAt of the oldest message you have>.
  r.get('/:id/messages', async (req, res) => {
    const id = objectId(req.params.id, 'Group');
    const { before, limit } = parse(historySchema, req.query);
    const isMember = await Group.exists({ _id: id, members: uid(req) });
    if (!isMember) throw forbidden('Join the group to read its chat');
    const messages = await Message.find({ group: id, ...(before ? { createdAt: { $lt: before } } : {}) })
      .sort({ createdAt: -1 })
      .limit(limit)
      .populate('sender', 'name')
      .lean();
    res.json({
      messages: messages.reverse().map((m) => messageDTO(m as unknown as PopulatedMessage)),
      hasMore: messages.length === limit,
    });
  });

  return r;
}

export type PopulatedMessage = {
  _id: Types.ObjectId;
  group: Types.ObjectId;
  sender: { _id: Types.ObjectId; name: string } | Types.ObjectId;
  body: string;
  createdAt: Date;
};

export function messageDTO(m: PopulatedMessage) {
  return {
    id: m._id.toString(),
    groupId: m.group.toString(),
    sender: userRef(m.sender),
    body: m.body,
    createdAt: m.createdAt,
  };
}
