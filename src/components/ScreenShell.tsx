import type {ReactNode} from 'react';
import {ArrowLeft, LogOut, Sparkles} from 'lucide-react';
import {useAuth} from '../app/AuthContext';
import {Link, useRouter} from '../app/router';
import {ROUTES} from '../app/routes';

interface ScreenShellProps {
  audience: string;
  title: string;
  purpose: string;
  moduleName?: string;
  children: ReactNode;
}

export function ScreenShell({audience, title, purpose, children}: ScreenShellProps) {
  const {teacherProfile, signOutTeacher} = useAuth();
  const {navigate} = useRouter();
  const isTeacherAudience = audience === 'Teacher';

  return (
    <section className="mx-auto w-full max-w-6xl space-y-7">
      <div className="relative isolate overflow-hidden rounded-[2rem] border border-white/80 bg-gradient-to-br from-white via-sky-50 to-violet-50 px-6 py-7 shadow-[0_12px_40px_rgba(74,111,170,0.10)] sm:px-9 sm:py-9">
        <div aria-hidden="true" className="pointer-events-none absolute -right-12 -top-20 -z-10 h-64 w-64 rounded-full bg-yellow-200/50 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-24 left-1/3 -z-10 h-56 w-56 rounded-full bg-sky-200/60 blur-3xl" />
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="inline-flex items-center gap-2 rounded-full border border-sky-100 bg-white/85 px-3.5 py-2 text-xs font-extrabold tracking-wide text-sky-700 shadow-sm">
            <Sparkles className="h-4 w-4 text-amber-500" aria-hidden="true" />
            <span>{isTeacherAudience ? 'TEACHER CONTROL ROOM' : 'MYSTERY ROOMS ADVENTURE'}</span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {isTeacherAudience && teacherProfile ? (
              <div className="flex items-center gap-3 rounded-full border border-white bg-white/80 py-1.5 pl-3 pr-1.5 text-xs text-slate-600 shadow-sm">
                <span className="font-bold text-slate-700">{teacherProfile.username}</span>
                <button
                  type="button"
                  onClick={() => {
                    signOutTeacher()
                      .then(() => navigate(ROUTES.teacherSignIn))
                      .catch(() => undefined);
                  }}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-rose-50 px-3 text-xs font-bold text-rose-700 transition hover:bg-rose-100"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  Sign Out
                </button>
              </div>
            ) : null}
            <Link
              to={ROUTES.home}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-white bg-white/80 px-3.5 text-xs font-bold text-slate-600 shadow-sm transition hover:bg-white hover:text-sky-700"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Home
            </Link>
          </div>
        </div>

        <div className="mt-7 max-w-3xl">
          <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-violet-600">{audience}</p>
          <h1 className="mt-2 font-display text-3xl font-extrabold tracking-tight text-slate-800 sm:text-4xl lg:text-5xl">
            {title}
          </h1>
          <p className="mt-3 max-w-2xl text-sm font-medium leading-7 text-slate-600 sm:text-base">
            {purpose}
          </p>
        </div>
      </div>

      <div className="space-y-7 [&_[class*='rounded-2xl'][class*='bg-white']]:shadow-[0_8px_26px_rgba(74,111,170,0.07)] [&_[class*='rounded-2xl'][class*='bg-white']]:transition-shadow [&_[class*='rounded-2xl'][class*='bg-white']]:duration-200">
        {children}
      </div>
    </section>
  );
}
