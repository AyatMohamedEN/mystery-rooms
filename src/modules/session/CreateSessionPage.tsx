import {useState, type FormEvent} from 'react';
import {Sparkles} from 'lucide-react';
import {useAuth} from '../../app/AuthContext';
import {Link, useRouter} from '../../app/router';
import {ROUTES} from '../../app/routes';
import {IllustratedFrame} from '../../components/IllustratedFrame';
import {ScreenShell} from '../../components/ScreenShell';
import {isSupabaseConfigured} from '../../lib/supabase';
import {createTeacherSession} from '../teacher/teacherSessionApi';

const HERO_IMAGE = '/src/assets/images/mystery_clubhouse_hero_1796124955541.jpg';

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
      purpose="Start a new Mystery Rooms classroom sitting with a friendly title for today's class."
      moduleName="session"
    >
      <div className="grid items-start gap-8 lg:grid-cols-12">
        <div className="rounded-2xl border border-[#D6E2F5] bg-white p-6 sm:p-8 lg:col-span-7">
          <h2 className="text-xl font-bold text-[#152238]">
            Session Details
          </h2>

          {!isSupabaseConfigured ? (
            <div className="mt-4 rounded-xl border border-[#FCD34D] bg-[#FEF3C7] p-4 text-sm text-[#78350F]">
              Configure <span className="font-mono text-xs">VITE_SUPABASE_URL</span> and{' '}
              <span className="font-mono text-xs">VITE_SUPABASE_ANON_KEY</span> to create live
              classroom sessions.
            </div>
          ) : !teacherProfile ? (
            <div className="mt-4 space-y-5">
              <p className="text-sm leading-relaxed text-[#475569]">
                Sign in as a teacher before creating a classroom session.
              </p>
              <Link
                to={ROUTES.teacherSignIn}
                className="inline-flex min-h-11 items-center rounded-xl bg-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] whitespace-nowrap"
              >
                Go to Teacher Sign-In
              </Link>
            </div>
          ) : (
            <form
              onSubmit={handleSubmit}
              className="mt-6 space-y-5"
              aria-label="Create session form"
            >
              <div>
                <label
                  htmlFor="session-title"
                  className="block text-sm font-semibold text-[#152238]"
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
                  className="mt-1.5 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFF] px-4 py-3 text-sm text-[#152238] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:bg-white focus:outline-none disabled:bg-slate-100"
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
                disabled={submitting}
                className="min-h-12 w-full rounded-xl bg-[#2563EB] px-5 py-3 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
              >
                {submitting ? 'Creating Session...' : 'Create Session'}
              </button>
            </form>
          )}
        </div>

        <aside className="rounded-2xl border border-[#D6E2F5] bg-white p-6 lg:col-span-5">
          <IllustratedFrame
            src={HERO_IMAGE}
            alt="Classroom living room clubhouse"
            fallbackTitle="New Session"
            fallbackIcon={<Sparkles className="h-5 w-5" aria-hidden="true" />}
            className="aspect-[16/9] overflow-hidden rounded-xl border border-[#E4ECF9]"
          />
          <h2 className="mt-5 text-lg font-bold text-[#152238]">
            What Happens Next
          </h2>
          <ul className="mt-3 space-y-2.5 text-sm leading-relaxed text-[#475569]">
            <li>
              Your session starts in <span className="font-mono text-xs font-semibold text-[#2563EB]">roster</span> mode with one full rotation cycle.
            </li>
            <li>Add the present students by display name before building the schedule.</li>
            <li>Generate an 8-character, 12-hour class code on the Teacher Dashboard to let students join.</li>
          </ul>
        </aside>
      </div>
    </ScreenShell>
  );
}
