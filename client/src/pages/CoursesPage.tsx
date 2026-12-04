import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../lib/api';
import type { Course } from '../lib/types';
import { Button, Card, EmptyState, ErrorBanner, Field, Input, Spinner } from '../components/ui';

/** Waits until the user stops typing, so we don't search on every keystroke. */
function useDebounced<T>(value: T, ms = 250) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function CoursesPage() {
  const [q, setQ] = useState('');
  const query = useDebounced(q.trim());
  const [adding, setAdding] = useState(false);

  const { data, isFetching, error } = useQuery({
    queryKey: ['courses', query],
    queryFn: () => api<{ courses: Course[] }>(`/courses?q=${encodeURIComponent(query)}`),
    placeholderData: (prev) => prev,
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Courses</h1>
          <p className="text-slate-500">Search by course code or name.</p>
        </div>
        <Button variant="secondary" onClick={() => setAdding((a) => !a)}>
          {adding ? 'Cancel' : "Can't find your course?"}
        </Button>
      </div>

      {adding && <AddCourseForm initialCode={q} onDone={() => setAdding(false)} />}

      <div className="relative">
        <Input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="e.g. COP 5536 or data structures"
          className="py-3 pl-4 pr-10 text-base"
        />
        {isFetching && <Spinner className="absolute top-3.5 right-3 h-5 w-5 text-slate-400" />}
      </div>

      <ErrorBanner message={error?.message} />

      {data && data.courses.length === 0 ? (
        <EmptyState title={`No courses match "${query}"`}>
          <button className="font-medium text-uf-blue hover:underline" onClick={() => setAdding(true)}>
            Add it
          </button>{' '}
          so you and your classmates can use it.
        </EmptyState>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data?.courses.map((c) => (
            <Link key={c.id} to={`/courses/${c.code}`}>
              <Card className="p-4 transition hover:border-uf-blue/40 hover:shadow-md">
                <p className="font-bold text-uf-blue">{c.displayCode}</p>
                <p className="text-sm text-slate-700">{c.title}</p>
                {c.department && <p className="mt-1 text-xs text-slate-400">{c.department}</p>}
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

function AddCourseForm({ initialCode, onDone }: { initialCode: string; onDone: () => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [code, setCode] = useState(/\d/.test(initialCode) ? initialCode : '');
  const [title, setTitle] = useState('');

  const create = useMutation({
    mutationFn: () => api<{ course: Course }>('/courses', { method: 'POST', body: { code, title } }),
    onSuccess: ({ course }) => {
      queryClient.invalidateQueries({ queryKey: ['courses'] });
      onDone();
      navigate(`/courses/${course.code}`);
    },
  });
  const err = create.error instanceof ApiError ? create.error : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };

  return (
    <Card className="p-4">
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
        <Field label="Course code" error={err?.field('code')}>
          <Input required value={code} onChange={(e) => setCode(e.target.value)} placeholder="COP 5536" />
        </Field>
        <Field label="Course name" error={err?.field('title')}>
          <Input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Advanced Data Structures" />
        </Field>
        <Button type="submit" loading={create.isPending}>
          Add course
        </Button>
      </form>
      {err && !err.details && <div className="mt-3"><ErrorBanner message={err.message} /></div>}
    </Card>
  );
}
