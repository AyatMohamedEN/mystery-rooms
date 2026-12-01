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
    <section className="screen-shell mx-auto w-full max-w-6xl space-y-7 sm:space-y-9">
      <div className="screen-hero relative overflow-hidden rounded-[2rem] px-6 py-7 text-white shadow-lg sm:px-9 sm:py-9">
        <div className="pointer-events-none absolute -right-10 -top-16 h-52 w-52 rounded-full bg-white/10" />
        <div className="pointer-events-none absolute -bottom-24 right-1/3 h-48 w-48 rounded-full bg-[#FFD66B]/15" />
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
          <div className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/15 px-3 py-1.5 text-xs font-extrabold uppercase tracking-[0.14em] text-white/95">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> {isTeacherAudience ? 'Teacher corner' : 'Adventure zone'}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {isTeacherAudience && teacherProfile ? (
              <div className="flex items-center gap-3 rounded-full border border-white/20 bg-white/15 px-3 py-2 text-xs font-bold text-white">
                <span>{teacherProfile.username}</span>
                <button type="button" onClick={() => signOutTeacher().then(() => navigate(ROUTES.teacherSignIn)).catch(() => undefined)} className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1.5 hover:bg-white/25">
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" /> Sign out
                </button>
              </div>
            ) : null}
            <Link to={ROUTES.home} className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3 py-2 text-xs font-bold text-white transition-colors hover:bg-white/20">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Home
            </Link>
          </div>
        </div>
        <div className="relative z-10 mt-7 max-w-3xl">
          <p className="mb-2 text-xs font-extrabold uppercase tracking-[0.2em] text-white/70">{audience}</p>
          <h1 className="font-display text-3xl font-extrabold leading-tight tracking-tight sm:text-4xl lg:text-5xl">{title}</h1>
          <p className="mt-3 max-w-2xl text-sm font-medium leading-relaxed text-white/85 sm:text-base">{purpose}</p>
        </div>
      </div>
      <div className="screen-content space-y-6 sm:space-y-8">{children}</div>
    </section>
  );
}
