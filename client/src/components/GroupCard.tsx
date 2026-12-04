import { Link } from 'react-router-dom';
import type { Group } from '../lib/types';
import { relativeDay, timeRange } from '../lib/format';
import { Badge, Card } from './ui';

export function GroupCard({ group, showCourse }: { group: Group; showCourse?: boolean }) {
  const full = group.memberCount >= group.capacity;
  const startsAt = new Date(group.meetingTime).getTime();
  const live = startsAt <= Date.now() && Date.now() < startsAt + group.durationMins * 60_000;

  return (
    <Link to={`/groups/${group.id}`} className="block">
      <Card className="h-full p-4 transition hover:border-uf-blue/40 hover:shadow-md">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {showCourse && <p className="text-xs font-semibold tracking-wide text-uf-orange">{group.course.displayCode}</p>}
            <h3 className="truncate font-semibold text-slate-900">{group.title}</h3>
          </div>
          <div className="flex shrink-0 gap-1">
            {live && <Badge color="green">Happening now</Badge>}
            {group.isMember && <Badge color="blue">Joined</Badge>}
          </div>
        </div>
        <p className="mt-2 text-sm text-slate-600">
          <span className="font-medium text-slate-800">{relativeDay(group.meetingTime)}</span> ·{' '}
          {timeRange(group.meetingTime, group.durationMins)}
        </p>
        <p className="mt-1 truncate text-sm text-slate-500">{group.isOnline ? '💻 Online' : `📍 ${group.location}`}</p>
        <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
          <span>Organised by {group.owner.name}</span>
          <span className={full ? 'font-medium text-red-600' : ''}>
            {group.memberCount}/{group.capacity} {full ? '· Full' : 'going'}
          </span>
        </div>
      </Card>
    </Link>
  );
}
