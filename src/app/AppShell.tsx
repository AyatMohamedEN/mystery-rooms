import type {ReactNode} from 'react';
import {useAuth} from './AuthContext';
import {Link, useRouter} from './router';
import {PHASE_1_ROUTES, ROUTES} from './routes';

export function AppShell({children}: {children: ReactNode}) {
  const {pathname, navigate} = useRouter();
  const {teacherProfile, signOutTeacher, studentCredential} = useAuth();

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-6 py-4">
          <Link
            to={ROUTES.home}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Mystery Rooms
          </Link>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600"
          >
            <Link
              to={ROUTES.teacherSignIn}
              className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 ${
                pathname === ROUTES.teacherSignIn
                  ? 'text-slate-900 underline underline-offset-4'
                  : ''
              }`}
            >
              Sign In
            </Link>
            <Link
              to={ROUTES.createSession}
              className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 ${
                pathname === ROUTES.createSession
                  ? 'text-slate-900 underline underline-offset-4'
                  : ''
              }`}
            >
              New Session
            </Link>
            <Link
              to={ROUTES.teacherDashboard}
              className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 ${
                pathname === ROUTES.teacherDashboard
                  ? 'text-slate-900 underline underline-offset-4'
                  : ''
              }`}
            >
              Dashboard
            </Link>
            <Link
              to={ROUTES.detective}
              className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 ${
                pathname === ROUTES.detective
                  ? 'text-slate-900 underline underline-offset-4'
                  : ''
              }`}
            >
              Detective
            </Link>
            <Link
              to={ROUTES.secretKeeper}
              className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 ${
                pathname === ROUTES.secretKeeper
                  ? 'text-slate-900 underline underline-offset-4'
                  : ''
              }`}
            >
              Secret Keeper
            </Link>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {teacherProfile ? (
              <div className="hidden sm:flex items-center gap-2 text-xs text-slate-600">
                <span className="font-medium text-slate-800">{teacherProfile.username}</span>
                <button
                  type="button"
                  onClick={() => {
                    signOutTeacher()
                      .then(() => navigate(ROUTES.teacherSignIn))
                      .catch(() => undefined);
                  }}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-slate-400 hover:text-slate-900 whitespace-nowrap"
                >
                  Sign Out
                </button>
              </div>
            ) : null}

            {studentCredential ? (
              <Link
                to={ROUTES.waiting}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:border-slate-400 whitespace-nowrap shrink-0"
              >
                {studentCredential.displayName}
              </Link>
            ) : (
              <Link
                to={ROUTES.studentJoin}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Student Join
              </Link>
            )}
          </div>
        </div>
      </header>

      <div className="border-b border-slate-200 bg-slate-100/70">
        <div className="mx-auto flex max-w-6xl items-center gap-1 overflow-x-auto px-6 py-2">
          <Link
            to={ROUTES.home}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              pathname === ROUTES.home
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Overview
          </Link>
          {PHASE_1_ROUTES.map((route) => {
            const active = pathname === route.path;
            return (
              <Link
                key={route.path}
                to={route.path}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {route.label}
              </Link>
            );
          })}
        </div>
      </div>

      <main className="flex-1 px-6 py-10">{children}</main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-4 text-xs text-slate-500">
          <span>Mystery Rooms</span>
          <span>Authentication, Shared Session Access &amp; Approval</span>
        </div>
      </footer>
    </div>
  );
}
