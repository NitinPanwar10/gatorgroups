import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { getSocket } from '../lib/socket';
import { chatTime, relativeDay } from '../lib/format';
import type { DirectMessage, DmConversation } from '../lib/types';
import { Avatar, Button, Card, EmptyState, ErrorBanner, PageLoader, Spinner, cx } from '../components/ui';

interface Inbox {
  chats: DmConversation[];
  requests: DmConversation[];
  unread: number;
}

/** /messages and /messages/:id: thread list on the left, the open thread on the right. */
export function MessagesPage() {
  const { id } = useParams();
  const [tab, setTab] = useState<'chats' | 'requests'>('chats');
  const { data, isLoading, error } = useQuery({ queryKey: ['dms'], queryFn: () => api<Inbox>('/dms') });

  // Opening a request from a link should show the Requests tab.
  useEffect(() => {
    if (id && data?.requests.some((r) => r.id === id)) setTab('requests');
  }, [id, data]);

  const list = tab === 'chats' ? data?.chats : data?.requests;
  const requestUnread = data?.requests.length ?? 0;

  return (
    <div className="grid gap-4 md:grid-cols-[20rem_1fr]">
      <Card className={cx('flex flex-col overflow-hidden md:h-[calc(100vh-8rem)]', id && 'hidden md:flex')}>
        <div className="border-b border-slate-100 px-4 pt-4">
          <h1 className="text-lg font-bold">Messages</h1>
          <div className="mt-3 flex gap-4 text-sm">
            {(['chats', 'requests'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={cx(
                  'border-b-2 pb-2 font-medium capitalize',
                  tab === t ? 'border-uf-orange text-slate-900' : 'border-transparent text-slate-500',
                )}
              >
                {t}
                {t === 'requests' && requestUnread > 0 && (
                  <span className="ml-1.5 rounded-full bg-uf-orange px-1.5 text-xs text-white">{requestUnread}</span>
                )}
              </button>
            ))}
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">
          {isLoading ? (
            <PageLoader />
          ) : error ? (
            <div className="p-4">
              <ErrorBanner message={error.message} />
            </div>
          ) : !list?.length ? (
            <p className="p-6 text-center text-sm text-slate-500">
              {tab === 'chats'
                ? 'No messages yet. Message someone from a study group or a textbook listing.'
                : 'No message requests.'}
            </p>
          ) : (
            list.map((c) => <ThreadRow key={c.id} c={c} active={c.id === id} />)
          )}
        </div>
      </Card>

      {id ? (
        <ConversationView id={id} />
      ) : (
        <Card className="hidden items-center justify-center p-8 text-center md:flex md:h-[calc(100vh-8rem)]">
          <div>
            <p className="font-semibold">Your messages</p>
            <p className="mt-1 max-w-xs text-sm text-slate-500">
              You can message people in your study groups, textbook sellers, and classmates in your courses.
            </p>
          </div>
        </Card>
      )}
    </div>
  );
}

function ThreadRow({ c, active }: { c: DmConversation; active: boolean }) {
  return (
    <Link
      to={`/messages/${c.id}`}
      className={cx('flex items-center gap-3 border-b border-slate-50 px-4 py-3 transition', active ? 'bg-uf-blue/5' : 'hover:bg-slate-50')}
    >
      <Avatar name={c.other.name} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className={cx('truncate text-sm', c.unread ? 'font-bold' : 'font-medium')}>{c.other.name}</span>
          {c.lastMessageAt && <span className="shrink-0 text-[11px] text-slate-400">{relativeDay(c.lastMessageAt)}</span>}
        </div>
        <p className={cx('truncate text-xs', c.unread ? 'font-semibold text-slate-800' : 'text-slate-500')}>
          {c.lastMessage ? `${c.lastMessage.fromMe ? 'You: ' : ''}${c.lastMessage.body}` : (c.context ?? 'New conversation')}
        </p>
      </div>
      {c.unread > 0 && (
        <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-uf-orange px-1.5 text-[11px] font-bold text-white">
          {c.unread}
        </span>
      )}
    </Link>
  );
}

