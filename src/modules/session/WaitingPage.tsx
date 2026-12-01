import {useCallback, useEffect, useState} from 'react';
import {useAuth} from '../../app/AuthContext';
import {Link, useRouter} from '../../app/router';
import {ROUTES} from '../../app/routes';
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
      audience="Joined Student (No Current Seat)"
      title="Session Waiting Room"
      purpose="Displays the session state for an approved student who is not currently assigned as Detective or Secret Keeper."
      moduleName="session"
    >
      <div className="grid gap-8 md:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-900">
            Current Seat Status
          </h2>
          {loadError && (
            <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" role="alert">
              <p>We could not refresh your session. Your approved student access has been kept.</p>
              <p className="mt-1 text-xs">{loadError}</p>
              <button
                type="button"
                onClick={() => loadStudentState().catch((err) => setLoadError(err instanceof Error ? err.message : 'Please try again.'))}
                className="mt-3 rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-medium hover:bg-amber-100"
              >
                Try Again
              </button>
            </div>
          )}

          {!studentCredential ? (
            <div className="mt-4 space-y-4">
              <p className="text-sm leading-relaxed text-slate-600">
                You are not currently joined to an active classroom session. Enter
                the shared 8-character code and wait for teacher approval first.
              </p>
              <Link
                to={ROUTES.studentJoin}
                className="inline-block rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 whitespace-nowrap"
              >
                Go to Student Join
              </Link>
            </div>
          ) : (
            <>
              <dl className="mt-5 divide-y divide-slate-200 border-t border-b border-slate-200 text-sm">
                <div className="flex items-center justify-between py-3">
                  <dt className="text-slate-500">Student Name</dt>
                  <dd className="font-medium text-slate-900">
                    {sessionInfo?.display_name ?? studentCredential.displayName}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-3">
                  <dt className="text-slate-500">Classroom Session</dt>
                  <dd className="font-medium text-slate-900">
                    {sessionInfo
                      ? `${sessionInfo.session_title} (${SESSION_STATUS_LABELS[sessionInfo.session_status]})`
                      : loading
                        ? 'Loading...'
                        : 'Active'}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-3">
                  <dt className="text-slate-500">Current Role</dt>
                  <dd className="font-medium text-slate-900">
                    {seatInfo
                      ? `${GAME_ROLE_LABELS[seatInfo.game_role]} (${ROUND_STATUS_LABELS[seatInfo.round_status]})`
                      : 'Waiting for assigned round'}
                  </dd>
                </div>
                <div className="flex items-center justify-between py-3">
                  <dt className="text-slate-500">Room Access</dt>
                  <dd className="font-medium text-slate-900">
                    None while unseated
                  </dd>
                </div>
                <div className="flex items-center justify-between py-3">
                  <dt className="text-slate-500">Session Lease (Auto-Renewed)</dt>
                  <dd className="font-mono text-xs text-slate-700">
                    {new Date(studentCredential.sessionExpiresAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </dd>
                </div>
              </dl>

              <div className="mt-5 flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={renewing}
                  onClick={handleManualRenew}
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:border-slate-400 disabled:opacity-50 whitespace-nowrap"
                >
                  {renewing ? 'Refreshing...' : 'Refresh Session'}
                </button>
                <button
                  type="button"
                  onClick={() => clearStudentCredential(null)}
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:border-slate-400 whitespace-nowrap"
                >
                  Disconnect
                </button>
              </div>
            </>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-900">
            Boundary Guarantees
          </h2>
          <ul className="mt-4 space-y-3 text-sm leading-relaxed text-slate-600">
            <li>No living-room images are exposed while waiting.</li>
            <li>No secret room information or round controls are shown.</li>
            <li>
              Each student plays Detective once and Secret Keeper once per
              complete rotation cycle.
            </li>
            <li>
              Teacher revocation immediately blocks access; disconnecting
              requires a new join request with the shared code and teacher
              approval.
            </li>
          </ul>
        </div>
      </div>
    </ScreenShell>
  );
}
