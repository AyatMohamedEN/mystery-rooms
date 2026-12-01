import {useState, type FormEvent} from 'react';
import {useAuth} from '../../app/AuthContext';
import {Link, useRouter} from '../../app/router';
import {ROUTES} from '../../app/routes';
import {ScreenShell} from '../../components/ScreenShell';
import {isSupabaseConfigured} from '../../lib/supabase';

export function TeacherSignInPage() {
  const {teacherProfile, teacherLoading, signInTeacher, signOutTeacher} = useAuth();
  const {navigate} = useRouter();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    setErrorMessage(null);
    setSubmitting(true);
    try {
      await signInTeacher(username, password);
      setPassword('');
      navigate(ROUTES.teacherDashboard);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ScreenShell
      audience="Teacher"
      title="Teacher Sign-In"
      purpose="Authenticates the classroom teacher using Username + Password without requiring an email login identifier."
      moduleName="teacher"
    >
      <div className="grid gap-8 md:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-900">
            Teacher Authentication
          </h2>

          {!isSupabaseConfigured ? (
            <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              Configure <span className="font-mono text-xs">VITE_SUPABASE_URL</span> and{' '}
              <span className="font-mono text-xs">VITE_SUPABASE_ANON_KEY</span> to enable live
              teacher sign-in.
            </div>
          ) : null}

          {teacherLoading ? (
            <p className="mt-4 text-sm text-slate-500">Checking teacher session...</p>
          ) : teacherProfile ? (
            <div className="mt-5 space-y-4">
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
                Signed in as{' '}
                <span className="font-semibold">{teacherProfile.display_name}</span>{' '}
                (<span className="font-mono text-xs">{teacherProfile.username}</span>).
              </div>
              <div className="flex flex-wrap gap-3">
                <Link
                  to={ROUTES.teacherDashboard}
                  className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                >
                  Open Teacher Dashboard
                </Link>
                <Link
                  to={ROUTES.createSession}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:border-slate-400 whitespace-nowrap"
                >
                  New Session
                </Link>
                <button
                  type="button"
                  onClick={() => signOutTeacher().catch(() => undefined)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:border-slate-400 whitespace-nowrap"
                >
                  Sign Out
                </button>
              </div>
            </div>
          ) : (
            <form
              onSubmit={handleSubmit}
              className="mt-6 space-y-4"
              aria-label="Teacher sign-in form"
            >
              <div>
                <label
                  htmlFor="teacher-username"
                  className="block text-sm font-medium text-slate-700"
                >
                  Username
                </label>
                <input
                  id="teacher-username"
                  name="username"
                  type="text"
                  autoComplete="username"
                  required
                  disabled={!isSupabaseConfigured || submitting}
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  placeholder="Enter your teacher username"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none disabled:bg-slate-50 disabled:text-slate-500"
                />
              </div>

              <div>
                <label
                  htmlFor="teacher-password"
                  className="block text-sm font-medium text-slate-700"
                >
                  Password
                </label>
                <input
                  id="teacher-password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  disabled={!isSupabaseConfigured || submitting}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Enter your password"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none disabled:bg-slate-50 disabled:text-slate-500"
                />
              </div>

              {errorMessage ? (
                <p role="alert" className="text-sm font-medium text-red-700">
                  {errorMessage}
                </p>
              ) : null}

              <button
                type="submit"
                disabled={!isSupabaseConfigured || submitting}
                className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
              >
                {submitting ? 'Signing In...' : 'Sign In'}
              </button>
            </form>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-900">
            Ownership &amp; Sign-In Scope
          </h2>
          <ul className="mt-4 space-y-3 text-sm leading-relaxed text-slate-600">
            <li>
              Teachers sign in with Username + Password and never enter an email
              address as their login identifier.
            </li>
            <li>One teacher owns and controls each classroom session.</li>
            <li>
              Students enter an 8-character shared session code, choose their
              name from the Waiting List, and enter only after teacher approval.
            </li>
          </ul>
        </div>
      </div>
    </ScreenShell>
  );
}
