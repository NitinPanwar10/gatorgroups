// Mirrors the DTOs the server sends (server/src/lib/dto.ts and the route files).

export interface User {
  id: string;
  name: string;
  email: string;
  major: string | null;
  courses: string[];
}

export interface UserRef {
  id: string;
  name: string;
}

export interface Course {
  id: string;
  code: string;
  displayCode: string;
  title: string;
  department: string | null;
}

export interface CourseDetail {
  course: Course;
  stats: { students: number; upcomingGroups: number; reviews: number; avgRating: number | null; textbooks: number };
  enrolled: boolean;
}

export interface Group {
  id: string;
  course: Course;
  title: string;
  description: string | null;
  meetingTime: string;
  durationMins: number;
  isOnline: boolean;
  location: string | null;
  meetingLink: string | null;
  capacity: number;
  memberCount: number;
  owner: UserRef;
  isMember: boolean;
  isOwner: boolean;
  members?: UserRef[];
}

export interface ChatMessage {
  id: string;
  groupId: string;
  sender: UserRef;
  body: string;
  createdAt: string;
}

export interface ReviewStats {
  count: number;
  rating: number;
  difficulty: number;
  workloadHours: number;
  wouldTakeAgainPct: number;
}

export interface ReviewSummary {
  overall: ReviewStats | null;
  professors: (ReviewStats & { key: string; name: string })[];
}

export interface Review {
  id: string;
  professor: string;
  semester: string;
  rating: number;
  difficulty: number;
  workloadHours: number;
  wouldTakeAgain: boolean;
  comment: string | null;
  createdAt: string;
  isMine: boolean;
  reportedByMe: boolean;
}

export type Condition = 'new' | 'like_new' | 'good' | 'fair' | 'poor';
export type ListingType = 'sell' | 'lend' | 'free';

export interface Textbook {
  id: string;
  title: string;
  author: string | null;
  edition: string | null;
  isbn: string | null;
  condition: Condition;
  listingType: ListingType;
  price: number;
  notes: string | null;
  status: 'available' | 'gone';
  createdAt: string;
  seller: UserRef & { email: string };
  isMine: boolean;
}

export type DmStatus = 'active' | 'request_sent' | 'request_received' | 'declined';

export interface DmConversation {
  id: string;
  other: UserRef;
  status: DmStatus;
  context: string | null;
  lastMessage: { body: string; fromMe: boolean; createdAt: string } | null;
  lastMessageAt: string | null;
  unread: number;
  blockedByMe: boolean;
}

export interface DirectMessage {
  id: string;
  conversationId: string;
  senderId: string;
  body: string;
  createdAt: string;
}
