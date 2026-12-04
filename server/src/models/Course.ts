import { Schema, model, Types } from 'mongoose';

export interface ICourse {
  _id: Types.ObjectId;
  /** Normalised, e.g. "COP5536". Unique. */
  code: string;
  title: string;
  department?: string;
  createdBy?: Types.ObjectId;
  createdAt: Date;
}

const courseSchema = new Schema<ICourse>(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true, match: /^[A-Z]{3}\d{4}[A-Z]?$/ },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    department: { type: String, trim: true, maxlength: 80 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

courseSchema.index({ title: 1 });

export const Course = model<ICourse>('Course', courseSchema);
