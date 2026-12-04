import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { Course, Group } from '../lib/types';
import { buttonClass, Card, EmptyState, ErrorBanner, PageLoader } from '../components/ui';
import { GroupCard } from '../components/GroupCard';

interface Dashboard {
  courses: Course[];
  groups: Group[];
  activeListings: number;
}

export function DashboardPage() {
  const { user } = useAuth();
  const { data, isLoading, error } = useQuery({ queryKey: ['dashboard'], queryFn: () => api<Dashboard>('/me/dashboard') });

  if (isLoading) return <PageLoader />;
  if (error || !data) return <ErrorBanner message={error?.message ?? 'Could not load your dashboard'} />;

  const firstName = user?.name.split(' ')[0];

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold">Hey {firstName} 🐊</h1>
        <p className="text-slate-500">Here's what's coming up.</p>
      </div>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Your study sessions</h2>
        </div>
        {data.groups.length === 0 ? (
          <EmptyState title="No upcoming study sessions">
            Open one of your courses to join a group or start your own.
          </EmptyState>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.groups.map((g) => (
              <GroupCard key={g.id} group={g} showCourse />
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Your courses</h2>
          <Link to="/courses" className={buttonClass('secondary', 'sm')}>
            + Add courses
          </Link>
        </div>
        {data.courses.length === 0 ? (
          <EmptyState title="You haven't added any courses yet">
            <Link to="/courses" className="font-medium text-uf-blue hover:underline">
              Find your courses
            </Link>{' '}
            to see their study groups, reviews and textbooks.
          </EmptyState>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {data.courses.map((c) => (
              <Link key={c.id} to={`/courses/${c.code}`}>
                <Card className="p-4 transition hover:border-uf-blue/40 hover:shadow-md">
                  <p className="text-sm font-bold text-uf-blue">{c.displayCode}</p>
                  <p className="truncate text-sm text-slate-600">{c.title}</p>
                </Card>
              </Link>
            ))}
          </div>
        )}
      </section>

      {data.activeListings > 0 && (
        <p className="text-sm text-slate-500">
          You have {data.activeListings} textbook listing{data.activeListings === 1 ? '' : 's'} up. Mark them as gone from the
          course's Textbooks tab once they're sold.
        </p>
      )}
    </div>
  );
}
