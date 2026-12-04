import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { getSocket } from '../lib/socket';
import type { ChatMessage, UserRef } from '../lib/types';

type Ack = { ok: true; message?: ChatMessage } | { ok: false; error: string };

/**
 * Everything the chat panel needs for one group:
 * history (with "load older"), live messages, who's online, who's typing, and send().
 *
 * Joining the socket room happens on every (re)connect, so a dropped Wi-Fi
 * connection recovers by itself, and missed messages are fetched again.
 */
export function useGroupChat(groupId: string, enabled: boolean, handlers: { onDeleted?: () => void; onMembers?: () => void } = {}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [online, setOnline] = useState<UserRef[]>([]);
  const [typing, setTyping] = useState<Record<string, { name: string; until: number }>>({});
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  // Merge by id: a message can arrive both from the socket and from a history fetch.
  const merge = useCallback((incoming: ChatMessage[]) => {
    setMessages((prev) => {
      const byId = new Map(prev.map((m) => [m.id, m]));
      incoming.forEach((m) => byId.set(m.id, m));
      return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    });
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const socket = getSocket();
    let cancelled = false;

    const loadLatest = async () => {
      try {
        const res = await api<{ messages: ChatMessage[]; hasMore: boolean }>(`/groups/${groupId}/messages?limit=50`);
        if (cancelled) return;
        merge(res.messages);
        setHasMore((h) => h || res.hasMore);
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    const join = () => {
      setConnected(true);
      socket.emit('group:join', { groupId }, (res: Ack) => {
        if (!res.ok) setError(res.error);
      });
      void loadLatest(); // catch up on anything sent while we were disconnected
    };

    const onMessage = (m: ChatMessage) => m.groupId === groupId && merge([m]);
    const onPresence = (p: { groupId: string; online: UserRef[] }) => p.groupId === groupId && setOnline(p.online);
    const onTyping = (p: { groupId: string; user: UserRef }) => {
      if (p.groupId !== groupId) return;
      setTyping((t) => ({ ...t, [p.user.id]: { name: p.user.name, until: Date.now() + 3000 } }));
    };
    const onDeleted = (p: { groupId: string }) => p.groupId === groupId && handlersRef.current.onDeleted?.();
    const onMembers = (p: { groupId: string }) => p.groupId === groupId && handlersRef.current.onMembers?.();
    const onDisconnect = () => setConnected(false);

    socket.on('connect', join);
    socket.on('disconnect', onDisconnect);
    socket.on('message:new', onMessage);
    socket.on('presence', onPresence);
    socket.on('typing', onTyping);
    socket.on('group:deleted', onDeleted);
    socket.on('group:members', onMembers);
    // Show history right away, even before the socket connects.
    if (socket.connected) join();
    else void loadLatest();

    return () => {
      cancelled = true;
      socket.emit('group:leave', { groupId }, () => {});
      socket.off('connect', join);
      socket.off('disconnect', onDisconnect);
      socket.off('message:new', onMessage);
      socket.off('presence', onPresence);
      socket.off('typing', onTyping);
      socket.off('group:deleted', onDeleted);
      socket.off('group:members', onMembers);
      setMessages([]);
      setOnline([]);
      setLoading(true);
    };
  }, [groupId, enabled, merge]);

  // Expire "is typing…" indicators.
  useEffect(() => {
    const t = setInterval(() => {
      setTyping((cur) => {
        const now = Date.now();
        const next = Object.fromEntries(Object.entries(cur).filter(([, v]) => v.until > now));
        return Object.keys(next).length === Object.keys(cur).length ? cur : next;
      });
    }, 1000);
    return () => clearInterval(t);
  }, []);

  const send = useCallback(
    (body: string) =>
      new Promise<void>((resolve, reject) => {
        getSocket()
          .timeout(8000)
          .emit('message:send', { groupId, body }, (err: Error | null, res: Ack) => {
            if (err) return reject(new Error('Not sent. Check your connection.'));
            if (!res.ok) return reject(new Error(res.error));
            if (res.message) merge([res.message]);
            resolve();
          });
      }),
    [groupId, merge],
  );

  const lastTypingSent = useRef(0);
  const notifyTyping = useCallback(() => {
    if (Date.now() - lastTypingSent.current < 2000) return; // throttle
    lastTypingSent.current = Date.now();
    getSocket().emit('typing', { groupId });
  }, [groupId]);

  const loadOlder = useCallback(async () => {
    const oldest = messages[0];
    if (!oldest) return;
    const res = await api<{ messages: ChatMessage[]; hasMore: boolean }>(
      `/groups/${groupId}/messages?limit=50&before=${encodeURIComponent(oldest.createdAt)}`,
    );
    merge(res.messages);
    setHasMore(res.hasMore);
  }, [groupId, messages, merge]);

  return {
    messages,
    online,
    typingNames: Object.values(typing).map((t) => t.name),
    hasMore,
    loading,
    connected,
    error,
    send,
    notifyTyping,
    loadOlder,
  };
}
