import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useDmLiveUpdates } from '../lib/dm';
import { useAuth } from '../lib/auth';
import { Avatar, PageLoader, cx } from './ui';

export function Logo() {
  return (
    <Link to="/" className="flex shrink-0 items-center gap-2 font-bold tracking-tight text-uf-blue">
      <img src="/favicon.svg" alt="" className="h-7 w-7 shrink-0" />
      <span className="hidden sm:inline">
        Gator<span className="text-uf-orange">Groups</span>
      </span>
    </Link>
  );
}

const navClass = ({ isActive }: { isActive: boolean }) =>
  cx('rounded-lg px-2 py-1.5 text-sm font-medium transition sm:px-3', isActive ? 'bg-uf-blue/10 text-uf-blue' : 'text-slate-600 hover:bg-slate-100');

/** Shell for logged-in pages. Sends logged-out visitors to the login page. */
export function AppLayout() {
  const { user, loading, logout } = useAuth();
  const location = useLocation();
  useDmLiveUpdates(!!user);
  const { data: unread } = useQuery({
    queryKey: ['dm-unread'],
    queryFn: () => api<{ count: number }>('/dms/unread'),
    enabled: !!user,
    refetchInterval: 60_000, // backup in case a live update was missed
  });

  if (loading) return <PageLoader />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4 sm:gap-4">
          <Logo />
          <nav className="flex gap-0.5 sm:gap-1">
            <NavLink to="/" end className={navClass}>
              <span className="sm:hidden">Home</span>
              <span className="hidden sm:inline">Dashboard</span>
            </NavLink>
            <NavLink to="/courses" className={navClass}>
              Courses
            </NavLink>
            <NavLink to="/messages" className={navClass}>
              <span className="inline-flex items-center gap-1.5">
                Messages
                {!!unread?.count && (
                  <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-uf-orange px-1.5 text-[11px] font-bold text-white">
                    {unread.count > 99 ? '99+' : unread.count}
                  </span>
                )}
              </span>
            </NavLink>
          </nav>
          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            <span className="hidden text-sm text-slate-600 sm:inline">{user.name}</span>
            <span className="hidden sm:block">
              <Avatar name={user.name} />
            </span>
            <button onClick={logout} className="text-sm whitespace-nowrap text-slate-500 hover:text-slate-800">
              Log out
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}
