import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { Avatar, PageLoader, cx } from './ui';

export function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2 font-bold tracking-tight text-uf-blue">
      <img src="/favicon.svg" alt="" className="h-7 w-7" />
      <span className="hidden sm:inline">
        Gator<span className="text-uf-orange">Groups</span>
      </span>
    </Link>
  );
}

const navClass = ({ isActive }: { isActive: boolean }) =>
  cx('rounded-lg px-3 py-1.5 text-sm font-medium transition', isActive ? 'bg-uf-blue/10 text-uf-blue' : 'text-slate-600 hover:bg-slate-100');

/** Shell for logged-in pages. Sends logged-out visitors to the login page. */
export function AppLayout() {
  const { user, loading, logout } = useAuth();
  const location = useLocation();

  if (loading) return <PageLoader />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4 sm:gap-4">
          <Logo />
          <nav className="flex gap-1">
            <NavLink to="/" end className={navClass}>
              Dashboard
            </NavLink>
            <NavLink to="/courses" className={navClass}>
              Courses
            </NavLink>
          </nav>
          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            <span className="hidden text-sm text-slate-600 sm:inline">{user.name}</span>
            <Avatar name={user.name} />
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
