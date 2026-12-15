import { useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { ApiError, errorMessage } from '../lib/api';
import { Button, ErrorBanner, Field, Input } from '../components/ui';
import { AuthShell } from './AuthPages';

const COOLDOWN_S = 60;

/**
 * Two steps on one page:
 *  1. enter your UF email -> we email a 6-digit code
 *  2. enter the code and a new password -> you're logged in
 */
export function ForgotPasswordPage() {
  const { user, forgotPassword, resetPassword } = useAuth();
  const navigate = useNavigate();
  const initialEmail = (useLocation().state as { email?: string } | null)?.email ?? '';
  const [step, setStep] = useState<'email' | 'reset'>('email');
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<ApiError | Error | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  if (user) return <Navigate to="/" replace />;

  const fieldError = (k: string) => (error instanceof ApiError ? error.field(k) : undefined);
  const topError = error && !(error instanceof ApiError && error.details && !error.code && error.status === 400 && Object.keys(error.details).length)
    ? error.message
    : null;

  const sendCode = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await forgotPassword(email.trim().toLowerCase());
      setStep('reset');
      setCooldown(COOLDOWN_S);
      setNotice(`If ${email.trim()} has a GatorGroups account, we just sent it a code.`);
    } catch (err) {
      setError(err as Error);
    } finally {
      setBusy(false);
    }
  };

  const submitReset = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await resetPassword(email.trim().toLowerCase(), code, password);
      navigate('/', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err : new Error(errorMessage(err)));
    } finally {
      setBusy(false);
    }
  };

  if (step === 'email') {
    return (
      <AuthShell title="Forgot your password?" subtitle="We'll email you a code to set a new one.">
        <form onSubmit={sendCode} className="space-y-4">
          <ErrorBanner message={topError} />
          <Field label="UF email" error={fieldError('email')}>
            <Input
              type="email"
              autoComplete="email"
              autoFocus
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="albert@ufl.edu"
            />
          </Field>
          <Button type="submit" className="w-full" loading={busy}>
            Send reset code
          </Button>
          <p className="text-center text-sm text-slate-500">
            Remembered it?{' '}
            <Link to="/login" className="font-medium text-uf-blue hover:underline">
              Back to log in
            </Link>
          </p>
        </form>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Set a new password" subtitle={`Enter the code we sent to ${email.trim()}.`}>
      <form onSubmit={submitReset} className="space-y-4">
        <ErrorBanner message={topError} />
        {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{notice}</div>}

        <Field label="6-digit code" error={fieldError('code')}>
          <Input
            autoFocus
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            required
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="123456"
            className="text-center text-2xl font-semibold tracking-[0.5em]"
            aria-label="6-digit code"
          />
        </Field>
        <Field label="New password" error={fieldError('password')} hint="At least 8 characters">
          <Input
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>

        <Button type="submit" className="w-full" loading={busy} disabled={code.length !== 6 || password.length < 8}>
          Save new password
        </Button>

        <div className="flex items-center justify-between text-sm">
          <button
            type="button"
            onClick={() => void sendCode()}
            disabled={cooldown > 0 || busy}
            className="font-medium text-uf-blue enabled:hover:underline disabled:text-slate-400"
          >
            {cooldown > 0 ? `Send a new code in ${cooldown}s` : 'Send a new code'}
          </button>
          <button
            type="button"
            onClick={() => {
              setStep('email');
              setCode('');
              setError(null);
              setNotice(null);
            }}
            className="text-slate-500 hover:text-slate-800"
          >
            Different email?
          </button>
        </div>

        <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
          Not in your inbox after a minute? Check your <strong>Junk</strong> or <strong>Spam</strong> folder. The code expires
          after 15 minutes.
        </p>
      </form>
    </AuthShell>
  );
}
