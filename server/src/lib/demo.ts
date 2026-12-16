import { User } from '../models/User.js';
import { Group } from '../models/Group.js';
import { logger } from './logger.js';

/**
 * Demo study groups for the public demo accounts (Alex, Nandani, Marcus).
 *
 * Groups disappear from the app a few hours after their meeting time, so fixed
 * demo times would leave the demo empty within days. Instead the groups are
 * always scheduled a few weeks ahead:
 *  - `npm run seed:demo` creates them and resets their times;
 *  - the server moves them forward on startup if they're less than a week away.
 *    Render's free plan restarts the server every time it wakes from sleep,
 *    so the live demo never runs out of groups.
 *
 * Only groups owned by the demo accounts are ever touched.
 */
export const DEMO_EMAILS = ['alex@ufl.edu', 'nandani@ufl.edu', 'marcus@ufl.edu'] as const;
type DemoEmail = (typeof DEMO_EMAILS)[number];

export interface DemoGroupSpec {
  title: string;
  course: string;
  owner: DemoEmail;
  members: DemoEmail[];
  /** How many days ahead to schedule it. */
  daysAhead: number;
  description?: string;
  durationMins: number;
  isOnline: boolean;
  location?: string;
  meetingLink?: string;
  capacity: number;
}

export const DEMO_GROUPS: DemoGroupSpec[] = [
  {
    title: 'Fibonacci heaps + amortized analysis',
    course: 'COP5536',
    owner: 'alex@ufl.edu',
    members: ['alex@ufl.edu', 'nandani@ufl.edu'],
    daysAhead: 21,
    description: 'Working through past exam questions before the exam. Bring your notes.',
    durationMins: 120,
    isOnline: false,
    location: 'Marston Science Library, 2nd floor',
    capacity: 6,
  },
  {
    title: 'Late-night B+ tree practice',
    course: 'COP5536',
    owner: 'nandani@ufl.edu',
    members: ['nandani@ufl.edu'],
    daysAhead: 23,
    durationMins: 90,
    isOnline: true,
    meetingLink: 'https://ufl.zoom.us/j/0000000000',
    capacity: 10,
  },
  {
    title: 'Network flow reductions',
    course: 'COT5405',
    owner: 'marcus@ufl.edu',
    members: ['marcus@ufl.edu', 'alex@ufl.edu'],
    daysAhead: 25,
    durationMins: 90,
    isOnline: false,
    location: 'CSE Building, E404',
    capacity: 5,
  },
];

/** `daysAhead` days from now at 6 PM Eastern (23:00 UTC), so times look natural. */
export function demoMeetingTime(daysAhead: number, now = new Date()): Date {
  const d = new Date(now);
  d.setUTCDate(d.getUTCDate() + daysAhead);
  d.setUTCHours(23, 0, 0, 0);
  return d;
}

const REFRESH_WHEN_WITHIN_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Moves demo groups forward.
 * @param force  true: reset every demo group's time (used by the seed);
 *               false: only groups meeting within a week, or already past (used on startup).
 * @returns how many groups were moved.
 */
export async function refreshDemoGroupTimes({ force = false } = {}): Promise<number> {
  const owners = await User.find({ email: { $in: DEMO_EMAILS } }).select('_id email').lean();
  const ownerId = new Map(owners.map((u) => [u.email, u._id]));
  let moved = 0;
  for (const spec of DEMO_GROUPS) {
    const owner = ownerId.get(spec.owner);
    if (!owner) continue; // demo data not seeded in this database
    const filter = force
      ? { owner, title: spec.title }
      : { owner, title: spec.title, meetingTime: { $lt: new Date(Date.now() + REFRESH_WHEN_WITHIN_MS) } };
    const res = await Group.updateMany(filter, { $set: { meetingTime: demoMeetingTime(spec.daysAhead) } });
    moved += res.modifiedCount;
  }
  return moved;
}

/**
 * The second demo account used to be "Priya Shah" (priya@ufl.edu). Rename it in
 * place, so its groups, chat messages, reviews and listings carry over.
 * Does nothing once renamed, or if the new account already exists.
 */
export async function renameLegacyDemoAccount(): Promise<boolean> {
  if (await User.exists({ email: 'nandani@ufl.edu' })) return false;
  const res = await User.updateOne({ email: 'priya@ufl.edu' }, { $set: { email: 'nandani@ufl.edu', name: 'Nandani Rai' } });
  return res.modifiedCount > 0;
}

/** Called on server start. Never blocks startup or crashes it. */
export function refreshDemoGroupsInBackground() {
  renameLegacyDemoAccount()
    .then((renamed) => renamed && logger.info('renamed demo account priya@ufl.edu to nandani@ufl.edu'))
    .then(() => refreshDemoGroupTimes())
    .then((n) => n > 0 && logger.info(`moved ${n} demo group(s) a few weeks ahead`))
    .catch((err) => logger.warn({ err }, 'could not refresh demo groups'));
}
