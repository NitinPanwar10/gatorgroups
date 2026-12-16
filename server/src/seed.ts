/**
 * npm run seed            -> adds the starter course catalogue (safe to re-run)
 * npm run seed:demo      -> also adds demo users, groups, chat, reviews and textbooks
 *
 * The catalogue is a starting set; students can add any missing course in the app.
 * Demo professors are made-up names, so no real person gets fake reviews.
 */
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { config } from './config.js';
import { Course } from './models/Course.js';
import { User } from './models/User.js';
import { Group } from './models/Group.js';
import { Message } from './models/Message.js';
import { Review } from './models/Review.js';
import { Textbook } from './models/Textbook.js';
import { professorKey } from './routes/reviews.js';
import { DEMO_GROUPS, demoMeetingTime, refreshDemoGroupTimes, renameLegacyDemoAccount } from './lib/demo.js';

const COURSES: [code: string, title: string, department: string][] = [
  ['COP3502C', 'Programming Fundamentals 1', 'CISE'],
  ['COP3503C', 'Programming Fundamentals 2', 'CISE'],
  ['COP3530', 'Data Structures and Algorithms', 'CISE'],
  ['COT3100', 'Applications of Discrete Structures', 'CISE'],
  ['CDA3101', 'Introduction to Computer Organization', 'CISE'],
  ['CEN3031', 'Introduction to Software Engineering', 'CISE'],
  ['CIS4301', 'Information and Database Systems 1', 'CISE'],
  ['COP4533', 'Algorithm Abstraction and Design', 'CISE'],
  ['COP4600', 'Operating Systems', 'CISE'],
  ['COP5536', 'Advanced Data Structures', 'CISE'],
  ['COT5405', 'Analysis of Algorithms', 'CISE'],
  ['COP5615', 'Distributed Operating System Principles', 'CISE'],
  ['COP5725', 'Database Management Systems', 'CISE'],
  ['CAP5771', 'Introduction to Data Science', 'CISE'],
  ['CAP6610', 'Machine Learning', 'CISE'],
  ['CEN5035', 'Software Engineering', 'CISE'],
  ['CNT5106C', 'Computer Networks', 'CISE'],
  ['MAC2311', 'Analytic Geometry and Calculus 1', 'Mathematics'],
  ['MAC2312', 'Analytic Geometry and Calculus 2', 'Mathematics'],
  ['STA3032', 'Engineering Statistics', 'Statistics'],
  ['PHY2048', 'Physics with Calculus 1', 'Physics'],
  ['CHM2045', 'General Chemistry 1', 'Chemistry'],
  ['ECO2013', 'Principles of Macroeconomics', 'Economics'],
  ['ENC1101', 'Expository and Argumentative Writing', 'English'],
];

async function seedCourses() {
  for (const [code, title, department] of COURSES) {
    await Course.updateOne({ code }, { $setOnInsert: { code, title, department } }, { upsert: true });
  }
  console.log(`[seed] ${COURSES.length} courses ready`);
}

async function seedDemo() {
  // Older databases have the second demo account as priya@ufl.edu: rename it instead of adding a new one.
  await renameLegacyDemoAccount();
  const passwordHash = await bcrypt.hash('password123', 10);
  const people = [
    { name: 'Alex Gator', email: 'alex@ufl.edu', major: 'Computer Science' },
    { name: 'Nandani Rai', email: 'nandani@ufl.edu', major: 'Computer Science' },
    { name: 'Marcus Lee', email: 'marcus@ufl.edu', major: 'Computer Engineering' },
  ];
  const [ads, algo, dist] = await Promise.all(
    ['COP5536', 'COT5405', 'COP5615'].map((code) => Course.findOne({ code }).orFail()),
  );
  const users = [];
  for (const p of people) {
    users.push(
      await User.findOneAndUpdate(
        { email: p.email },
        {
          $setOnInsert: { ...p, passwordHash },
          // Demo accounts skip email verification so anyone can try the app.
          $set: { emailVerified: true },
          $addToSet: { courses: { $each: [ads._id, algo._id, dist._id] } },
        },
        { upsert: true, returnDocument: 'after' },
      ),
    );
  }
  const [alex, nandani, marcus] = users as [NonNullable<(typeof users)[0]>, NonNullable<(typeof users)[0]>, NonNullable<(typeof users)[0]>];

  // Demo study groups: create any that are missing, then schedule all of them a
  // few weeks ahead (see lib/demo.ts). Re-running the seed refreshes the times.
  const byEmail = new Map(users.map((u) => [u!.email, u!._id]));
  const courseByCode = new Map([ads, algo, dist].map((c) => [c.code, c._id]));
  for (const spec of DEMO_GROUPS) {
    const owner = byEmail.get(spec.owner)!;
    const { owner: _o, members, course, daysAhead, ...fields } = spec;
    const existing = await Group.findOne({ owner, title: spec.title });
    if (existing) continue;
    const group = await Group.create({
      ...fields,
      course: courseByCode.get(course),
      owner,
      members: members.map((e) => byEmail.get(e)!),
      meetingTime: demoMeetingTime(daysAhead),
    });
    if (spec.title.startsWith('Fibonacci')) {
      await Message.create([
        { group: group._id, sender: alex._id, body: 'Hey! I booked a table near the windows.' },
        { group: group._id, sender: nandani._id, body: "Nice. I'll bring the Fall 2023 exam." },
      ]);
    }
  }
  const moved = await refreshDemoGroupTimes({ force: true });
  console.log(`[seed] demo groups scheduled about 3 weeks ahead (${moved} moved)`);

  if (!(await Review.exists({ course: ads._id }))) {
    const reviews = [
      { author: alex, professor: 'Dr. Jordan Rivera', rating: 5, difficulty: 4, workloadHours: 10, wouldTakeAgain: true, comment: 'Hard but you really learn the data structures. Do the practice exams.' },
      { author: nandani, professor: 'Dr. Jordan Rivera', rating: 4, difficulty: 5, workloadHours: 12, wouldTakeAgain: true, comment: 'Exams are about tracing operations by hand. The programming project takes longer than you think.' },
      { author: marcus, professor: 'Dr. Sam Patel', rating: 3, difficulty: 3, workloadHours: 7, wouldTakeAgain: false, comment: 'Lectures move fast. Read the slides before class.' },
    ];
    await Review.create(
      reviews.map((r) => ({
        ...r,
        author: r.author._id,
        course: ads._id,
        semester: 'Fall 2026',
        professorKey: professorKey(r.professor),
      })),
    );
  }

  if (!(await Textbook.exists({ course: ads._id }))) {
    await Textbook.create([
      { course: ads._id, seller: marcus._id, title: 'Fundamentals of Data Structures in C++', author: 'Horowitz, Sahni, Mehta', edition: '2nd', condition: 'good', listingType: 'sell', price: 35, notes: 'Some highlighting in chapters 9–10.' },
      { course: algo._id, seller: nandani._id, title: 'Algorithm Design', author: 'Kleinberg, Tardos', condition: 'like_new', listingType: 'lend', price: 0, notes: 'Happy to lend for the semester.' },
    ]);
  }
  console.log('[seed] demo data ready. Log in as alex@ufl.edu / password123');
}

async function main() {
  await mongoose.connect(config.mongoUrl);
  await seedCourses();
  if (process.argv.includes('--demo')) await seedDemo();
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect();
  process.exit(1);
});
