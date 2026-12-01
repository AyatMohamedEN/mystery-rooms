import {Link} from './router';
import {PHASE_1_ROUTES, ROUTES} from './routes';
import {
  ROLE_STATUS_LABELS,
  ROUND_STATUS_LABELS,
  RULES_VERSION,
  SESSION_STATUS_LABELS,
  type ClientModuleName,
} from '../types';
import {ROLE_STATUS_ORDER} from '../modules/schedule';

const CLIENT_MODULES: readonly {name: ClientModuleName; responsibility: string}[] = [
  {name: 'session', responsibility: 'Create and close a classroom session'},
  {name: 'roster', responsibility: 'Waiting List students, shared session access code, pending join requests, and teacher approvals'},
  {name: 'schedule', responsibility: 'Show pairs and the three statuses for each role'},
  {name: 'teacher', responsibility: 'Dashboard, pause, counter, secret image, results'},
  {name: 'detective', responsibility: 'Ten images, Vocabulary Guide, elimination, two guesses'},
  {name: 'secret-keeper', responsibility: 'The one assigned image and safe round-end status'},
  {name: 'rooms', responsibility: 'Image display from data that role is allowed to receive'},
  {name: 'scoring', responsibility: 'Final question count and leaderboard display (teacher)'},
  {name: 'realtime', responsibility: 'Apply live changes the current credential may already read'},
];

export function RouteDirectoryPage() {
  return (
    <div className="mx-auto w-full max-w-5xl space-y-12">
      <section className="border-b border-slate-200 pb-8">
        <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
          <span>Phase 3</span>
          <span aria-hidden="true">·</span>
          <span>Authentication, Shared Code &amp; Join Approval</span>
          <span aria-hidden="true">·</span>
          <span>Rules Version {RULES_VERSION}</span>
        </div>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl">
          Mystery Rooms
        </h1>
        <p className="mt-3 max-w-2xl text-base leading-relaxed text-slate-600">
          Classroom deduction game with Username + Password teacher sign-in,
          one 8-character shared session access code, Waiting List selection,
          teacher-approved student access, and strict role isolation.
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-4">
          <Link
            to={ROUTES.teacherDashboard}
            className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            Open Teacher Dashboard
          </Link>
          <Link
            to={ROUTES.detective}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:border-slate-400 hover:text-slate-900 whitespace-nowrap shrink-0"
          >
            Open Detective View
          </Link>
        </div>
      </section>

      <section className="space-y-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            Confirmed Screen Routes
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Every route renders without a backend and states the confirmed
            purpose of its screen.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {PHASE_1_ROUTES.map((route) => (
            <Link
              key={route.path}
              to={route.path}
              className="group flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 transition-colors hover:border-slate-400"
            >
              <div>
                <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                  <span>{route.audience}</span>
                  <span className="font-mono">{route.path}</span>
                </div>
                <h3 className="mt-2 text-base font-semibold text-slate-900 group-hover:text-blue-700">
                  {route.label}
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                  {route.summary}
                </p>
              </div>
              <div className="mt-4 text-xs font-medium text-slate-700 group-hover:text-blue-700">
                Open route
              </div>
            </Link>
          ))}
        </div>
      </section>

      <section className="grid gap-8 border-t border-slate-200 pt-10 lg:grid-cols-2">
        <div className="space-y-4">
          <h2 className="text-xl font-semibold text-slate-900">
            Client Module Boundaries
          </h2>
          <p className="text-sm text-slate-600">
            Aligned with Section 14 of the Project Specification.
          </p>
          <dl className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
            {CLIENT_MODULES.map((mod) => (
              <div
                key={mod.name}
                className="flex flex-col gap-1 px-5 py-3.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4"
              >
                <dt className="font-mono text-xs font-medium text-slate-900 shrink-0">
                  {mod.name}
                </dt>
                <dd className="text-sm text-slate-600 sm:text-right">
                  {mod.responsibility}
                </dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="space-y-4">
          <h2 className="text-xl font-semibold text-slate-900">
            Shared Status Contracts
          </h2>
          <p className="text-sm text-slate-600">
            Authoritative status unions defined in{' '}
            <span className="font-mono text-xs text-slate-800">
              src/types/game.ts
            </span>
            .
          </p>

          <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
            <div className="p-5">
              <h3 className="text-sm font-semibold text-slate-900">
                Role Statuses (3)
              </h3>
              <p className="mt-1.5 text-sm text-slate-600">
                {ROLE_STATUS_ORDER.map((s) => ROLE_STATUS_LABELS[s]).join(' · ')}
              </p>
            </div>
            <div className="p-5">
              <h3 className="text-sm font-semibold text-slate-900">
                Session Statuses (8)
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                {Object.values(SESSION_STATUS_LABELS).join(' · ')}
              </p>
            </div>
            <div className="p-5">
              <h3 className="text-sm font-semibold text-slate-900">
                Round Statuses (4)
              </h3>
              <p className="mt-1.5 text-sm text-slate-600">
                {Object.values(ROUND_STATUS_LABELS).join(' · ')}
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
