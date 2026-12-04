import { Router } from 'express';
import { z } from 'zod';
import { Course } from '../models/Course.js';
import { User } from '../models/User.js';
import { Group } from '../models/Group.js';
import { Review } from '../models/Review.js';
import { Textbook } from '../models/Textbook.js';
import { requireAuth, uid } from '../middleware/auth.js';
import { parse } from '../middleware/validate.js';
import { escapeRegex, normalizeCourseCode } from '../lib/auth.js';
import { cached, safeInvalidate, type Cache } from '../lib/cache.js';
import { conflict } from '../lib/errors.js';
import { courseDTO, findCourseByCode } from '../lib/dto.js';
import { upcomingCutoff } from './groups.js';

const createSchema = z.object({
  code: z
    .string()
    .trim()
    .transform(normalizeCourseCode)
    .refine((c) => /^[A-Z]{3}\d{4}[A-Z]?$/.test(c), 'Use a UF course code like COP 5536'),
  title: z.string().trim().min(3).max(120),
  department: z.string().trim().max(80).optional(),
});

const listSchema = z.object({
  q: z.string().trim().max(60).optional().default(''),
});

const LIST_TTL = 300; // 5 min: the course catalogue changes rarely

export function coursesRouter(cache: Cache) {
  const r = Router();
  r.use(requireAuth);

  // Search by code ("cop55", "COP 5536") or by words in the title ("data structures").
  r.get('/', async (req, res) => {
    const { q } = parse(listSchema, req.query);
    const key = `courses:list:${q.toLowerCase()}`;
    const courses = await cached(cache, key, LIST_TTL, async () => {
      let filter = {};
      if (q) {
        const codePrefix = normalizeCourseCode(q);
        filter = {
          $or: [
            ...(codePrefix ? [{ code: { $regex: `^${escapeRegex(codePrefix)}` } }] : []),
            { title: { $regex: escapeRegex(q), $options: 'i' } },
          ],
        };
      }
      const docs = await Course.find(filter).sort({ code: 1 }).limit(50).lean();
      return docs.map(courseDTO);
    });
    res.json({ courses });
  });

  r.post('/', async (req, res) => {
    const body = parse(createSchema, req.body);
    if (await Course.exists({ code: body.code })) throw conflict('That course already exists');
    const course = await Course.create({ ...body, createdBy: uid(req) });
    await safeInvalidate(() => cache.delPrefix('courses:list:'));
    res.status(201).json({ course: courseDTO(course) });
  });

  r.get('/:code', async (req, res) => {
    const course = await findCourseByCode(req.params.code);
    const [students, upcomingGroups, reviewAgg, textbooks, me] = await Promise.all([
      User.countDocuments({ courses: course._id }),
      Group.countDocuments({ course: course._id, meetingTime: { $gte: upcomingCutoff() } }),
      Review.aggregate<{ count: number; avgRating: number }>([
        { $match: { course: course._id, hidden: false } },
        { $group: { _id: null, count: { $sum: 1 }, avgRating: { $avg: '$rating' } } },
      ]),
      Textbook.countDocuments({ course: course._id, status: 'available' }),
      User.findById(uid(req)).select('courses').lean(),
    ]);
    res.json({
      course: courseDTO(course),
      stats: {
        students,
        upcomingGroups,
        reviews: reviewAgg[0]?.count ?? 0,
        avgRating: reviewAgg[0] ? Math.round(reviewAgg[0].avgRating * 10) / 10 : null,
        textbooks,
      },
      enrolled: !!me?.courses.some((c) => c.equals(course._id)),
    });
  });

  // "Enroll" here means "add to my courses" so it shows on the dashboard.
  r.post('/:code/enroll', async (req, res) => {
    const course = await findCourseByCode(req.params.code);
    await User.updateOne({ _id: uid(req) }, { $addToSet: { courses: course._id } });
    res.json({ enrolled: true });
  });

  r.delete('/:code/enroll', async (req, res) => {
    const course = await findCourseByCode(req.params.code);
    await User.updateOne({ _id: uid(req) }, { $pull: { courses: course._id } });
    res.json({ enrolled: false });
  });

  return r;
}
