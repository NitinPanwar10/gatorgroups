import { Router } from 'express';
import { User } from '../models/User.js';
import { Group } from '../models/Group.js';
import { Textbook } from '../models/Textbook.js';
import type { ICourse } from '../models/Course.js';
import { requireAuth, uid } from '../middleware/auth.js';
import { notFound } from '../lib/errors.js';
import { courseDTO } from '../lib/dto.js';
import { groupDTO, upcomingCutoff } from './groups.js';

/** Mounted at /api/me */
export function meRouter() {
  const r = Router();
  r.use(requireAuth);

  r.get('/dashboard', async (req, res) => {
    const me = uid(req);
    const [user, groups, listings] = await Promise.all([
      User.findById(me).populate<{ courses: ICourse[] }>('courses').lean(),
      Group.find({ members: me, meetingTime: { $gte: upcomingCutoff() } })
        .sort({ meetingTime: 1 })
        .limit(20)
        .populate('course')
        .populate('owner', 'name')
        .lean(),
      Textbook.countDocuments({ seller: me, status: 'available' }),
    ]);
    if (!user) throw notFound('User not found');
    res.json({
      courses: user.courses.map(courseDTO).sort((a, b) => a.code.localeCompare(b.code)),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      groups: groups.map((g) => groupDTO(g as any, me)),
      activeListings: listings,
    });
  });

  return r;
}
