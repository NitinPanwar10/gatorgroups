import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { getSocket } from './socket';
import type { DmConversation } from './types';

/**
 * Keeps DM data fresh app-wide: when a direct message arrives, or a thread is
 * accepted, blocked or read in another tab, refetch the inbox and the badge.
 * Mounted once in the app layout.
 */
export function useDmLiveUpdates(enabled: boolean) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    const socket = getSocket();
    const refresh = (p: { conversationId: string }) => {
      queryClient.invalidateQueries({ queryKey: ['dms'] });
      queryClient.invalidateQueries({ queryKey: ['dm-unread'] });
      queryClient.invalidateQueries({ queryKey: ['dm', p.conversationId] });
    };
    socket.on('dm:message', refresh);
    socket.on('dm:updated', refresh);
    socket.on('dm:read', refresh);
    return () => {
      socket.off('dm:message', refresh);
      socket.off('dm:updated', refresh);
      socket.off('dm:read', refresh);
    };
  }, [enabled, queryClient]);
}

/** Opens (or reuses) a thread with someone and goes to it. */
export function useStartDm() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: { userId: string; groupId?: string; textbookId?: string }) =>
      api<{ conversation: DmConversation }>('/dms', { method: 'POST', body: args }),
    onSuccess: ({ conversation }) => {
      queryClient.invalidateQueries({ queryKey: ['dms'] });
      navigate(`/messages/${conversation.id}`);
    },
  });
}
