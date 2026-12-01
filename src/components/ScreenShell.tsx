import type {ReactNode} from 'react';
import {Link} from '../app/router';
import {ROUTES} from '../app/routes';

interface ScreenShellProps {
  audience: string;
  title: string;
  purpose: string;
  moduleName: string;
  children: ReactNode;
}

export function ScreenShell({
  audience,
  title,
  purpose,
  moduleName,
  children,
}: ScreenShellProps) {
  return (
    <section className="mx-auto w-full max-w-5xl space-y-10">
      <div className="border-b border-slate-200 pb-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
            <span>{audience}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{moduleName} module</span>
            <span aria-hidden="true">·</span>
            <span>Phase 1 Shell</span>
          </div>
          <Link
            to={ROUTES.home}
            className="text-sm font-medium text-slate-600 underline-offset-4 hover:text-slate-900 hover:underline whitespace-nowrap shrink-0"
          >
            All Phase 1 Routes
          </Link>
        </div>

        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-slate-900">
          {title}
        </h1>
        <p className="mt-2 max-w-2xl text-base leading-relaxed text-slate-600">
          {purpose}
        </p>
      </div>

      <div className="space-y-8">{children}</div>
    </section>
  );
}
