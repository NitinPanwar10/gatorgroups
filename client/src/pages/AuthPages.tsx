import { useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { ApiError, errorMessage } from '../lib/api';
import { Button, Card, ErrorBanner, Field, Input } from '../components/ui';
import { Logo } from '../components/Layout';

export function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="flex min-h-screen">
      <div className="hidden flex-1 flex-col justify-between bg-uf-blue p-10 text-white lg:flex">
        <div className="text-lg font-bold">
          Gator<span className="text-uf-orange">Groups</span>
        </div>
        <div className="max-w-md space-y-4">
          <h2 className="text-3xl font-bold leading-tight">Study together. Pick classes smarter. Save on books.</h2>
          <ul className="space-y-2 text-blue-100">
            <li>• Find or start a study group for any UF course, with live group chat</li>
            <li>• Read honest, anonymous reviews of courses and professors</li>
            <li>• Buy, borrow or give away textbooks from other Gators</li>
          </ul>
        </div>
        <p className="text-sm text-blue-200">Made by Gators, for Gators. Not affiliated with the University of Florida.</p>
      </div>
      <div className="flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-sm space-y-6">
          <div className="lg:hidden">
            <Logo />
          </div>
          <div>
            <h1 className="text-2xl font-bold">{title}</h1>
            <p className="text-sm text-slate-500">{subtitle}</p>
          </div>
          <Card className="p-6">{children}</Card>
        </div>
      </div>
    </div>
  );
}

export function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to={from} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email, password);
      navigate(from, { replace: true });
    } catch (err) {
      // Right password but the UF email was never confirmed: go to the code screen.
      if (err instanceof ApiError && err.code === 'EMAIL_NOT_VERIFIED') {
        navigate('/verify', { state: { email: email.trim().toLowerCase(), from } });
        return;
      }
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Welcome back" subtitle="Log in with your UF email.">
      <form onSubmit={submit} className="space-y-4">
        <ErrorBanner message={error} />
        <Field label="UF email">
          <Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="albert@ufl.edu" />
        </Field>
        <Field label="Password">
          <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <div className="-mt-2 text-right">
          <Link to="/forgot" state={{ email }} className="text-sm font-medium text-uf-blue hover:underline">
            Forgot password?
          </Link>
        </div>
        <Button type="submit" className="w-full" loading={busy}>
          Log in
        </Button>
        <p className="text-center text-sm text-slate-500">
          New here?{' '}
          <Link to="/register" className="font-medium text-uf-blue hover:underline">
            Create an account
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}

export function RegisterPage() {
  const { user, register } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState<ApiError | Error | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/" replace />;

  const set = (k: keyof typeof form) => (e: ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  const fieldError = (k: string) => (error instanceof ApiError ? error.field(k) : undefined);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await register(form.name, form.email, form.password);
      if (result.needsVerification) {
        navigate('/verify', { state: { email: result.email, emailSent: result.emailSent, from: '/courses' } });
      } else {
        navigate('/courses', { replace: true });
      }
    } catch (err) {
      setError(err as Error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Join GatorGroups" subtitle="Only @ufl.edu emails can sign up.">
      <form onSubmit={submit} className="space-y-4">
        <ErrorBanner message={error && !(error instanceof ApiError && error.details) ? error.message : null} />
        <Field label="Your name" error={fieldError('name')}>
          <Input autoComplete="name" required value={form.name} onChange={set('name')} placeholder="Albert Gator" />
        </Field>
        <Field label="UF email" error={fieldError('email')}>
          <Input type="email" autoComplete="email" required value={form.email} onChange={set('email')} placeholder="albert@ufl.edu" />
        </Field>
        <Field label="Password" error={fieldError('password')} hint="At least 8 characters">
          <Input type="password" autoComplete="new-password" required minLength={8} value={form.password} onChange={set('password')} />
        </Field>
        <Button type="submit" className="w-full" loading={busy}>
          Create account
        </Button>
        <p className="text-center text-sm text-slate-500">
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-uf-blue hover:underline">
            Log in
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}
