import type {ReactNode} from 'react';
import {ArrowLeft, LogOut} from 'lucide-react';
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

export function ScreenShell({
  audience,
  title,
  purpose,
  children,
}: ScreenShellProps) {
  const {teacherProfile, signOutTeacher} = useAuth();
  const {navigate} = useRouter();
  const isTeacherAudience = audience === 'Teacher';

  return (
    <section className="mx-auto w-full max-w-6xl space-y-8">
      <div className="border-b border-[#D6E2F5] pb-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#2563EB]">
            <span>{audience}</span>
          </div>

          <div className="flex items-center gap-4">
            {isTeacherAudience && teacherProfile ? (
              <div className="flex items-center gap-3 text-xs text-[#475569]">
                <span className="font-semibold text-[#152238]">{teacherProfile.username}</span>
                <button
                  type="button"
                  onClick={() => {
                    signOutTeacher()
                      .then(() => navigate(ROUTES.teacherSignIn))
                      .catch(() => undefined);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#334155] transition-colors duration-150 hover:border-[#94A3B8] hover:text-[#152238] whitespace-nowrap shrink-0"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  Sign Out
                </button>
              </div>
            ) : null}

            <Link
              to={ROUTES.home}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#475569] underline-offset-4 transition-colors duration-150 hover:text-[#2563EB] hover:underline whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to Home
            </Link>
          </div>
        </div>

        <h1 className="mt-2.5 text-3xl font-bold tracking-tight text-[#152238] sm:text-4xl">
          {title}
        </h1>
        <p className="mt-2 max-w-2xl text-base leading-relaxed text-[#475569]">
          {purpose}
        </p>
      </div>

      <div className="space-y-8">{children}</div>
    </section>
  );
}
