import { Schema, model, Types } from 'mongoose';

export interface IDirectMessage {
  _id: Types.ObjectId;
  conversation: Types.ObjectId;
  sender: Types.ObjectId;
  body: string;
  createdAt: Date;
}

const directMessageSchema = new Schema<IDirectMessage>(
  {
    conversation: { type: Schema.Types.ObjectId, ref: 'Conversation', required: true },
    sender: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    body: { type: String, required: true, trim: true, maxlength: 2000 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// Thread history is read as "latest N before X", like group chat.
directMessageSchema.index({ conversation: 1, createdAt: -1 });

export const DirectMessage = model<IDirectMessage>('DirectMessage', directMessageSchema);

/** A report of a DM thread, kept for review. */
export interface IConversationReport {
  _id: Types.ObjectId;
  conversation: Types.ObjectId;
  reporter: Types.ObjectId;
  reported: Types.ObjectId;
  reason?: string;
  createdAt: Date;
}

const reportSchema = new Schema<IConversationReport>(
  {
    conversation: { type: Schema.Types.ObjectId, ref: 'Conversation', required: true },
    reporter: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reported: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, trim: true, maxlength: 500 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

reportSchema.index({ conversation: 1, reporter: 1 }, { unique: true });

export const ConversationReport = model<IConversationReport>('ConversationReport', reportSchema);
