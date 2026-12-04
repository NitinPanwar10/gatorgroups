import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../lib/api';
import type { Review, ReviewStats, ReviewSummary } from '../../lib/types';
import { recentSemesters } from '../../lib/format';
import { Badge, Button, Card, EmptyState, ErrorBanner, Field, Input, PageLoader, ScalePicker, Select, Stars, Textarea, cx } from '../../components/ui';

export function ReviewsTab({ code }: { code: string }) {
  const [professor, setProfessor] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const qs = professor ? `?professor=${encodeURIComponent(professor)}` : '';
  const { data, isLoading, error } = useQuery({
    queryKey: ['reviews', code, professor],
    queryFn: () => api<{ summary: ReviewSummary; reviews: Review[] }>(`/courses/${code}/reviews${qs}`),
    placeholderData: (prev) => prev,
  });

  if (isLoading) return <PageLoader />;
  if (error || !data) return <ErrorBanner message={error?.message ?? 'Could not load reviews'} />;
  const { summary, reviews } = data;

  return (
    <div className="grid gap-6 lg:grid-cols-[20rem_1fr]">
      <aside className="space-y-4">
        {summary.overall ? <SummaryCard stats={summary.overall} /> : <EmptyState title="No reviews yet">Took this course? Help the next Gator out.</EmptyState>}
        {summary.professors.length > 0 && (
          <Card className="divide-y divide-slate-100">
            <p className="px-4 py-3 text-sm font-semibold">By professor</p>
            <ProfessorRow name="All professors" active={!professor} onClick={() => setProfessor(null)} />
            {summary.professors.map((p) => (
              <ProfessorRow key={p.key} name={p.name} stats={p} active={professor === p.name} onClick={() => setProfessor(p.name)} />
            ))}
          </Card>
        )}
        <p className="text-xs text-slate-500">
          Reviews are anonymous. A review is hidden automatically after several students report it.
        </p>
      </aside>

      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <p className="text-sm text-slate-500">{professor ? `Reviews for ${professor}` : 'Most recent first'}</p>
          {!writing && <Button onClick={() => setWriting(true)}>Write a review</Button>}
        </div>
        {writing && <ReviewForm code={code} onDone={() => setWriting(false)} />}
        {reviews.length === 0 && !writing ? (
          <EmptyState title="Nothing here yet" />
        ) : (
          reviews.map((r) => <ReviewCard key={r.id} review={r} code={code} />)
        )}
      </section>
    </div>
  );
}

function SummaryCard({ stats }: { stats: ReviewStats }) {
  return (
    <Card className="p-5">
      <div className="flex items-end gap-3">
        <span className="text-4xl font-bold">{stats.rating.toFixed(1)}</span>
        <div className="pb-1">
          <Stars value={stats.rating} />
          <p className="text-xs text-slate-500">
            {stats.count} review{stats.count === 1 ? '' : 's'}
          </p>
        </div>
      </div>
      <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
        <Stat label="Difficulty" value={`${stats.difficulty.toFixed(1)}/5`} />
        <Stat label="Hours/week" value={stats.workloadHours.toFixed(0)} />
        <Stat label="Take again" value={`${stats.wouldTakeAgainPct}%`} />
      </dl>
    </Card>
  );
}

const Stat = ({ label, value }: { label: string; value: string }) => (
  <div className="rounded-lg bg-slate-50 py-2">
    <dd className="font-semibold">{value}</dd>
    <dt className="text-[11px] text-slate-500">{label}</dt>
  </div>
);

function ProfessorRow({ name, stats, active, onClick }: { name: string; stats?: ReviewStats; active: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} className={cx('flex w-full items-center justify-between px-4 py-2.5 text-left text-sm', active ? 'bg-uf-blue/5 font-medium text-uf-blue' : 'hover:bg-slate-50')}>
      <span className="truncate">{name}</span>
      {stats && (
        <span className="ml-2 shrink-0 text-xs text-slate-500">
          ★ {stats.rating.toFixed(1)} · {stats.count}
        </span>
      )}
    </button>
  );
}

