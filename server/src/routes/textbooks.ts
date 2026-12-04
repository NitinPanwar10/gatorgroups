import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { CONDITIONS, LISTING_STATUSES, LISTING_TYPES, Textbook, type ITextbook } from '../models/Textbook.js';
import { requireAuth, uid } from '../middleware/auth.js';
import { objectId, parse } from '../middleware/validate.js';
import { forbidden, notFound } from '../lib/errors.js';
import { findCourseByCode } from '../lib/dto.js';

const createSchema = z
  .object({
    title: z.string().trim().min(2).max(150),
    author: z.string().trim().max(100).optional(),
    edition: z.string().trim().max(30).optional(),
    isbn: z
      .string()
      .trim()
      .transform((s) => s.replace(/[-\s]/g, ''))
      .refine((s) => s === '' || /^(\d{9}[\dX]|\d{13})$/.test(s), 'ISBN must be 10 or 13 digits')
      .optional(),
    condition: z.enum(CONDITIONS),
    listingType: z.enum(LISTING_TYPES),
    price: z.coerce.number().min(0).max(1000).default(0),
    notes: z.string().trim().max(500).optional(),
  })
  // Only "sell" listings have a price.
  .transform((t) => ({ ...t, price: t.listingType === 'sell' ? t.price : 0, isbn: t.isbn || undefined }));

const updateSchema = z.object({
  status: z.enum(LISTING_STATUSES).optional(),
  price: z.coerce.number().min(0).max(1000).optional(),
  notes: z.string().trim().max(500).optional(),
});

const listSchema = z.object({
  status: z.enum([...LISTING_STATUSES, 'all']).default('available'),
});

type PopulatedTextbook = Omit<ITextbook, 'seller'> & {
  seller: { _id: Types.ObjectId; name: string; email: string };
};

function textbookDTO(t: PopulatedTextbook, viewerId: string) {
  return {
    id: t._id.toString(),
    title: t.title,
    author: t.author ?? null,
    edition: t.edition ?? null,
    isbn: t.isbn ?? null,
    condition: t.condition,
    listingType: t.listingType,
    price: t.price,
    notes: t.notes ?? null,
    status: t.status,
    createdAt: t.createdAt,
    // Logged-in UF students can contact the seller by their UF email.
    seller: { id: t.seller._id.toString(), name: t.seller.name, email: t.seller.email },
    isMine: t.seller._id.toString() === viewerId,
  };
}

async function loadTextbook(id: string) {
  const t = await Textbook.findById(id).populate('seller', 'name email').lean<PopulatedTextbook>();
  if (!t) throw notFound('Listing not found');
  return t;
}

/** Mounted at /api/courses/:code/textbooks */
export function courseTextbooksRouter() {
  const r = Router({ mergeParams: true });
  r.use(requireAuth);

  r.get('/', async (req, res) => {
    const course = await findCourseByCode((req.params as { code?: string }).code);
    const { status } = parse(listSchema, req.query);
    const listings = await Textbook.find({ course: course._id, ...(status === 'all' ? {} : { status }) })
      .sort({ createdAt: -1 })
      .limit(100)
      .populate('seller', 'name email')
      .lean<PopulatedTextbook[]>();
    res.json({ textbooks: listings.map((t) => textbookDTO(t, uid(req))) });
  });

  r.post('/', async (req, res) => {
    const course = await findCourseByCode((req.params as { code?: string }).code);
    const body = parse(createSchema, req.body);
    const created = await Textbook.create({ ...body, course: course._id, seller: uid(req) });
    res.status(201).json({ textbook: textbookDTO(await loadTextbook(created.id), uid(req)) });
  });

  return r;
}

/** Mounted at /api/textbooks */
export function textbooksRouter() {
  const r = Router();
  r.use(requireAuth);

  r.patch('/:id', async (req, res) => {
    const id = objectId(req.params.id, 'Listing');
    const body = parse(updateSchema, req.body);
    const t = await Textbook.findById(id);
    if (!t) throw notFound('Listing not found');
    if (!t.seller.equals(uid(req))) throw forbidden('Only the seller can change this listing');
    if (body.status) t.status = body.status;
    if (body.notes !== undefined) t.notes = body.notes;
    if (body.price !== undefined && t.listingType === 'sell') t.price = body.price;
    await t.save();
    res.json({ textbook: textbookDTO(await loadTextbook(id), uid(req)) });
  });

  r.delete('/:id', async (req, res) => {
    const t = await Textbook.findById(objectId(req.params.id, 'Listing'));
    if (!t) throw notFound('Listing not found');
    if (!t.seller.equals(uid(req))) throw forbidden('Only the seller can delete this listing');
    await t.deleteOne();
    res.status(204).end();
  });

  return r;
}
