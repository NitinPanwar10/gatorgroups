import { Schema, model, Types } from 'mongoose';

export interface IMessage {
  _id: Types.ObjectId;
  group: Types.ObjectId;
  sender: Types.ObjectId;
  body: string;
  createdAt: Date;
}

const messageSchema = new Schema<IMessage>(
  {
    group: { type: Schema.Types.ObjectId, ref: 'Group', required: true },
    sender: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    body: { type: String, required: true, trim: true, maxlength: 2000 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// Chat history is always read as "latest N messages before X" for one group.
messageSchema.index({ group: 1, createdAt: -1 });

export const Message = model<IMessage>('Message', messageSchema);
