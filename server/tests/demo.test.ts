import { describe, expect, it } from 'vitest';
import { User } from '../src/models/User.js';
import { Group } from '../src/models/Group.js';
import { demoMeetingTime, refreshDemoGroupTimes, renameLegacyDemoAccount } from '../src/lib/demo.js';
import { makeCourse, useTestDb } from './helpers.js';

useTestDb();

const DAY = 24 * 60 * 60 * 1000;

async function setup(meetingTime: Date) {
  const course = await makeCourse();
  const alex = await User.create({ name: 'Alex Gator', email: 'alex@ufl.edu', passwordHash: 'x', emailVerified: true });
  const someone = await User.create({ name: 'Real Student', email: 'real@ufl.edu', passwordHash: 'x', emailVerified: true });
  const base = { course: course._id, location: 'Library West', capacity: 6, durationMins: 120 };
  const demo = await Group.create({ ...base, owner: alex._id, members: [alex._id], title: 'Fibonacci heaps + amortized analysis', meetingTime });
  // Same title, but not owned by a demo account: must never be touched.
  const real = await Group.create({ ...base, owner: someone._id, members: [someone._id], title: 'Fibonacci heaps + amortized analysis', meetingTime });
  return { demo, real };
}

describe('demo study groups', () => {
  it('schedules demo times about three weeks out, at 6 PM Eastern', () => {
    const t = demoMeetingTime(21, new Date('2026-12-14T15:00:00Z'));
    expect(t.toISOString()).toBe('2027-01-04T23:00:00.000Z');
  });

  it('moves an expired demo group into the future on startup, and leaves real groups alone', async () => {
    const past = new Date(Date.now() - 2 * DAY);
    const { demo, real } = await setup(past);

    expect(await refreshDemoGroupTimes()).toBe(1);
    const moved = await Group.findById(demo._id).lean();
    expect(moved!.meetingTime.getTime()).toBeGreaterThan(Date.now() + 14 * DAY);
    expect((await Group.findById(real._id).lean())!.meetingTime.getTime()).toBe(past.getTime());
  });

  it("doesn't touch demo groups that are still more than a week away, unless forced", async () => {
    const later = new Date(Date.now() + 10 * DAY);
    await setup(later);
    expect(await refreshDemoGroupTimes()).toBe(0);
    expect(await refreshDemoGroupTimes({ force: true })).toBe(1);
  });

  it('does nothing in a database without demo accounts', async () => {
    expect(await refreshDemoGroupTimes()).toBe(0);
  });

  it('renames the old Priya demo account to Nandani once, keeping the same account', async () => {
    const old = await User.create({ name: 'Priya Shah', email: 'priya@ufl.edu', passwordHash: 'x', emailVerified: true });
    expect(await renameLegacyDemoAccount()).toBe(true);
    const renamed = await User.findById(old._id).lean();
    expect(renamed).toMatchObject({ name: 'Nandani Rai', email: 'nandani@ufl.edu' });
    expect(await renameLegacyDemoAccount()).toBe(false); // already done
  });
});
