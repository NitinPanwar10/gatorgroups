import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { Message } from '../src/models/Message.js';
import { inHours, makeApp, makeCourse, signUp, useTestDb } from './helpers.js';

useTestDb();

const inPerson = (extra: object = {}) => ({
  title: 'Fibonacci heap practice',
  meetingTime: inHours(24),
  location: 'Marston Library',
  capacity: 3,
  ...extra,
});

describe('study groups', () => {
  it('validates new groups', async () => {
    const { app } = makeApp();
    const me = await signUp(app);
    await makeCourse();
    const url = '/api/courses/COP5536/groups';

    const past = await me.post(url, inPerson({ meetingTime: inHours(-5) }));
    expect(past.status).toBe(400);
    expect(past.body.details.meetingTime).toBeDefined();

    const noPlace = await me.post(url, inPerson({ location: undefined }));
    expect(noPlace.body.details.location).toBeDefined();

    const onlineNoLink = await me.post(url, inPerson({ isOnline: true, location: undefined }));
    expect(onlineNoLink.body.details.meetingLink).toBeDefined();

    expect((await me.post('/api/courses/NOP0000/groups', inPerson())).status).toBe(404);
  });

  it('creates a group with the creator as owner and member, and enrolls them', async () => {
    const { app } = makeApp();
    const me = await signUp(app, 'Owner');
    await makeCourse();

    const res = await me.post('/api/courses/COP5536/groups', inPerson());
    expect(res.status).toBe(201);
    expect(res.body.group).toMatchObject({ isOwner: true, isMember: true, memberCount: 1, owner: { name: 'Owner' } });

    const list = await me.get('/api/courses/COP5536/groups');
    expect(list.body.groups).toHaveLength(1);
    expect((await me.get('/api/courses/COP5536')).body.enrolled).toBe(true);
  });

  it('hides the meeting link from non-members', async () => {
    const { app } = makeApp();
    const owner = await signUp(app);
    const other = await signUp(app);
    await makeCourse();
    const link = 'https://ufl.zoom.us/j/123';
    const { body } = await owner.post(
      '/api/courses/COP5536/groups',
      inPerson({ isOnline: true, meetingLink: link, location: undefined }),
    );

    expect((await owner.get(`/api/groups/${body.group.id}`)).body.group.meetingLink).toBe(link);
    expect((await other.get(`/api/groups/${body.group.id}`)).body.group.meetingLink).toBeNull();
    await other.post(`/api/groups/${body.group.id}/join`);
    expect((await other.get(`/api/groups/${body.group.id}`)).body.group.meetingLink).toBe(link);
  });

  it('enforces capacity, even when people join at the same moment', async () => {
    const { app } = makeApp();
    const owner = await signUp(app);
    await makeCourse();
    const { body } = await owner.post('/api/courses/COP5536/groups', inPerson({ capacity: 3 }));
    const id = body.group.id;

    // 5 students race for the 2 free seats.
    const racers = await Promise.all([1, 2, 3, 4, 5].map(() => signUp(app)));
    const results = await Promise.all(racers.map((r) => r.post(`/api/groups/${id}/join`)));
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 200, 409, 409, 409]);
    expect((await owner.get(`/api/groups/${id}`)).body.group.memberCount).toBe(3);

    expect((await owner.post(`/api/groups/${id}/join`)).body.error).toMatch(/already/);
  });

  it('hands ownership over when the owner leaves, and deletes the group when the last member leaves', async () => {
    const { app } = makeApp();
    const owner = await signUp(app, 'First');
    const second = await signUp(app, 'Second');
    await makeCourse();
    const { body } = await owner.post('/api/courses/COP5536/groups', inPerson());
    const id = body.group.id;
    await second.post(`/api/groups/${id}/join`);

    expect((await owner.post(`/api/groups/${id}/leave`)).body.deleted).toBe(false);
    const after = await second.get(`/api/groups/${id}`);
    expect(after.body.group).toMatchObject({ isOwner: true, memberCount: 1, owner: { name: 'Second' } });

    expect((await second.post(`/api/groups/${id}/leave`)).body.deleted).toBe(true);
    expect((await second.get(`/api/groups/${id}`)).status).toBe(404);
  });

  it('only lets the owner delete, and removes the chat with it', async () => {
    const { app } = makeApp();
    const owner = await signUp(app);
    const member = await signUp(app);
    await makeCourse();
    const { body } = await owner.post('/api/courses/COP5536/groups', inPerson());
    const id = body.group.id;
    await member.post(`/api/groups/${id}/join`);
    await Message.create({ group: id, sender: member.user.id, body: 'hi' });

    expect((await member.del(`/api/groups/${id}`)).status).toBe(403);
    expect((await owner.del(`/api/groups/${id}`)).status).toBe(204);
    expect(await Message.countDocuments({ group: id })).toBe(0);
  });

  it('only shows chat history to members, oldest first, with paging', async () => {
    const { app } = makeApp();
    const owner = await signUp(app);
    const outsider = await signUp(app);
    await makeCourse();
    const { body } = await owner.post('/api/courses/COP5536/groups', inPerson());
    const id = body.group.id;
    const base = Date.now() - 60_000;
    // Raw driver insert, so Mongoose's automatic timestamps don't overwrite our createdAt values.
    await Message.collection.insertMany(
      Array.from({ length: 5 }, (_, i) => ({
        group: new Types.ObjectId(id),
        sender: new Types.ObjectId(owner.user.id),
        body: `m${i}`,
        createdAt: new Date(base + i * 1000),
      })),
    );

    expect((await outsider.get(`/api/groups/${id}/messages`)).status).toBe(403);

    const page1 = await owner.get(`/api/groups/${id}/messages?limit=3`);
    expect(page1.body.messages.map((m: { body: string }) => m.body)).toEqual(['m2', 'm3', 'm4']);
    expect(page1.body.hasMore).toBe(true);

    const before = page1.body.messages[0].createdAt;
    const page2 = await owner.get(`/api/groups/${id}/messages?limit=3&before=${encodeURIComponent(before)}`);
    expect(page2.body.messages.map((m: { body: string }) => m.body)).toEqual(['m0', 'm1']);
    expect(page2.body.hasMore).toBe(false);
  });

  it('returns 404 for malformed ids instead of crashing', async () => {
    const { app } = makeApp();
    const me = await signUp(app);
    expect((await me.get('/api/groups/not-an-id')).status).toBe(404);
  });
});
