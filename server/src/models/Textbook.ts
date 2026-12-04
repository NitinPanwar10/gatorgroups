import { Schema, model, Types } from 'mongoose';

export const CONDITIONS = ['new', 'like_new', 'good', 'fair', 'poor'] as const;
export const LISTING_TYPES = ['sell', 'lend', 'free'] as const;
export const LISTING_STATUSES = ['available', 'gone'] as const;

export interface ITextbook {
  _id: Types.ObjectId;
  course: Types.ObjectId;
  seller: Types.ObjectId;
  title: string;
  author?: string;
  edition?: string;
  isbn?: string;
  condition: (typeof CONDITIONS)[number];
  listingType: (typeof LISTING_TYPES)[number];
  price: number;
  notes?: string;
  status: (typeof LISTING_STATUSES)[number];
  createdAt: Date;
  updatedAt: Date;
}

const textbookSchema = new Schema<ITextbook>(
  {
    course: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
    seller: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: true, trim: true, maxlength: 150 },
    author: { type: String, trim: true, maxlength: 100 },
    edition: { type: String, trim: true, maxlength: 30 },
    isbn: { type: String, trim: true, maxlength: 20 },
    condition: { type: String, enum: CONDITIONS, required: true },
    listingType: { type: String, enum: LISTING_TYPES, required: true },
    price: { type: Number, required: true, min: 0, max: 1000, default: 0 },
    notes: { type: String, trim: true, maxlength: 500 },
    status: { type: String, enum: LISTING_STATUSES, default: 'available' },
  },
  { timestamps: true },
);

textbookSchema.index({ course: 1, status: 1, createdAt: -1 });

export const Textbook = model<ITextbook>('Textbook', textbookSchema);
