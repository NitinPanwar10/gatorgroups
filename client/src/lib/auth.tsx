import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, setUnauthorizedHandler, tokenStore } from './api';
import { disconnectSocket } from './socket';
import type { User } from './types';

/** What registering returns: either a pending verification or (if verification is off) a session. */
export type RegisterResult = { needsVerification: true; email: string; emailSent: boolean } | { needsVerification: false };

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string) => Promise<RegisterResult>;
  verify: (email: string, code: string) => Promise<void>;
  resend: (email: string) => Promise<void>;
  forgotPassword: (email: string) => Promise<void>;
  resetPassword: (email: string, code: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(() => !!tokenStore.get());
  const queryClient = useQueryClient();

  const logout = useCallback(() => {
    tokenStore.set(null);
    disconnectSocket();
    queryClient.clear();
    setUser(null);
  }, [queryClient]);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    if (!tokenStore.get()) return;
    api<{ user: User }>('/auth/me')
      .then(({ user }) => setUser(user))
      .catch(() => logout())
      .finally(() => setLoading(false));
  }, [logout]);

  const value = useMemo<AuthState>(
    () => ({
      user,
      loading,
      logout,
      login: async (email, password) => {
        const res = await api<{ token: string; user: User }>('/auth/login', { method: 'POST', body: { email, password } });
        tokenStore.set(res.token);
        setUser(res.user);
      },
      register: async (name, email, password) => {
        const res = await api<{ token?: string; user?: User; needsVerification?: boolean; email?: string; emailSent?: boolean }>(
          '/auth/register',
          { method: 'POST', body: { name, email, password } },
        );
        if (res.token && res.user) {
          tokenStore.set(res.token);
          setUser(res.user);
          return { needsVerification: false };
        }
        return { needsVerification: true, email: res.email ?? email, emailSent: res.emailSent ?? true };
      },
      verify: async (email, code) => {
        const res = await api<{ token: string; user: User }>('/auth/verify', { method: 'POST', body: { email, code } });
        tokenStore.set(res.token);
        setUser(res.user);
      },
      resend: async (email) => {
        await api('/auth/resend', { method: 'POST', body: { email } });
      },
      forgotPassword: async (email) => {
        await api('/auth/forgot', { method: 'POST', body: { email } });
      },
      resetPassword: async (email, code, password) => {
        const res = await api<{ token: string; user: User }>('/auth/reset', {
          method: 'POST',
          body: { email, code, password },
        });
        tokenStore.set(res.token);
        setUser(res.user);
      },
    }),
    [user, loading, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
