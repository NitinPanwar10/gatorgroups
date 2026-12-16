import { Schema, model, Types } from 'mongoose';

/**
 * A one-to-one direct message thread.
 *
 * - Exactly two members. `pairKey` is both user ids sorted and joined, with a
 *   unique index, so two people can never end up with two separate threads,
 *   even if both click "Message" at the same moment.
 * - Each member keeps their own `unread` counter and `lastReadAt`. Sending a
 *   message increments the other member's counter in the same update, so the
 *   inbox never has to count messages to show unread badges.
 * - `status`:
 *     active    both can message
 *     request   started by someone you only share a course with; the other
 *               person sees it under "Requests" and can accept or decline
 *     declined  the request was declined; no more messages can be sent
 */
export const CONVERSATION_STATUSES = ['active', 'request', 'declined'] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];

export interface IConversationMember {
  user: Types.ObjectId;
  unread: number;
  lastReadAt?: Date;
}

export interface IConversation {
  _id: Types.ObjectId;
  members: IConversationMember[];
  pairKey: string;
  status: ConversationStatus;
  /** Who opened the thread. Until the first message, only they can see it. */
  startedBy: Types.ObjectId;
  /** Who started a request (only set when it began as a request). */
  requestedBy?: Types.ObjectId;
  /** Shown in the thread header, e.g. "Textbook: Algorithm Design". */
  context?: string;
  lastMessage?: { body: string; sender: Types.ObjectId; createdAt: Date };
  lastMessageAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const memberSchema = new Schema<IConversationMember>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    unread: { type: Number, default: 0, min: 0 },
    lastReadAt: { type: Date },
  },
  { _id: false },
);

const conversationSchema = new Schema<IConversation>(
  {
    members: { type: [memberSchema], validate: (m: unknown[]) => m.length === 2 },
    pairKey: { type: String, required: true, unique: true },
    status: { type: String, enum: CONVERSATION_STATUSES, default: 'active' },
    startedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    context: { type: String, trim: true, maxlength: 160 },
    lastMessage: {
      body: String,
      sender: { type: Schema.Types.ObjectId, ref: 'User' },
      createdAt: Date,
    },
    lastMessageAt: { type: Date },
  },
  { timestamps: true },
);

// The inbox query: "my threads, most recent first".
conversationSchema.index({ 'members.user': 1, lastMessageAt: -1 });

export const pairKeyOf = (a: string, b: string) => [a, b].sort().join(':');

export const Conversation = model<IConversation>('Conversation', conversationSchema);
