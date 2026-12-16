import { useStartDm } from '../lib/dm';
import { useAuth } from '../lib/auth';
import { Button } from './ui';

/** "Message" button for group members, organisers and textbook sellers. Opens (or reuses) the DM thread. */
export function MessageButton({
  userId,
  groupId,
  textbookId,
  label = 'Message',
  variant = 'secondary',
}: {
  userId: string;
  groupId?: string;
  textbookId?: string;
  label?: string;
  variant?: 'primary' | 'secondary' | 'ghost';
}) {
  const { user } = useAuth();
  const start = useStartDm();
  if (user?.id === userId) return null; // no messaging yourself
  return (
    <span className="inline-flex flex-col items-end">
      <Button size="sm" variant={variant} loading={start.isPending} onClick={() => start.mutate({ userId, groupId, textbookId })}>
        {label}
      </Button>
      {start.error && <span className="mt-1 max-w-48 text-right text-[11px] text-red-600">{start.error.message}</span>}
    </span>
  );
}
