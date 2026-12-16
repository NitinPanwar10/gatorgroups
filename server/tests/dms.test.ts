import { describe, expect, it } from 'vitest';
import { Conversation } from '../src/models/Conversation.js';
import { ConversationReport } from '../src/models/DirectMessage.js';
import { Textbook } from '../src/models/Textbook.js';
import { REQUEST_MESSAGE_LIMIT } from '../src/routes/dms.js';
import { inHours, makeApp, makeCourse, signUp, useTestDb } from './helpers.js';

useTestDb();

type Agent = Awaited<ReturnType<typeof signUp>>;

/** Two students who are both in a study group. */
async function groupMates(app: ReturnType<typeof makeApp>['app']) {
  await makeCourse();
  const alice = await signUp(app, 'Alice');
  const bob = await signUp(app, 'Bob');
  const { body } = await alice.post('/api/courses/COP5536/groups', {
    title: 'Heaps',
    meetingTime: inHours(5),
    location: 'Library West',
  });
  await bob.post(`/api/groups/${body.group.id}/join`);
  return { alice, bob, groupId: body.group.id as string };
}

const open = (from: Agent, to: Agent, extra: object = {}) => from.post('/api/dms', { userId: to.user.id, ...extra });
const send = (from: Agent, convId: string, body: string) => from.post(`/api/dms/${convId}/messages`, { body });

describe('direct messages: who can message whom', () => {
  it('lets study group members message each other right away', async () => {
    const { app } = makeApp();
    const { alice, bob } = await groupMates(app);
    const res = await open(alice, bob);
    expect(res.status).toBe(201);
    expect(res.body.conversation).toMatchObject({ status: 'active', other: { name: 'Bob' }, context: 'Study group: Heaps' });
  });

  it('lets a buyer message a textbook seller from the listing', async () => {
    const { app } = makeApp();
    const course = await makeCourse();
    const seller = await signUp(app, 'Seller');
    const buyer = await signUp(app, 'Buyer');
    const book = await Textbook.create({
      course: course._id,
      seller: seller.user.id,
      title: 'Algorithm Design',
      condition: 'good',
      listingType: 'sell',
      price: 30,
    });
    const res = await open(buyer, seller, { textbookId: book._id.toString() });
    expect(res.status).toBe(201);
    expect(res.body.conversation).toMatchObject({ status: 'active', context: 'Textbook: Algorithm Design' });
  });

  it('turns a message to a classmate you share no group with into a request', async () => {
    const { app } = makeApp();
    await makeCourse();
    const a = await signUp(app, 'Ana');
    const b = await signUp(app, 'Ben');
    await a.post('/api/courses/COP5536/enroll');
    await b.post('/api/courses/COP5536/enroll');
    const res = await open(a, b);
    expect(res.body.conversation).toMatchObject({ status: 'request_sent', context: 'Classmates in COP 5536' });
  });

  it("refuses strangers, yourself, and people who don't exist", async () => {
    const { app } = makeApp();
    const a = await signUp(app);
    const stranger = await signUp(app);
    expect((await open(a, stranger)).status).toBe(403);
    expect((await open(a, a)).status).toBe(400);
    expect((await a.post('/api/dms', { userId: '0123456789abcdef01234567' })).status).toBe(404);
    expect((await a.post('/api/dms', { userId: 'nope' })).status).toBe(404);
  });

  it('reuses one thread per pair, even when both open it at the same moment', async () => {
    const { app } = makeApp();
    const { alice, bob } = await groupMates(app);
    const [x, y] = await Promise.all([open(alice, bob), open(bob, alice)]);
    expect(x.body.conversation.id).toBe(y.body.conversation.id);
    expect((await open(alice, bob)).body.conversation.id).toBe(x.body.conversation.id);
    expect(await Conversation.countDocuments()).toBe(1);
  });
});

