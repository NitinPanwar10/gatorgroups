import type { Condition, ListingType } from './types';

export function formatMeeting(iso: string, durationMins?: number) {
  const start = new Date(iso);
  const day = start.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const time = start.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (!durationMins) return `${day}, ${time}`;
  const end = new Date(start.getTime() + durationMins * 60_000);
  return `${day}, ${time} – ${end.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
}

/** "3:00 PM – 4:30 PM" */
export function timeRange(iso: string, durationMins: number) {
  const start = new Date(iso);
  const end = new Date(start.getTime() + durationMins * 60_000);
  const t = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return `${t(start)} – ${t(end)}`;
}

export function relativeDay(iso: string) {
  const d = new Date(iso);
  const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((startOfDay(d) - startOfDay(new Date())) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff > 1 && diff < 7) return d.toLocaleDateString(undefined, { weekday: 'long' });
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function chatTime(iso: string) {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export const CONDITION_LABELS: Record<Condition, string> = {
  new: 'New',
  like_new: 'Like new',
  good: 'Good',
  fair: 'Fair',
  poor: 'Poor',
};

export const LISTING_LABELS: Record<ListingType, string> = {
  sell: 'For sale',
  lend: 'To lend',
  free: 'Free',
};

/** datetime-local inputs want "YYYY-MM-DDTHH:mm" in local time. */
export function toLocalInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** "Fall 2026", "Spring 2027"… for the review form. */
export function recentSemesters(count = 6) {
  const now = new Date();
  let year = now.getFullYear();
  const m = now.getMonth();
  let idx = m < 4 ? 0 : m < 7 ? 1 : 2; // Spring, Summer, Fall
  const names = ['Spring', 'Summer', 'Fall'];
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    out.push(`${names[idx]} ${year}`);
    idx -= 1;
    if (idx < 0) {
      idx = 2;
      year -= 1;
    }
  }
  return out;
}
