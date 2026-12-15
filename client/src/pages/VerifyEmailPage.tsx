import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { ApiError, errorMessage } from '../lib/api';
import { Button, ErrorBanner, Field, Input } from '../components/ui';
import { AuthShell } from './AuthPages';

const STORAGE_KEY = 'gg_verify_email';
const COOLDOWN_S = 60;

interface VerifyState {
  email?: string;
  emailSent?: boolean;
  from?: string;
}

/** Remembers the email across a page refresh, so the student doesn't have to start over. */
function useRememberedEmail(fromState?: string) {
  const [email, setEmail] = useState(() => {
    if (fromState) return fromState;
    try {
      return sessionStorage.getItem(STORAGE_KEY) ?? '';
    } catch {
      return '';
    }
  });
  useEffect(() => {
    try {
      if (email) sessionStorage.setItem(STORAGE_KEY, email);
    } catch {
      /* storage unavailable: fine */
    }
  }, [email]);
  return [email, setEmail] as const;
}

export function VerifyEmailPage() {
  const { user, verify, resend } = useAuth();
  const navigate = useNavigate();
  const state = (useLocation().state as VerifyState | null) ?? {};
  const [email, setEmail] = useRememberedEmail(state.email);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(state.emailSent === false ? "We couldn't send the email. Try 'Send a new code'." : null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A code was just sent when we arrive from sign-up or login, so start the resend timer.
  const [cooldown, setCooldown] = useState(state.email && state.emailSent !== false ? COOLDOWN_S : 0);
  const submitted = useRef('');

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (code.length !== 6 || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await verify(email.trim().toLowerCase(), code);
      try {
        sessionStorage.removeItem(STORAGE_KEY);
      } catch {
        /* ignore */
      }
      navigate(state.from ?? '/courses', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  // Submit automatically once all 6 digits are in (once per code).
  useEffect(() => {
    if (code.length === 6 && submitted.current !== code && email) {
      submitted.current = code;
      void submit();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  const sendNew = async () => {
    setError(null);
    setNotice(null);
    try {
      await resend(email.trim().toLowerCase());
      setNotice(`New code sent to ${email}.`);
      setCooldown(COOLDOWN_S);
      submitted.current = '';
    } catch (err) {
      const retry = err instanceof ApiError ? Number((err.details as { retryAfterSec?: number } | undefined)?.retryAfterSec) : NaN;
      if (Number.isFinite(retry) && retry > 0) setCooldown(retry);
      setError(errorMessage(err));
    }
  };

  // After all hooks (React needs the same hooks on every render).
  if (user) return <Navigate to={state.from ?? '/'} replace />;

  return (
    <AuthShell title="Check your UF email" subtitle="Enter the 6-digit code we sent you.">
      <form onSubmit={submit} className="space-y-4">
        {state.email ? (
          <p className="text-sm text-slate-600">
            We sent a code to <span className="font-medium text-slate-900">{email}</span>.
          </p>
        ) : (
          <Field label="Your UF email">
            <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="albert@ufl.edu" />
          </Field>
        )}

        <ErrorBanner message={error} />
        {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{notice}</div>}

        <Field label="Verification code">
          <Input
            autoFocus
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="123456"
            className="text-center text-2xl font-semibold tracking-[0.5em]"
            aria-label="6-digit code"
          />
        </Field>

        <Button type="submit" className="w-full" loading={busy} disabled={code.length !== 6 || !email}>
          Verify and continue
        </Button>

        <div className="flex items-center justify-between text-sm">
          <button
            type="button"
            onClick={sendNew}
            disabled={cooldown > 0 || !email}
            className="font-medium text-uf-blue enabled:hover:underline disabled:text-slate-400"
          >
            {cooldown > 0 ? `Send a new code in ${cooldown}s` : 'Send a new code'}
          </button>
          <Link to="/register" className="text-slate-500 hover:text-slate-800">
            Wrong email?
          </Link>
        </div>

        <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
          Not in your inbox after a minute? Check your <strong>Junk</strong> or <strong>Spam</strong> folder (UF email uses
          Outlook). The code expires after 15 minutes.
        </p>
      </form>
    </AuthShell>
  );
}
