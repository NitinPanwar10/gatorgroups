import { Schema, model, Types } from 'mongoose';

export interface IUser {
  _id: Types.ObjectId;
  name: string;
  email: string;
  passwordHash: string;
  emailVerified: boolean;
  /** Pending 6-digit code, stored only as an HMAC. Cleared once verified. */
  verifyCodeHash?: string;
  /** What the pending code is for: confirming the email, or resetting the password. */
  verifyCodePurpose?: 'verify' | 'reset';
  verifyCodeExpires?: Date;
  verifyAttempts?: number;
  verifyLastSentAt?: Date;
  major?: string;
  courses: Types.ObjectId[];
  /** People this user blocked from messaging them. */
  blocked: Types.ObjectId[];
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    emailVerified: { type: Boolean, default: false },
    verifyCodeHash: { type: String, select: false },
    verifyCodePurpose: { type: String, enum: ['verify', 'reset'], select: false },
    verifyCodeExpires: { type: Date, select: false },
    verifyAttempts: { type: Number, default: 0, select: false },
    verifyLastSentAt: { type: Date, select: false },
    major: { type: String, trim: true, maxlength: 80 },
    courses: [{ type: Schema.Types.ObjectId, ref: 'Course' }],
    blocked: [{ type: Schema.Types.ObjectId, ref: 'User' }],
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
