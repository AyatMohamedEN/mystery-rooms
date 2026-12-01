import {useCallback, useEffect, useState} from 'react';
import {BookOpen, RefreshCw} from 'lucide-react';
import {useAuth} from '../../app/AuthContext';
import {Link, useRouter} from '../../app/router';
import {ROUTES} from '../../app/routes';
import {IllustratedFrame} from '../../components/IllustratedFrame';
import {ScreenShell} from '../../components/ScreenShell';
import {getStudentSupabase, isSupabaseConfigured} from '../../lib/supabase';
import {
  GAME_ROLE_LABELS,
  ROUND_STATUS_LABELS,
  SESSION_STATUS_LABELS,
  type AssignmentStatus,
  type GameRole,
  type MyStudentSessionView,
  type RoundStatus,
} from '../../types';

interface MySeatRow {
  session_id: string;
  round_id: string;
  game_role: GameRole;
  assignment_status: AssignmentStatus;
  round_status: RoundStatus;
}

const WAITING_BOOKS_IMAGE = '/src/assets/images/waiting_room_books_1796124956480.jpg';

export function WaitingPage() {
  const {studentCredential, clearStudentCredential, renewStudentNow} = useAuth();
  const {navigate} = useRouter();
  const [sessionInfo, setSessionInfo] = useState<MyStudentSessionView | null>(null);
  const [seatInfo, setSeatInfo] = useState<MySeatRow | null>(null);
  const [loading, setLoading] = useState(false);
  const [renewing, setRenewing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadStudentState = useCallback(async () => {
    if (!studentCredential || !isSupabaseConfigured) {
      setSessionInfo(null);
      setSeatInfo(null);
      return;
    }

    setLoading(true);
    try {
      const supabase = getStudentSupabase();
      const [
        {data: mySession, error: sessErr},
        {data: mySeat, error: seatErr},
      ] = await Promise.all([
        supabase.from('my_student_session').select('*').maybeSingle(),
        supabase.from('my_seat').select('*').maybeSingle(),
      ]);

      // A failed read is not proof that the student's credential was revoked.
      // Keep the in-memory credential so transient API/permission errors do not
      // send an already-approved student back to the Join page.
      if (sessErr || seatErr) {
        setLoadError(
          sessErr?.message ?? seatErr?.message ?? 'Could not load the classroom session. Please try again.',
        );
        return;
      }

      if (!mySession) {
        clearStudentCredential(
          'Your student session was revoked, expired, or the classroom session closed. Rejoin with the shared code for teacher approval.',
        );
        return;
      }

      setLoadError(null);
      setSessionInfo(mySession as MyStudentSessionView);
      const nextSeat = (mySeat as MySeatRow | null) ?? null;
      setSeatInfo(nextSeat);
      if (nextSeat?.assignment_status === 'active' && nextSeat.round_status === 'active') {
        navigate(nextSeat.game_role === 'detective' ? ROUTES.detective : ROUTES.secretKeeper);
      }
    } finally {
      setLoading(false);
    }
  }, [studentCredential, clearStudentCredential, navigate]);

  useEffect(() => {
    loadStudentState().catch((err) => {
      setLoadError(err instanceof Error ? err.message : 'Could not load the classroom session. Please try again.');
    });
  }, [loadStudentState]);

  useEffect(() => {
    if (!studentCredential || !isSupabaseConfigured) {
      return;
    }

    const supabase = getStudentSupabase();
    supabase.realtime.setAuth(studentCredential.accessToken).catch(() => undefined);

    const gameChannel = supabase
      .channel(`student-game-events-${studentCredential.sessionId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'game_events',
          filter: `session_id=eq.${studentCredential.sessionId}`,
        },
        () => {
          loadStudentState().catch((err) => {
            setLoadError(err instanceof Error ? err.message : 'Could not refresh the classroom session.');
          });
        },
      )
      .subscribe();

    const channel = supabase
      .channel(`student-session-${studentCredential.studentSessionId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'student_sessions',
          filter: `id=eq.${studentCredential.studentSessionId}`,
        },
        (payload) => {
          const nextRow = payload.new as {revoked_at?: string | null} | null;
          if (nextRow?.revoked_at) {
            clearStudentCredential(
              'Your student access was revoked by the teacher or replaced by an approved rejoin.',
            );
          } else {
            loadStudentState().catch((err) => {
              setLoadError(err instanceof Error ? err.message : 'Could not refresh the classroom session.');
            });
          }
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel).catch(() => undefined);
      supabase.removeChannel(gameChannel).catch(() => undefined);
    };
  }, [studentCredential, clearStudentCredential, loadStudentState]);

  async function handleManualRenew() {
    if (renewing) return;
    setRenewing(true);
    try {
      await renewStudentNow();
      await loadStudentState();
    } finally {
      setRenewing(false);
    }
  }

  return (
    <ScreenShell
      audience="Classroom Waiting Area"
      title="Session Waiting Room"
      purpose="Relax here until your teacher starts the next round. Your screen will jump right into Detective or Secret Keeper when it is your turn."
      moduleName="session"
    >
      <div className="grid items-start gap-8 lg:grid-cols-12">
        <div className="rounded-2xl border border-[#D6E2F5] bg-white p-6 sm:p-8 lg:col-span-7">
          <h2 className="text-xl font-bold text-[#152238]">
            {studentCredential
              ? `Welcome, ${sessionInfo?.display_name ?? studentCredential.displayName}!`
              : 'Current Seat Status'}
          </h2>

          {loadError && (
            <div className="mt-4 rounded-xl border border-[#FCD34D] bg-[#FEF3C7] p-4 text-sm text-[#78350F]" role="alert">
              <p className="font-semibold">We could not refresh your session. Your approved student access has been kept.</p>
              <p className="mt-1 text-xs">{loadError}</p>
              <button
                type="button"
                onClick={() => loadStudentState().catch((err) => setLoadError(err instanceof Error ? err.message : 'Please try again.'))}
                className="mt-3 min-h-10 rounded-xl border border-[#F59E0B] bg-white px-3.5 py-2 text-xs font-semibold text-[#78350F] hover:bg-[#FFFBEB]"
              >
                Try Again
              </button>
            </div>
          )}

          {!studentCredential ? (
            <div className="mt-4 space-y-5">
              <p className="text-sm leading-relaxed text-[#475569]">
                You are not currently joined to an active classroom session. Enter the shared
                8-character code from your teacher and wait for approval first.
              </p>
              <Link
                to={ROUTES.studentJoin}
                className="inline-flex min-h-11 items-center rounded-xl bg-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] whitespace-nowrap"
              >
                Go to Student Join
              </Link>
            </div>
          ) : (
            <>
              <dl className="mt-5 divide-y divide-[#E4ECF9] border-t border-b border-[#E4ECF9] text-sm">
                <div className="flex items-center justify-between gap-4 py-3.5">
                  <dt className="text-[#64748B]">Student Name</dt>
                  <dd className="font-bold text-[#152238]">
                    {sessionInfo?.display_name ?? studentCredential.displayName}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 py-3.5">
                  <dt className="text-[#64748B]">Classroom Session</dt>
                  <dd className="font-semibold text-[#152238] text-right">
                    {sessionInfo
                      ? `${sessionInfo.session_title} (${SESSION_STATUS_LABELS[sessionInfo.session_status]})`
                      : loading
                        ? 'Loading...'
                        : 'Active'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 py-3.5">
                  <dt className="text-[#64748B]">Current Role</dt>
                  <dd className="font-semibold text-[#2563EB] text-right">
                    {seatInfo
                      ? `${GAME_ROLE_LABELS[seatInfo.game_role]} (${ROUND_STATUS_LABELS[seatInfo.round_status]})`
                      : 'Waiting for assigned round'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 py-3.5">
                  <dt className="text-[#64748B]">Room Access</dt>
                  <dd className="font-medium text-[#334155]">
                    Hidden until your turn begins
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 py-3.5">
                  <dt className="text-[#64748B]">Session Pass (Auto-Renewed)</dt>
                  <dd className="font-mono text-xs font-semibold tabular-nums text-[#334155]">
                    {new Date(studentCredential.sessionExpiresAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </dd>
                </div>
              </dl>

              <div className="mt-6 flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={renewing}
                  onClick={handleManualRenew}
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  {renewing ? 'Refreshing...' : 'Refresh Session'}
                </button>
                <button
                  type="button"
                  onClick={() => clearStudentCredential(null)}
                  className="min-h-11 rounded-xl border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#334155] transition-colors duration-150 hover:border-[#94A3B8] whitespace-nowrap"
                >
                  Disconnect
                </button>
              </div>
            </>
          )}
        </div>

        <aside className="rounded-2xl border border-[#D6E2F5] bg-white p-6 lg:col-span-5">
          <IllustratedFrame
            src={WAITING_BOOKS_IMAGE}
            alt="Storybooks and tabletop game board waiting by a sunny window"
            fallbackTitle="While You Wait"
            fallbackIcon={<BookOpen className="h-5 w-5" aria-hidden="true" />}
            className="aspect-[4/3] overflow-hidden rounded-xl border border-[#E4ECF9]"
          />

          <h2 className="mt-5 text-lg font-bold text-[#152238]">
            While You Wait
          </h2>
          <ul className="mt-3 space-y-2.5 text-sm leading-relaxed text-[#475569]">
            <li>Everyone stays fair—secret rooms stay hidden until your round starts.</li>
            <li>Each student plays Detective once and Secret Keeper once in a full cycle.</li>
            <li>Keep this tab open so you automatically jump in when the teacher starts your turn.</li>
          </ul>
        </aside>
      </div>
    </ScreenShell>
  );
}
