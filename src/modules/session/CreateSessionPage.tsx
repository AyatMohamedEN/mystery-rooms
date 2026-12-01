import {useState, type FormEvent} from 'react';
import {useAuth} from '../../app/AuthContext';
import {Link, useRouter} from '../../app/router';
import {ROUTES} from '../../app/routes';
import {ScreenShell} from '../../components/ScreenShell';
import {isSupabaseConfigured} from '../../lib/supabase';
import {createTeacherSession} from '../teacher/teacherSessionApi';

export function CreateSessionPage() {
  const {teacherProfile, setActiveTeacherSessionId} = useAuth();
  const {navigate} = useRouter();

  const [title, setTitle] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || !teacherProfile) return;

    const trimmed = title.trim();
    if (!trimmed) {
      setErrorMessage('Enter a session title.');
      return;
    }

    setErrorMessage(null);
    setSubmitting(true);
    try {
      const sessionId = await createTeacherSession(trimmed);
      setActiveTeacherSessionId(sessionId);
      navigate(ROUTES.teacherDashboard);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to create session.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ScreenShell
      audience="Teacher"
      title="Create Classroom Session"
      purpose="Starts a new Mystery Rooms classroom session with a teacher-entered session title."
      moduleName="session"
    >
      <div className="grid gap-8 md:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-900">
            Session Details
          </h2>

          {!isSupabaseConfigured ? (
            <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              Configure <span className="font-mono text-xs">VITE_SUPABASE_URL</span> and{' '}
              <span className="font-mono text-xs">VITE_SUPABASE_ANON_KEY</span> to create live
              classroom sessions.
            </div>
          ) : !teacherProfile ? (
            <div className="mt-4 space-y-4">
              <p className="text-sm leading-relaxed text-slate-600">
                Sign in as a teacher before creating a classroom session.
              </p>
              <Link
                to={ROUTES.teacherSignIn}
                className="inline-block rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 whitespace-nowrap"
              >
                Go to Teacher Sign-In
              </Link>
            </div>
          ) : (
            <form
              onSubmit={handleSubmit}
              className="mt-6 space-y-4"
              aria-label="Create session form"
            >
              <div>
                <label
                  htmlFor="session-title"
                  className="block text-sm font-medium text-slate-700"
                >
                  Session Title
                </label>
                <input
                  id="session-title"
                  type="text"
                  required
                  disabled={submitting}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="e.g., Grade 5 English — Living Room Deduction"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none disabled:bg-slate-50"
                />
              </div>

              {errorMessage ? (
                <p role="alert" className="text-sm font-medium text-red-700">
                  {errorMessage}
                </p>
              ) : null}

              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
              >
                {submitting ? 'Creating Session...' : 'Create Session'}
              </button>
            </form>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-900">
            Initial Session State
          </h2>
          <ul className="mt-4 space-y-3 text-sm leading-relaxed text-slate-600">
            <li>
              Begins in <span className="font-mono text-xs text-slate-800">roster</span>{' '}
              status with one rotation cycle.
            </li>
            <li>
              Present students are added for this session by display name before
              the schedule is locked.
            </li>
            <li>
              Once created, generate the session&apos;s 8-character, 12-hour
              shared access code on the Teacher Dashboard.
            </li>
          </ul>
        </div>
      </div>
    </ScreenShell>
  );
}
