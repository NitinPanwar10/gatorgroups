import { Schema, model, Types } from 'mongoose';

export interface IGroup {
  _id: Types.ObjectId;
  course: Types.ObjectId;
  owner: Types.ObjectId;
  members: Types.ObjectId[];
  title: string;
  description?: string;
  meetingTime: Date;
  durationMins: number;
  isOnline: boolean;
  /** Building and room, e.g. "Marston Library, room 210". */
  location?: string;
  meetingLink?: string;
  capacity: number;
  createdAt: Date;
  updatedAt: Date;
}

const groupSchema = new Schema<IGroup>(
  {
    course: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
    owner: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    members: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    title: { type: String, required: true, trim: true, maxlength: 100 },
    description: { type: String, trim: true, maxlength: 1000 },
    meetingTime: { type: Date, required: true },
    durationMins: { type: Number, required: true, min: 15, max: 480, default: 90 },
    isOnline: { type: Boolean, default: false },
    location: { type: String, trim: true, maxlength: 120 },
    meetingLink: { type: String, trim: true, maxlength: 300 },
    capacity: { type: Number, required: true, min: 2, max: 50, default: 8 },
  },
  { timestamps: true },
);

// "Upcoming groups for this course, soonest first" is the hottest query.
groupSchema.index({ course: 1, meetingTime: 1 });
groupSchema.index({ members: 1, meetingTime: 1 });

export const Group = model<IGroup>('Group', groupSchema);
