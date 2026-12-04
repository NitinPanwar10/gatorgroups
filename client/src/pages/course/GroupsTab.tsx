import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../lib/api';
import type { Group } from '../../lib/types';
import { toLocalInput } from '../../lib/format';
import { Button, Card, EmptyState, ErrorBanner, Field, Input, PageLoader, Select, Textarea, cx } from '../../components/ui';
import { GroupCard } from '../../components/GroupCard';

export function GroupsTab({ code }: { code: string }) {
  const [creating, setCreating] = useState(false);
  const { data, isLoading, error } = useQuery({
    queryKey: ['groups', code],
    queryFn: () => api<{ groups: Group[] }>(`/courses/${code}/groups`),
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-slate-500">Upcoming sessions, soonest first.</p>
        {!creating && <Button onClick={() => setCreating(true)}>+ Start a group</Button>}
      </div>

      {creating && <CreateGroupForm code={code} onCancel={() => setCreating(false)} />}

      {isLoading ? (
        <PageLoader />
      ) : error ? (
        <ErrorBanner message={error.message} />
      ) : data!.groups.length === 0 ? (
        <EmptyState title="No study groups yet">Be the first: start one and your classmates can join.</EmptyState>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data!.groups.map((g) => (
            <GroupCard key={g.id} group={g} />
          ))}
        </div>
      )}
    </div>
  );
}

function defaultStart() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(18, 0, 0, 0);
  return toLocalInput(d);
}

function CreateGroupForm({ code, onCancel }: { code: string; onCancel: () => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    title: '',
    description: '',
    meetingTime: defaultStart(),
    durationMins: '90',
    isOnline: false,
    location: '',
    meetingLink: '',
    capacity: '8',
  });
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));

  const create = useMutation({
    mutationFn: () =>
      api<{ group: Group }>(`/courses/${code}/groups`, {
        method: 'POST',
        body: {
          title: form.title,
          description: form.description || undefined,
          meetingTime: new Date(form.meetingTime).toISOString(),
          durationMins: Number(form.durationMins),
          isOnline: form.isOnline,
          location: form.isOnline ? undefined : form.location,
          meetingLink: form.isOnline ? form.meetingLink : undefined,
          capacity: Number(form.capacity),
        },
      }),
    onSuccess: ({ group }) => {
      queryClient.invalidateQueries({ queryKey: ['groups', code] });
      queryClient.invalidateQueries({ queryKey: ['course', code] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      navigate(`/groups/${group.id}`);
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
        <h3 className="font-semibold">Start a study group</h3>
        {err && !err.details && <ErrorBanner message={err.message} />}
        <Field label="What are you studying?" error={err?.field('title')}>
          <Input required value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="Exam 3 review: B-trees and tries" />
        </Field>
        <Field label="Details (optional)" error={err?.field('description')}>
          <Textarea value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="What to bring, what you'll cover…" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="When" error={err?.field('meetingTime')}>
            <Input type="datetime-local" required value={form.meetingTime} onChange={(e) => set('meetingTime', e.target.value)} />
          </Field>
          <Field label="How long">
            <Select value={form.durationMins} onChange={(e) => set('durationMins', e.target.value)}>
              {[30, 60, 90, 120, 180, 240].map((m) => (
                <option key={m} value={m}>
                  {m < 60 ? `${m} min` : `${m / 60} hour${m === 60 ? '' : 's'}`}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Max people" error={err?.field('capacity')}>
            <Input type="number" min={2} max={50} value={form.capacity} onChange={(e) => set('capacity', e.target.value)} />
          </Field>
        </div>

        <div className="inline-flex rounded-lg border border-slate-300 p-0.5 text-sm">
          {[
            { v: false, label: '📍 In person' },
            { v: true, label: '💻 Online' },
          ].map((o) => (
            <button
              key={o.label}
              type="button"
              onClick={() => set('isOnline', o.v)}
              className={cx('rounded-md px-3 py-1.5', form.isOnline === o.v ? 'bg-uf-blue text-white' : 'text-slate-600')}
            >
              {o.label}
            </button>
          ))}
        </div>

        {form.isOnline ? (
          <Field label="Meeting link" error={err?.field('meetingLink')} hint="Only members of the group can see it.">
            <Input type="url" required value={form.meetingLink} onChange={(e) => set('meetingLink', e.target.value)} placeholder="https://ufl.zoom.us/j/…" />
          </Field>
        ) : (
          <Field label="Where" error={err?.field('location')}>
            <Input required value={form.location} onChange={(e) => set('location', e.target.value)} placeholder="Marston Library, 2nd floor" />
          </Field>
        )}

        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" loading={create.isPending}>
            Create group
          </Button>
        </div>
      </form>
    </Card>
  );
}