describe('direct messages: sending, unread counts and history', () => {
  it('delivers messages, counts unread for the other person, and clears it on read', async () => {
    const { app } = makeApp();
    const { alice, bob } = await groupMates(app);
    const conv = (await open(alice, bob)).body.conversation.id;

    // An empty thread is only visible to whoever opened it.
    expect((await bob.get('/api/dms')).body.chats).toHaveLength(0);

    await send(alice, conv, 'hey bob');
    await send(alice, conv, 'are you coming?');

    const inbox = (await bob.get('/api/dms')).body;
    expect(inbox.unread).toBe(2);
    expect(inbox.chats[0]).toMatchObject({ unread: 2, lastMessage: { body: 'are you coming?', fromMe: false } });
    expect((await bob.get('/api/dms/unread')).body.count).toBe(2);
    expect((await alice.get('/api/dms/unread')).body.count).toBe(0); // sending doesn't count for yourself

    await bob.post(`/api/dms/${conv}/read`);
    expect((await bob.get('/api/dms/unread')).body.count).toBe(0);

    await send(bob, conv, 'yes!');
    expect((await alice.get('/api/dms/unread')).body.count).toBe(1);

    const history = await bob.get(`/api/dms/${conv}/messages`);
    expect(history.body.messages.map((m: { body: string }) => m.body)).toEqual(['hey bob', 'are you coming?', 'yes!']);
  });

  it("hides threads from people who aren't in them", async () => {
    const { app } = makeApp();
    const { alice, bob } = await groupMates(app);
    const eve = await signUp(app, 'Eve');
    const conv = (await open(alice, bob)).body.conversation.id;
    await send(alice, conv, 'secret');
    expect((await eve.get(`/api/dms/${conv}/messages`)).status).toBe(404);
    expect((await send(eve, conv, 'hi')).status).toBe(404);
    expect((await eve.get(`/api/dms/${conv}`)).status).toBe(404);
  });

  it('validates message length', async () => {
    const { app } = makeApp();
    const { alice, bob } = await groupMates(app);
    const conv = (await open(alice, bob)).body.conversation.id;
    expect((await send(alice, conv, '   ')).status).toBe(400);
    expect((await send(alice, conv, 'x'.repeat(2001))).status).toBe(400);
  });
});

describe('direct messages: requests, blocking and reports', () => {
  async function classmates(app: ReturnType<typeof makeApp>['app']) {
    await makeCourse();
    const a = await signUp(app, 'Ana');
    const b = await signUp(app, 'Ben');
    await a.post('/api/courses/COP5536/enroll');
    await b.post('/api/courses/COP5536/enroll');
    const conv = (await open(a, b)).body.conversation.id as string;
    return { a, b, conv };
  }

  it('shows a request under Requests, caps it, and opens up once accepted', async () => {
    const { app } = makeApp();
    const { a, b, conv } = await classmates(app);
    for (let i = 0; i < REQUEST_MESSAGE_LIMIT; i++) expect((await send(a, conv, `hi ${i}`)).status).toBe(201);
    const capped = await send(a, conv, 'one more');
    expect(capped.status).toBe(429);
    expect(capped.body.code).toBe('REQUEST_LIMIT');

    const inbox = (await b.get('/api/dms')).body;
    expect(inbox.chats).toHaveLength(0);
    expect(inbox.requests[0]).toMatchObject({ status: 'request_received', other: { name: 'Ana' } });

    expect((await a.post(`/api/dms/${conv}/accept`)).status).toBe(400); // only the recipient can accept
    expect((await b.post(`/api/dms/${conv}/accept`)).body.conversation.status).toBe('active');
    expect((await send(a, conv, 'thanks for accepting')).status).toBe(201);
  });

  it('treats a reply as accepting the request', async () => {
    const { app } = makeApp();
    const { a, b, conv } = await classmates(app);
    await send(a, conv, 'hi');
    expect((await send(b, conv, 'hey!')).status).toBe(201);
    expect((await a.get(`/api/dms/${conv}`)).body.conversation.status).toBe('active');
  });

  it('stops all messages after a decline, and hides it from the person who declined', async () => {
    const { app } = makeApp();
    const { a, b, conv } = await classmates(app);
    await send(a, conv, 'hi');
    await b.post(`/api/dms/${conv}/decline`);
    const res = await send(a, conv, 'please?');
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/declined/);
    const inbox = (await b.get('/api/dms')).body;
    expect(inbox.requests).toHaveLength(0);
    expect(inbox.unread).toBe(0);
  });

  it('blocking stops messages in both directions and new threads, until unblocked', async () => {
    const { app } = makeApp();
    const { alice, bob } = await groupMates(app);
    const conv = (await open(alice, bob)).body.conversation.id;
    await send(alice, conv, 'hello');

    await bob.post(`/api/dms/${conv}/block`);
    expect((await send(alice, conv, 'hello?')).status).toBe(403);
    expect((await send(bob, conv, 'bye')).status).toBe(403);
    expect((await open(alice, bob)).status).toBe(403);
    expect((await bob.get(`/api/dms/${conv}`)).body.conversation.blockedByMe).toBe(true);

    await bob.post(`/api/dms/${conv}/unblock`);
    expect((await send(alice, conv, 'hello again')).status).toBe(201);
  });

  it('records one report per person per thread', async () => {
    const { app } = makeApp();
    const { alice, bob } = await groupMates(app);
    const conv = (await open(alice, bob)).body.conversation.id;
    expect((await bob.post(`/api/dms/${conv}/report`, { reason: 'spam' })).status).toBe(201);
    expect((await bob.post(`/api/dms/${conv}/report`, { reason: 'spam' })).status).toBe(409);
    const report = await ConversationReport.findOne().lean();
    expect(report?.reported.toString()).toBe(alice.user.id);
  });
});