function ReviewCard({ review: r, code }: { review: Review; code: string }) {
  const queryClient = useQueryClient();
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['reviews', code] });
    queryClient.invalidateQueries({ queryKey: ['course', code] });
  };
  const report = useMutation({ mutationFn: () => api(`/reviews/${r.id}/report`, { method: 'POST' }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: () => api(`/reviews/${r.id}`, { method: 'DELETE' }), onSuccess: refresh });

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Stars value={r.rating} />
          <span className="text-sm font-medium">{r.professor}</span>
          <span className="text-xs text-slate-400">· {r.semester}</span>
        </div>
        <div className="flex gap-1">
          <Badge color={r.wouldTakeAgain ? 'green' : 'red'}>{r.wouldTakeAgain ? 'Would take again' : "Wouldn't take again"}</Badge>
          {r.isMine && <Badge color="blue">Your review</Badge>}
        </div>
      </div>
      <p className="mt-1 text-xs text-slate-500">
        Difficulty {r.difficulty}/5 · About {r.workloadHours} hours/week
      </p>
      {r.comment && <p className="mt-3 text-sm whitespace-pre-line text-slate-700">{r.comment}</p>}
      <div className="mt-3 flex justify-end">
        {r.isMine ? (
          <Button variant="ghost" size="sm" loading={remove.isPending} onClick={() => confirm('Delete your review?') && remove.mutate()}>
            Delete
          </Button>
        ) : r.reportedByMe || report.isSuccess ? (
          <span className="text-xs text-slate-400">Reported</span>
        ) : (
          <Button variant="ghost" size="sm" loading={report.isPending} onClick={() => report.mutate()}>
            Report
          </Button>
        )}
      </div>
    </Card>
  );
}

function ReviewForm({ code, onDone }: { code: string; onDone: () => void }) {
  const queryClient = useQueryClient();
  const semesters = recentSemesters();
  const [form, setForm] = useState({
    professor: '',
    semester: semesters[0]!,
    rating: 4,
    difficulty: 3,
    workloadHours: '8',
    wouldTakeAgain: true,
    comment: '',
  });
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));

  const create = useMutation({
    mutationFn: () =>
      api(`/courses/${code}/reviews`, {
        method: 'POST',
        body: { ...form, workloadHours: Number(form.workloadHours), comment: form.comment || undefined },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['reviews', code] });
      queryClient.invalidateQueries({ queryKey: ['course', code] });
      onDone();
    },
  });
  const err = create.error instanceof ApiError ? create.error : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };

  return (
    <Card className="p-5">
      <form onSubmit={submit} className="space-y-4">
        <h3 className="font-semibold">Your review</h3>
        {err && !err.details && <ErrorBanner message={err.message} />}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Professor" error={err?.field('professor')}>
            <Input required value={form.professor} onChange={(e) => set('professor', e.target.value)} placeholder="Dr. Jane Doe" />
          </Field>
          <Field label="Semester" error={err?.field('semester')}>
            <Select value={form.semester} onChange={(e) => set('semester', e.target.value)}>
              {semesters.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Overall rating">
            <ScalePicker value={form.rating} onChange={(n) => set('rating', n)} labels={['Awful', 'Awesome']} />
          </Field>
          <Field label="Difficulty">
            <ScalePicker value={form.difficulty} onChange={(n) => set('difficulty', n)} labels={['Easy', 'Very hard']} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Hours per week outside class" error={err?.field('workloadHours')}>
            <Input type="number" min={0} max={60} value={form.workloadHours} onChange={(e) => set('workloadHours', e.target.value)} />
          </Field>
          <Field label="Would you take it again?">
            <Select value={form.wouldTakeAgain ? 'yes' : 'no'} onChange={(e) => set('wouldTakeAgain', e.target.value === 'yes')}>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </Select>
          </Field>
        </div>
        <Field label="Tips for future students (optional)" error={err?.field('comment')}>
          <Textarea value={form.comment} onChange={(e) => set('comment', e.target.value)} maxLength={2000} placeholder="How are the exams? Is the project hard? Anything you wish you'd known?" />
        </Field>
        <p className="text-xs text-slate-500">Be honest and fair. Focus on the course, not personal attacks. Your name is never shown.</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" loading={create.isPending}>
            Post review
          </Button>
        </div>
      </form>
    </Card>
  );
}
