import { useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { CourseDetail } from '../lib/types';
import { Button, ErrorBanner, PageLoader, Stars, cx } from '../components/ui';
import { GroupsTab } from './course/GroupsTab';
import { ReviewsTab } from './course/ReviewsTab';
import { TextbooksTab } from './course/TextbooksTab';

const TABS = [
  { id: 'groups', label: 'Study groups' },
  { id: 'reviews', label: 'Reviews' },
  { id: 'textbooks', label: 'Textbooks' },
] as const;
type TabId = (typeof TABS)[number]['id'];

export function CoursePage() {
  const { code = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const tab: TabId = (TABS.find((t) => t.id === params.get('tab'))?.id ?? 'groups') as TabId;
  const queryClient = useQueryClient();

  const { data, isLoading, error } = useQuery({
    queryKey: ['course', code],
    queryFn: () => api<CourseDetail>(`/courses/${encodeURIComponent(code)}`),
  });

  const enroll = useMutation({
    mutationFn: (on: boolean) => api(`/courses/${code}/enroll`, { method: on ? 'POST' : 'DELETE' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['course', code] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });

  if (isLoading) return <PageLoader />;
  if (error || !data) return <ErrorBanner message={error?.message ?? 'Course not found'} />;
  const { course, stats, enrolled } = data;

  const counts: Record<TabId, number> = { groups: stats.upcomingGroups, reviews: stats.reviews, textbooks: stats.textbooks };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm font-bold tracking-wide text-uf-orange">{course.displayCode}</p>
          <h1 className="text-2xl font-bold">{course.title}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-500">
            {course.department && <span>{course.department}</span>}
            <span>
              {stats.students} student{stats.students === 1 ? '' : 's'} on GatorGroups
            </span>
            {stats.avgRating !== null && (
              <span className="inline-flex items-center gap-1">
                <Stars value={stats.avgRating} /> {stats.avgRating.toFixed(1)}
              </span>
            )}
          </div>
        </div>
        <Button
          variant={enrolled ? 'secondary' : 'primary'}
          loading={enroll.isPending}
          onClick={() => enroll.mutate(!enrolled)}
        >
          {enrolled ? '✓ In my courses' : '+ Add to my courses'}
        </Button>
      </div>

      <div className="border-b border-slate-200">
        <nav className="-mb-px flex gap-6" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setParams({ tab: t.id }, { replace: true })}
              className={cx(
                'border-b-2 pb-3 text-sm font-medium transition',
                tab === t.id ? 'border-uf-orange text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-800',
              )}
            >
              {t.label}
              <span className="ml-1.5 rounded-full bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">{counts[t.id]}</span>
            </button>
          ))}
        </nav>
      </div>

      {tab === 'groups' && <GroupsTab code={course.code} />}
      {tab === 'reviews' && <ReviewsTab code={course.code} />}
      {tab === 'textbooks' && <TextbooksTab code={course.code} courseLabel={course.displayCode} />}
    </div>
  );
}
