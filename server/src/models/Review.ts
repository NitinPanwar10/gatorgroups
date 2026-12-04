import { Schema, model, Types } from 'mongoose';

export interface IReview {
  _id: Types.ObjectId;
  course: Types.ObjectId;
  author: Types.ObjectId;
  professor: string;
  /** Lowercased professor name, used for grouping and the one-review rule. */
  professorKey: string;
  semester: string;
  rating: number;
  difficulty: number;
  workloadHours: number;
  wouldTakeAgain: boolean;
  comment?: string;
  reports: Types.ObjectId[];
  hidden: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const reviewSchema = new Schema<IReview>(
  {
    course: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
    author: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    professor: { type: String, required: true, trim: true, maxlength: 80 },
    professorKey: { type: String, required: true },
    semester: { type: String, required: true, trim: true, maxlength: 20 },
    rating: { type: Number, required: true, min: 1, max: 5 },
    difficulty: { type: Number, required: true, min: 1, max: 5 },
    workloadHours: { type: Number, required: true, min: 0, max: 60 },
    wouldTakeAgain: { type: Boolean, required: true },
    comment: { type: String, trim: true, maxlength: 2000 },
    reports: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    hidden: { type: Boolean, default: false },
  },
  { timestamps: true },
);

// One review per student, per course, per professor.
reviewSchema.index({ course: 1, author: 1, professorKey: 1 }, { unique: true });
reviewSchema.index({ course: 1, hidden: 1, createdAt: -1 });

export const Review = model<IReview>('Review', reviewSchema);
