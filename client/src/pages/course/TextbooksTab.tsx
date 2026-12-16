import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../lib/api';
import type { Condition, ListingType, Textbook } from '../../lib/types';
import { CONDITION_LABELS, LISTING_LABELS } from '../../lib/format';
import { MessageButton } from '../../components/MessageButton';
import { Badge, Button, Card, EmptyState, ErrorBanner, Field, Input, PageLoader, Select, Textarea, buttonClass } from '../../components/ui';

export function TextbooksTab({ code, courseLabel }: { code: string; courseLabel: string }) {
  const [listing, setListing] = useState(false);
  const [showGone, setShowGone] = useState(false);
  const { data, isLoading, error } = useQuery({
    queryKey: ['textbooks', code, showGone],
    queryFn: () => api<{ textbooks: Textbook[] }>(`/courses/${code}/textbooks?status=${showGone ? 'all' : 'available'}`),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" checked={showGone} onChange={(e) => setShowGone(e.target.checked)} className="accent-uf-blue" />
          Show sold and given-away books
        </label>
        {!listing && <Button onClick={() => setListing(true)}>+ List a textbook</Button>}
      </div>

      {listing && <ListingForm code={code} onDone={() => setListing(false)} />}

      {isLoading ? (
        <PageLoader />
      ) : error ? (
        <ErrorBanner message={error.message} />
      ) : data!.textbooks.length === 0 ? (
        <EmptyState title="No textbooks listed">Done with your book? List it for the next class.</EmptyState>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {data!.textbooks.map((t) => (
            <TextbookCard key={t.id} book={t} code={code} courseLabel={courseLabel} />
          ))}
        </div>
      )}
    </div>
  );
}

function priceLabel(t: Textbook) {
  if (t.listingType === 'free') return 'Free';
  if (t.listingType === 'lend') return 'Lending';
  return `$${t.price.toFixed(t.price % 1 ? 2 : 0)}`;
}

function TextbookCard({ book: t, code, courseLabel }: { book: Textbook; code: string; courseLabel: string }) {
  const queryClient = useQueryClient();
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['textbooks', code] });
    queryClient.invalidateQueries({ queryKey: ['course', code] });
  };
  const markGone = useMutation({
    mutationFn: (status: 'available' | 'gone') => api(`/textbooks/${t.id}`, { method: 'PATCH', body: { status } }),
    onSuccess: refresh,
  });
  const remove = useMutation({ mutationFn: () => api(`/textbooks/${t.id}`, { method: 'DELETE' }), onSuccess: refresh });

  const subject = encodeURIComponent(`GatorGroups: "${t.title}" for ${courseLabel}`);
  const body = encodeURIComponent(`Hi ${t.seller.name.split(' ')[0]},\n\nI saw your listing for "${t.title}" on GatorGroups. Is it still available?\n\nThanks!`);

  return (
    <Card className={`p-4 ${t.status === 'gone' ? 'opacity-60' : ''}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-semibold">{t.title}</h3>
          <p className="text-sm text-slate-500">
            {[t.author, t.edition && `${t.edition} edition`].filter(Boolean).join(' · ') || 'Author not listed'}
          </p>
        </div>
        <span className="shrink-0 text-lg font-bold text-uf-blue">{priceLabel(t)}</span>
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        <Badge color="orange">{LISTING_LABELS[t.listingType]}</Badge>
        <Badge>{CONDITION_LABELS[t.condition]}</Badge>
        {t.isbn && <Badge>ISBN {t.isbn}</Badge>}
        {t.status === 'gone' && <Badge color="red">Gone</Badge>}
      </div>
      {t.notes && <p className="mt-2 text-sm text-slate-600">{t.notes}</p>}
      <div className="mt-3 flex items-center justify-between gap-2">
        <span className="text-xs text-slate-500">Listed by {t.isMine ? 'you' : t.seller.name}</span>
        {t.isMine ? (
          <div className="flex gap-1">
            <Button
              variant="secondary"
              size="sm"
              loading={markGone.isPending}
              onClick={() => markGone.mutate(t.status === 'gone' ? 'available' : 'gone')}
            >
              {t.status === 'gone' ? 'Relist' : 'Mark as gone'}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => confirm('Delete this listing?') && remove.mutate()}>
              Delete
            </Button>
          </div>
        ) : (
          t.status === 'available' && (
            <div className="flex items-start gap-1">
              <a className={buttonClass('ghost', 'sm')} href={`mailto:${t.seller.email}?subject=${subject}&body=${body}`}>
                Email
              </a>
              <MessageButton userId={t.seller.id} textbookId={t.id} label="Message seller" variant="primary" />
            </div>
          )
        )}
      </div>
    </Card>
  );
}

function ListingForm({ code, onDone }: { code: string; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    title: '',
    author: '',
    edition: '',
    isbn: '',
    condition: 'good' as Condition,
    listingType: 'sell' as ListingType,
    price: '20',
    notes: '',
  });
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));

  const create = useMutation({
    mutationFn: () =>
      api(`/courses/${code}/textbooks`, {
        method: 'POST',
        body: {
          title: form.title,
          author: form.author || undefined,
          edition: form.edition || undefined,
          isbn: form.isbn || undefined,
          condition: form.condition,
          listingType: form.listingType,
          price: form.listingType === 'sell' ? Number(form.price) : 0,
          notes: form.notes || undefined,
        },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['textbooks', code] });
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
        <h3 className="font-semibold">List a textbook</h3>
        {err && !err.details && <ErrorBanner message={err.message} />}
        <Field label="Book title" error={err?.field('title')}>
          <Input required value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="Introduction to Algorithms" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Author (optional)" error={err?.field('author')}>
            <Input value={form.author} onChange={(e) => set('author', e.target.value)} />
          </Field>
          <Field label="Edition (optional)" error={err?.field('edition')}>
            <Input value={form.edition} onChange={(e) => set('edition', e.target.value)} placeholder="4th" />
          </Field>
          <Field label="ISBN (optional)" error={err?.field('isbn')}>
            <Input value={form.isbn} onChange={(e) => set('isbn', e.target.value)} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="I want to">
            <Select value={form.listingType} onChange={(e) => set('listingType', e.target.value as ListingType)}>
              <option value="sell">Sell it</option>
              <option value="lend">Lend it for the semester</option>
              <option value="free">Give it away</option>
            </Select>
          </Field>
          {form.listingType === 'sell' && (
            <Field label="Price ($)" error={err?.field('price')}>
              <Input type="number" min={0} max={1000} step="0.01" value={form.price} onChange={(e) => set('price', e.target.value)} />
            </Field>
          )}
          <Field label="Condition">
            <Select value={form.condition} onChange={(e) => set('condition', e.target.value as Condition)}>
              {Object.entries(CONDITION_LABELS).map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Notes (optional)" error={err?.field('notes')}>
          <Textarea value={form.notes} onChange={(e) => set('notes', e.target.value)} maxLength={500} placeholder="Highlighting, where to meet, includes access code…" />
        </Field>
        <p className="text-xs text-slate-500">Other UF students will see your name and UF email so they can contact you. Meet somewhere public on campus.</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <Button type="submit" loading={create.isPending}>
            Post listing
          </Button>
        </div>
      </form>
    </Card>
  );
}
