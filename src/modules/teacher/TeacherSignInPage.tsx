import {useState, type FormEvent} from 'react';
import {CheckCircle2, ShieldCheck} from 'lucide-react';
import {useAuth} from '../../app/AuthContext';
import {Link, useRouter} from '../../app/router';
import {ROUTES} from '../../app/routes';
import {IllustratedFrame} from '../../components/IllustratedFrame';
import {ScreenShell} from '../../components/ScreenShell';
import {isSupabaseConfigured} from '../../lib/supabase';

const HERO_IMAGE = '/src/assets/images/mystery_clubhouse_hero_1796124955541.jpg';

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
      purpose="Sign in with your teacher username and password to host classroom rounds, share class codes, and guide your students."
      moduleName="teacher"
    >
      <div className="grid items-start gap-8 lg:grid-cols-12">
        <div className="rounded-2xl border border-[#D6E2F5] bg-white p-6 sm:p-8 lg:col-span-7">
          <h2 className="text-xl font-bold text-[#152238]">
            Teacher Authentication
          </h2>

          {!isSupabaseConfigured ? (
            <div className="mt-4 rounded-xl border border-[#FCD34D] bg-[#FEF3C7] p-4 text-sm text-[#78350F]">
              Configure <span className="font-mono text-xs">VITE_SUPABASE_URL</span> and{' '}
              <span className="font-mono text-xs">VITE_SUPABASE_ANON_KEY</span> to enable live
              teacher sign-in.
            </div>
          ) : null}

          {teacherLoading ? (
            <p className="mt-4 text-sm text-[#475569]">Checking teacher session...</p>
          ) : teacherProfile ? (
            <div className="mt-5 space-y-5">
              <div className="flex items-start gap-3 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-4 text-sm text-[#065F46]">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#059669]" aria-hidden="true" />
                <div>
                  Signed in as{' '}
                  <span className="font-bold">{teacherProfile.display_name}</span>{' '}
                  (<span className="font-mono text-xs">{teacherProfile.username}</span>).
                </div>
              </div>
              <div className="flex flex-wrap gap-3">
                <Link
                  to={ROUTES.teacherDashboard}
                  className="inline-flex min-h-11 items-center rounded-xl bg-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] whitespace-nowrap"
                >
                  Open Teacher Dashboard
                </Link>
                <Link
                  to={ROUTES.createSession}
                  className="inline-flex min-h-11 items-center rounded-xl border border-[#CBD5E1] bg-white px-5 py-2.5 text-sm font-semibold text-[#334155] transition-colors duration-150 hover:border-[#2563EB] hover:text-[#2563EB] whitespace-nowrap"
                >
                  New Session
                </Link>
                <button
                  type="button"
                  onClick={() => signOutTeacher().catch(() => undefined)}
                  className="min-h-11 rounded-xl border border-[#CBD5E1] bg-white px-5 py-2.5 text-sm font-semibold text-[#334155] transition-colors duration-150 hover:border-[#94A3B8] whitespace-nowrap"
                >
                  Sign Out
                </button>
              </div>
            </div>
          ) : (
            <form
              onSubmit={handleSubmit}
              className="mt-6 space-y-5"
              aria-label="Teacher sign-in form"
            >
              <div>
                <label
                  htmlFor="teacher-username"
                  className="block text-sm font-semibold text-[#152238]"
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
                  className="mt-1.5 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFF] px-4 py-3 text-sm text-[#152238] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:bg-white focus:outline-none disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>

              <div>
                <label
                  htmlFor="teacher-password"
                  className="block text-sm font-semibold text-[#152238]"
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
                  className="mt-1.5 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFF] px-4 py-3 text-sm text-[#152238] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:bg-white focus:outline-none disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>

              {errorMessage ? (
                <p
                  role="alert"
                  className="rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-3.5 text-sm font-semibold text-[#9F1239]"
                >
                  {errorMessage}
                </p>
              ) : null}

              <button
                type="submit"
                disabled={!isSupabaseConfigured || submitting}
                className="min-h-12 w-full rounded-xl bg-[#2563EB] px-5 py-3 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
              >
                {submitting ? 'Signing In...' : 'Sign In'}
              </button>
            </form>
          )}
        </div>

        <aside className="rounded-2xl border border-[#D6E2F5] bg-white p-6 lg:col-span-5">
          <IllustratedFrame
            src={HERO_IMAGE}
            alt="Classroom living room clubhouse"
            fallbackTitle="Teacher Console"
            fallbackIcon={<ShieldCheck className="h-5 w-5" aria-hidden="true" />}
            className="aspect-[16/9] overflow-hidden rounded-xl border border-[#E4ECF9]"
          />
          <h2 className="mt-5 text-lg font-bold text-[#152238]">
            Classroom Host Overview
          </h2>
          <ul className="mt-3 space-y-2.5 text-sm leading-relaxed text-[#475569]">
            <li>Sign in with your Teacher Username and Password—no email login needed.</li>
            <li>One teacher owns and guides each classroom session.</li>
            <li>Students use an 8-character class code and enter after your approval.</li>
          </ul>
        </aside>
      </div>
    </ScreenShell>
  );
}
