import { Schema, model, Types } from 'mongoose';

export interface IUser {
  _id: Types.ObjectId;
  name: string;
  email: string;
  passwordHash: string;
  major?: string;
  courses: Types.ObjectId[];
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    major: { type: String, trim: true, maxlength: 80 },
    courses: [{ type: Schema.Types.ObjectId, ref: 'Course' }],
  },
  { timestamps: true },
);

/** Shape that is safe to send to the browser. */
export function publicUser(u: Pick<IUser, '_id' | 'name' | 'email' | 'major' | 'courses'>) {
  return {
    id: u._id.toString(),
    name: u.name,
    email: u.email,
    major: u.major ?? null,
    courses: (u.courses ?? []).map((c) => c.toString()),
  };
}

export const User = model<IUser>('User', userSchema);
