import type { Types } from 'mongoose';
import { displayCourseCode, normalizeCourseCode } from './auth.js';
import { Course, type ICourse } from '../models/Course.js';
import { notFound } from './errors.js';

/** Shapes sent to the client. Keeping them in one place keeps the API consistent. */

export function courseDTO(c: Pick<ICourse, '_id' | 'code' | 'title' | 'department'>) {
  return {
    id: c._id.toString(),
    code: c.code,
    displayCode: displayCourseCode(c.code),
    title: c.title,
    department: c.department ?? null,
  };
}

type PopulatedUser = { _id: Types.ObjectId; name: string; email?: string };

export function userRef(u: PopulatedUser | Types.ObjectId | null | undefined) {
  if (!u) return null;
  if ('name' in u) return { id: u._id.toString(), name: u.name };
  return { id: u.toString(), name: 'Unknown' };
}

export async function findCourseByCode(code: string | undefined) {
  const course = await Course.findOne({ code: normalizeCourseCode(code ?? '') });
  if (!course) throw notFound('Course not found');
  return course;
}
