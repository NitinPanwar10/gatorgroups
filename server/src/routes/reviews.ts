import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { Review, type IReview } from '../models/Review.js';
import { requireAuth, uid } from '../middleware/auth.js';
import { objectId, parse } from '../middleware/validate.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { findCourseByCode } from '../lib/dto.js';
import { cached, safeInvalidate, type Cache } from '../lib/cache.js';
import { config } from '../config.js';

/** "Dr. Sartaj  Sahni" and "sartaj sahni" count as the same professor. */
export function professorKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/^(dr|prof|professor)\.?\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const createSchema = z.object({
  professor: z.string().trim().min(2).max(80),
  semester: z
    .string()
    .trim()
    .regex(/^(Spring|Summer|Fall) \d{4}$/, 'Use a semester like "Fall 2026"'),
  rating: z.coerce.number().int().min(1).max(5),
  difficulty: z.coerce.number().int().min(1).max(5),
  workloadHours: z.coerce.number().min(0).max(60),
  wouldTakeAgain: z.boolean(),
  comment: z.string().trim().max(2000).optional(),
});

const listSchema = z.object({
  professor: z.string().trim().max(80).optional(),
});

const SUMMARY_TTL = 600; // 10 min, and invalidated on every write anyway
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Reviews are anonymous: the author is never sent to other students. */
function reviewDTO(r: IReview, viewerId: string) {
  return {
    id: r._id.toString(),
    professor: r.professor,
    semester: r.semester,
    rating: r.rating,
    difficulty: r.difficulty,
    workloadHours: r.workloadHours,
    wouldTakeAgain: r.wouldTakeAgain,
    comment: r.comment ?? null,
    createdAt: r.createdAt,
    isMine: r.author.toString() === viewerId,
    reportedByMe: r.reports.some((u) => u.toString() === viewerId),
  };
}

interface Agg {
  _id: string | null;
  professor?: string;
  count: number;
  rating: number;
  difficulty: number;
  workloadHours: number;
  takeAgain: number;
}

async function computeSummary(courseId: Types.ObjectId) {
  const match = { $match: { course: courseId, hidden: false } };
  const stats = {
    count: { $sum: 1 },
    rating: { $avg: '$rating' },
    difficulty: { $avg: '$difficulty' },
    workloadHours: { $avg: '$workloadHours' },
    takeAgain: { $avg: { $cond: ['$wouldTakeAgain', 1, 0] } },
  };
  const [overall, byProfessor] = await Promise.all([
    Review.aggregate<Agg>([match, { $group: { _id: null, ...stats } }]),
    Review.aggregate<Agg>([
      match,
      { $sort: { createdAt: 1 } },
      { $group: { _id: '$professorKey', professor: { $first: '$professor' }, ...stats } },
      { $sort: { count: -1, rating: -1 } },
    ]),
  ]);
  const shape = (a: Agg) => ({
    count: a.count,
    rating: round1(a.rating),
    difficulty: round1(a.difficulty),
    workloadHours: round1(a.workloadHours),
    wouldTakeAgainPct: Math.round(a.takeAgain * 100),
  });
  return {
    overall: overall[0] ? shape(overall[0]) : null,
    professors: byProfessor.map((p) => ({ key: p._id as string, name: p.professor!, ...shape(p) })),
  };
}

const summaryKey = (courseId: Types.ObjectId | string) => `reviews:summary:${courseId.toString()}`;

/** Mounted at /api/courses/:code/reviews */
export function courseReviewsRouter(cache: Cache) {
  const r = Router({ mergeParams: true });
  r.use(requireAuth);

  r.get('/', async (req, res) => {
    const course = await findCourseByCode((req.params as { code?: string }).code);
    const { professor } = parse(listSchema, req.query);
    const [summary, reviews] = await Promise.all([
      cached(cache, summaryKey(course._id), SUMMARY_TTL, () => computeSummary(course._id)),
      Review.find({
        course: course._id,
        hidden: false,
        ...(professor ? { professorKey: professorKey(professor) } : {}),
      })
        .sort({ createdAt: -1 })
        .limit(100)
        .lean<IReview[]>(),
    ]);
    res.json({ summary, reviews: reviews.map((rv) => reviewDTO(rv, uid(req))) });
  });

  r.post('/', async (req, res) => {
    const course = await findCourseByCode((req.params as { code?: string }).code);
    const body = parse(createSchema, req.body);
    const key = professorKey(body.professor);
    if (await Review.exists({ course: course._id, author: uid(req), professorKey: key })) {
      throw conflict('You already reviewed this course with this professor. Delete it to write a new one.');
    }
    const review = await Review.create({ ...body, professorKey: key, course: course._id, author: uid(req) });
    await safeInvalidate(() => cache.del(summaryKey(course._id)));
    res.status(201).json({ review: reviewDTO(review.toObject(), uid(req)) });
  });

  return r;
}

/** Mounted at /api/reviews */
export function reviewsRouter(cache: Cache) {
  const r = Router();
  r.use(requireAuth);

  r.delete('/:id', async (req, res) => {
    const review = await Review.findById(objectId(req.params.id, 'Review'));
    if (!review) throw notFound('Review not found');
    if (!review.author.equals(uid(req))) throw forbidden('You can only delete your own reviews');
    await review.deleteOne();
    await safeInvalidate(() => cache.del(summaryKey(review.course)));
    res.status(204).end();
  });

  // Each student can report a review once. At the threshold it is hidden automatically.
  r.post('/:id/report', async (req, res) => {
    const id = objectId(req.params.id, 'Review');
    const me = uid(req);
    const existing = await Review.findById(id).lean();
    if (!existing) throw notFound('Review not found');
    if (existing.author.equals(me)) throw badRequest("You can't report your own review");

    const updated = await Review.findByIdAndUpdate(id, { $addToSet: { reports: me } }, { returnDocument: 'after' });
    if (!updated) throw notFound('Review not found');
    if (!updated.hidden && updated.reports.length >= config.reviewReportThreshold) {
      updated.hidden = true;
      await updated.save();
      await safeInvalidate(() => cache.del(summaryKey(updated.course)));
    }
    res.json({ reported: true, hidden: updated.hidden });
  });

  return r;
}