function ConversationView({ id }: { id: string }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ['dm', id],
    queryFn: () => api<{ conversation: DmConversation }>(`/dms/${id}`),
  });
  const conv = data?.conversation;

  const [messages, setMessages] = useState<DirectMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(true);
  const [typingUntil, setTypingUntil] = useState(0);
  const [text, setText] = useState('');
  const [sendError, setSendError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const lastTyping = useRef(0);

  const merge = useCallback((incoming: DirectMessage[]) => {
    setMessages((prev) => {
      const byId = new Map(prev.map((m) => [m.id, m]));
      incoming.forEach((m) => byId.set(m.id, m));
      return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    });
  }, []);

  const markRead = useCallback(() => {
    void api(`/dms/${id}/read`, { method: 'POST' }).then(() => {
      queryClient.invalidateQueries({ queryKey: ['dms'] });
      queryClient.invalidateQueries({ queryKey: ['dm-unread'] });
    });
  }, [id, queryClient]);

  // Load history, mark as read, and listen for new messages and typing.
  useEffect(() => {
    let cancelled = false;
    setMessages([]);
    setLoadingMessages(true);
    setSendError(null);
    setNotice(null);
    api<{ messages: DirectMessage[]; hasMore: boolean }>(`/dms/${id}/messages?limit=50`)
      .then((res) => {
        if (cancelled) return;
        merge(res.messages);
        setHasMore(res.hasMore);
      })
      .catch(() => {})
      .finally(() => !cancelled && setLoadingMessages(false));
    markRead();

    const socket = getSocket();
    const onMessage = (m: DirectMessage) => {
      if (m.conversationId !== id) return;
      merge([m]);
      setTypingUntil(0);
      if (m.senderId !== user?.id) markRead();
    };
    const onTyping = (p: { conversationId: string }) => p.conversationId === id && setTypingUntil(Date.now() + 3000);
    socket.on('dm:message', onMessage);
    socket.on('dm:typing', onTyping);
    return () => {
      cancelled = true;
      socket.off('dm:message', onMessage);
      socket.off('dm:typing', onTyping);
    };
  }, [id, merge, markRead, user?.id]);

  // Hide "typing…" after a few seconds of silence.
  const [, tick] = useState(0);
  useEffect(() => {
    if (!typingUntil) return;
    const t = setTimeout(() => tick((n) => n + 1), Math.max(0, typingUntil - Date.now()) + 50);
    return () => clearTimeout(t);
  }, [typingUntil]);
  const otherTyping = typingUntil > Date.now();

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, loadingMessages]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['dm', id] });
    queryClient.invalidateQueries({ queryKey: ['dms'] });
  };

  const sendMsg = useMutation({
    mutationFn: (body: string) => api<{ message: DirectMessage }>(`/dms/${id}/messages`, { method: 'POST', body: { body } }),
    onSuccess: ({ message }) => {
      merge([message]);
      setText('');
      refresh();
    },
    onError: (err) => setSendError(errorMessage(err)),
  });
  const action = useMutation({
    mutationFn: (what: 'accept' | 'decline' | 'block' | 'unblock') => api(`/dms/${id}/${what}`, { method: 'POST' }),
    onSuccess: (_d, what) => {
      setMenuOpen(false);
      refresh();
      queryClient.invalidateQueries({ queryKey: ['dm-unread'] });
      if (what === 'decline') navigate('/messages');
    },
    onError: (err) => setNotice(errorMessage(err)),
  });
  const report = useMutation({
    mutationFn: () => api(`/dms/${id}/report`, { method: 'POST', body: {} }),
    onSuccess: () => {
      setMenuOpen(false);
      setNotice('Thanks. We received your report. You can also block this person.');
    },
    onError: (err) => {
      setMenuOpen(false);
      setNotice(errorMessage(err));
    },
  });

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const body = text.trim();
    if (!body || sendMsg.isPending) return;
    setSendError(null);
    sendMsg.mutate(body);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };
  const onType = (v: string) => {
    setText(v);
    setSendError(null);
    if (Date.now() - lastTyping.current > 2000) {
      lastTyping.current = Date.now();
      getSocket().emit('dm:typing', { conversationId: id });
    }
  };
  const loadOlder = async () => {
    const oldest = messages[0];
    if (!oldest) return;
    const res = await api<{ messages: DirectMessage[]; hasMore: boolean }>(
      `/dms/${id}/messages?limit=50&before=${encodeURIComponent(oldest.createdAt)}`,
    );
    merge(res.messages);
    setHasMore(res.hasMore);
  };

  if (isLoading) return <Card className="md:h-[calc(100vh-8rem)]"><PageLoader /></Card>;
  if (error || !conv) return <ErrorBanner message={error?.message ?? 'Conversation not found'} />;

  const canSend = conv.status !== 'declined' && !conv.blockedByMe;

  return (
    <Card className="flex h-[calc(100vh-8rem)] min-h-96 flex-col">
      <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3">
        <Link to="/messages" className="text-slate-500 md:hidden" aria-label="Back to messages">
          ←
        </Link>
        <Avatar name={conv.other.name} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{conv.other.name}</p>
          <p className="truncate text-xs text-slate-500">{otherTyping ? 'typing…' : (conv.context ?? '')}</p>
        </div>
        <div className="relative">
          <button onClick={() => setMenuOpen((o) => !o)} className="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100" aria-label="More">
            •••
          </button>
          {menuOpen && (
            <div className="absolute right-0 z-10 mt-1 w-44 rounded-lg border border-slate-200 bg-white py-1 text-sm shadow-lg">
              <button
                className="block w-full px-3 py-2 text-left hover:bg-slate-50"
                onClick={() => action.mutate(conv.blockedByMe ? 'unblock' : 'block')}
              >
                {conv.blockedByMe ? 'Unblock' : 'Block'} {conv.other.name.split(' ')[0]}
              </button>
              <button className="block w-full px-3 py-2 text-left text-red-600 hover:bg-red-50" onClick={() => report.mutate()}>
                Report conversation
              </button>
            </div>
          )}
        </div>
      </div>

      {conv.status === 'request_received' && (
        <div className="border-b border-slate-100 bg-amber-50 px-4 py-3 text-sm">
          <p>
            <strong>{conv.other.name}</strong> wants to message you{conv.context ? ` (${conv.context})` : ''}. They won't know
            you've seen this unless you reply or accept.
          </p>
          <div className="mt-2 flex gap-2">
            <Button size="sm" loading={action.isPending && action.variables === 'accept'} onClick={() => action.mutate('accept')}>
              Accept
            </Button>
            <Button size="sm" variant="secondary" onClick={() => action.mutate('decline')}>
              Decline
            </Button>
          </div>
        </div>
      )}
      {conv.status === 'request_sent' && (
        <p className="border-b border-slate-100 bg-slate-50 px-4 py-2 text-xs text-slate-600">
          Message request sent. You can send up to 3 messages until {conv.other.name.split(' ')[0]} accepts.
        </p>
      )}
      {notice && <p className="border-b border-slate-100 bg-blue-50 px-4 py-2 text-xs text-uf-blue">{notice}</p>}

      <div ref={scroller} className="flex-1 space-y-2 overflow-y-auto px-4 py-4">
        {hasMore && (
          <div className="text-center">
            <Button variant="ghost" size="sm" onClick={loadOlder}>
              Load older messages
            </Button>
          </div>
        )}
        {loadingMessages ? (
          <div className="flex justify-center py-10 text-slate-400">
            <Spinner />
          </div>
        ) : messages.length === 0 ? (
          <EmptyState title={`Say hi to ${conv.other.name.split(' ')[0]} 👋`}>{conv.context}</EmptyState>
        ) : (
          messages.map((m, i) => {
            const mine = m.senderId === user?.id;
            const prev = messages[i - 1];
            const showTime = !prev || Date.parse(m.createdAt) - Date.parse(prev.createdAt) > 10 * 60_000;
            return (
              <div key={m.id}>
                {showTime && <p className="my-2 text-center text-[11px] text-slate-400">{chatTime(m.createdAt)}</p>}
                <div className={cx('flex', mine && 'justify-end')}>
                  <p
                    className={cx(
                      'max-w-[75%] rounded-2xl px-3 py-2 text-sm break-words whitespace-pre-wrap',
                      mine ? 'rounded-br-sm bg-uf-blue text-white' : 'rounded-bl-sm bg-slate-100 text-slate-800',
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

      {canSend ? (
        <form onSubmit={submit} className="flex items-end gap-2 border-t border-slate-100 p-3">
          <textarea
            value={text}
            onChange={(e) => onType(e.target.value)}
            onKeyDown={onKeyDown}
            rows={1}
            maxLength={2000}
            placeholder={`Message ${conv.other.name.split(' ')[0]}…`}
            className="max-h-32 flex-1 resize-none rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-uf-blue focus:ring-2 focus:ring-uf-blue/20 focus:outline-none"
          />
          <Button type="submit" loading={sendMsg.isPending} disabled={!text.trim()}>
            Send
          </Button>
        </form>
      ) : (
        <p className="border-t border-slate-100 p-4 text-center text-sm text-slate-500">
          {conv.blockedByMe ? (
            <>
              You blocked {conv.other.name.split(' ')[0]}.{' '}
              <button className="font-medium text-uf-blue hover:underline" onClick={() => action.mutate('unblock')}>
                Unblock
              </button>
            </>
          ) : (
            'This message request was declined.'
          )}
        </p>
      )}
      {sendError && <p className="px-4 pb-2 text-xs text-red-600">{sendError}</p>}
    </Card>
  );
}
