import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { Group, UserRef } from '../lib/types';
import { chatTime, formatMeeting } from '../lib/format';
import { useGroupChat } from '../hooks/useGroupChat';
import { Avatar, Badge, Button, Card, ErrorBanner, PageLoader, Spinner, cx } from '../components/ui';
import { MessageButton } from '../components/MessageButton';

export function GroupPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ['group', id],
    queryFn: () => api<{ group: Group }>(`/groups/${id}`),
  });
  const group = data?.group;

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['group', id] });
    queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    if (group) queryClient.invalidateQueries({ queryKey: ['groups', group.course.code] });
  };
  const join = useMutation({ mutationFn: () => api(`/groups/${id}/join`, { method: 'POST' }), onSuccess: refresh });
  const leave = useMutation({
    mutationFn: () => api<{ deleted: boolean }>(`/groups/${id}/leave`, { method: 'POST' }),
    onSuccess: (res) => {
      refresh();
      if (res.deleted && group) navigate(`/courses/${group.course.code}`);
    },
  });
  const remove = useMutation({
    mutationFn: () => api(`/groups/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      refresh();
      navigate(group ? `/courses/${group.course.code}` : '/');
    },
  });

  const chat = useGroupChat(id, !!group?.isMember, {
    onMembers: () => queryClient.invalidateQueries({ queryKey: ['group', id] }),
    onDeleted: () => {
      alert('The organiser deleted this group.');
      navigate(group ? `/courses/${group.course.code}` : '/');
    },
  });

  if (isLoading) return <PageLoader />;
  if (error || !group) return <ErrorBanner message={error?.message ?? 'Group not found'} />;

  const full = group.memberCount >= group.capacity;
  const onlineIds = new Set(chat.online.map((u) => u.id));
  const actionError = join.error?.message ?? leave.error?.message ?? remove.error?.message;

  return (
    <div className="grid gap-6 lg:grid-cols-[22rem_1fr]">
      <aside className="space-y-4">
        <Link to={`/courses/${group.course.code}`} className="text-sm font-semibold text-uf-orange hover:underline">
          ← {group.course.displayCode} · {group.course.title}
        </Link>
        <Card className="space-y-4 p-5">
          <div>
            <h1 className="text-xl font-bold">{group.title}</h1>
            {group.description && <p className="mt-1 text-sm whitespace-pre-line text-slate-600">{group.description}</p>}
          </div>
          <dl className="space-y-2 text-sm">
            <Row label="When">{formatMeeting(group.meetingTime, group.durationMins)}</Row>
            <Row label="Where">
              {group.isOnline ? (
                group.meetingLink ? (
                  <a href={group.meetingLink} target="_blank" rel="noreferrer" className="break-all text-uf-blue hover:underline">
                    Join the online meeting
                  </a>
                ) : (
                  <span className="text-slate-500">Online (link shown after you join)</span>
                )
              ) : (
                group.location
              )}
            </Row>
            <Row label="Spots">
              {group.memberCount} of {group.capacity} taken {full && <Badge color="red">Full</Badge>}
            </Row>
          </dl>

          <ErrorBanner message={actionError} />
          {group.isMember ? (
            <div className="flex gap-2">
              <Button variant="secondary" className="flex-1" loading={leave.isPending} onClick={() => leave.mutate()}>
                Leave group
              </Button>
              {group.isOwner && (
                <Button variant="danger" loading={remove.isPending} onClick={() => confirm('Delete this group and its chat for everyone?') && remove.mutate()}>
                  Delete
                </Button>
              )}
            </div>
          ) : (
            <Button className="w-full" disabled={full} loading={join.isPending} onClick={() => join.mutate()}>
              {full ? 'This group is full' : 'Join this group'}
            </Button>
          )}
        </Card>

        <Card className="p-5">
          <h2 className="mb-3 text-sm font-semibold">Members</h2>
          <ul className="space-y-2">
            {group.members?.map((m) => (
              <MemberRow
                key={m.id}
                user={m}
                owner={m.id === group.owner.id}
                online={onlineIds.has(m.id)}
                groupId={group.id}
                // Members can message each other; anyone can send the organiser a request.
                message={group.isMember ? 'Message' : m.id === group.owner.id ? 'Ask organiser' : undefined}
              />
            ))}
          </ul>
        </Card>
      </aside>

      {group.isMember ? (
        <ChatPanel chat={chat} />
      ) : (
        <Card className="flex min-h-80 flex-col items-center justify-center p-8 text-center">
          <p className="text-lg font-semibold">Group chat</p>
          <p className="mt-1 max-w-sm text-sm text-slate-500">Join the group to chat with the other members and plan the session.</p>
        </Card>
      )}
    </div>
  );
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex gap-3">
    <dt className="w-14 shrink-0 text-slate-500">{label}</dt>
    <dd className="min-w-0 text-slate-800">{children}</dd>
  </div>
);

function MemberRow({
  user,
  owner,
  online,
  groupId,
  message,
}: {
  user: UserRef;
  owner: boolean;
  online: boolean;
  groupId: string;
  message?: string;
}) {
  return (
    <li className="flex items-center gap-3">
      <span className="relative">
        <Avatar name={user.name} />
        <span
          className={cx('absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full border-2 border-white', online ? 'bg-emerald-500' : 'bg-slate-300')}
          title={online ? 'In the chat now' : 'Not in the chat'}
        />
      </span>
      <span className="text-sm">{user.name}</span>
      {owner && <Badge color="orange">Organiser</Badge>}
      {message && (
        <span className="ml-auto">
          <MessageButton userId={user.id} groupId={groupId} label={message} variant="ghost" />
        </span>
      )}
    </li>
  );
}

function ChatPanel({ chat }: { chat: ReturnType<typeof useGroupChat> }) {
  const { user } = useAuth();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const lastId = chat.messages.at(-1)?.id;

  // Auto-scroll for new messages, unless the user scrolled up to read history.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [lastId, chat.loading]);

  useEffect(() => setSendError(null), [text]);

  const onScroll = () => {
    const el = scroller.current!;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  };

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      await chat.send(body);
      setText('');
      stickToBottom.current = true;
    } catch (err) {
      setSendError((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submit();
    }
  };

  const older = async () => {
    const el = scroller.current!;
    const fromBottom = el.scrollHeight - el.scrollTop;
    setLoadingOlder(true);
    stickToBottom.current = false;
    await chat.loadOlder().finally(() => setLoadingOlder(false));
    requestAnimationFrame(() => (el.scrollTop = el.scrollHeight - fromBottom)); // keep the view steady
  };

  return (
    <Card className="flex h-[calc(100vh-8rem)] min-h-96 flex-col">
      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
        <h2 className="font-semibold">Group chat</h2>
        <span className="flex items-center gap-1.5 text-xs text-slate-500">
          <span className={cx('h-2 w-2 rounded-full', chat.connected ? 'bg-emerald-500' : 'bg-amber-400')} />
          {chat.connected ? `${chat.online.length} here now` : 'Reconnecting…'}
        </span>
      </div>

      <div ref={scroller} onScroll={onScroll} className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {chat.hasMore && (
          <div className="text-center">
            <Button variant="ghost" size="sm" loading={loadingOlder} onClick={older}>
              Load older messages
            </Button>
          </div>
        )}
        {chat.loading ? (
          <div className="flex justify-center py-10 text-slate-400">
            <Spinner />
          </div>
        ) : chat.messages.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-500">No messages yet. Say hi 👋</p>
        ) : (
          chat.messages.map((m, i) => {
            const mine = m.sender.id === user?.id;
            const prev = chat.messages[i - 1];
            const grouped = prev && prev.sender.id === m.sender.id && Date.parse(m.createdAt) - Date.parse(prev.createdAt) < 5 * 60_000;
            return (
              <div key={m.id} className={cx('flex gap-2', mine && 'flex-row-reverse', grouped && '-mt-2')}>
                {grouped ? <span className="w-8 shrink-0" /> : <Avatar name={m.sender.name} />}
                <div className={cx('max-w-[75%]', mine && 'text-right')}>
                  {!grouped && (
                    <p className="mb-0.5 text-xs text-slate-500">
                      {mine ? 'You' : m.sender.name} · {chatTime(m.createdAt)}
                    </p>
                  )}
                  <p
                    className={cx(
                      'inline-block rounded-2xl px-3 py-2 text-left text-sm break-words whitespace-pre-wrap',
                      mine ? 'rounded-tr-sm bg-uf-blue text-white' : 'rounded-tl-sm bg-slate-100 text-slate-800',
                    )}
                  >
                    {m.body}
                  </p>
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="h-5 px-4 text-xs text-slate-500">
        {chat.typingNames.length > 0 && `${chat.typingNames.join(', ')} ${chat.typingNames.length === 1 ? 'is' : 'are'} typing…`}
      </div>
      <form onSubmit={submit} className="flex items-end gap-2 border-t border-slate-100 p-3">
        <textarea
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            chat.notifyTyping();
          }}
          onKeyDown={onKeyDown}
          rows={1}
          maxLength={2000}
          placeholder={chat.connected ? 'Message the group…' : 'Waiting for connection…'}
          className="max-h-32 flex-1 resize-none rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-uf-blue focus:ring-2 focus:ring-uf-blue/20 focus:outline-none"
        />
        <Button type="submit" loading={sending} disabled={!text.trim() || !chat.connected}>
          Send
        </Button>
      </form>
      {(sendError || chat.error) && <p className="px-4 pb-2 text-xs text-red-600">{sendError ?? chat.error}</p>}
    </Card>
  );
}
