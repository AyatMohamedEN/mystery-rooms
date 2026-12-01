import {useCallback, useEffect, useState} from 'react';
import {useAuth} from '../../app/AuthContext';
import {ScreenShell} from '../../components/ScreenShell';
import {getStudentSupabase, isSupabaseConfigured} from '../../lib/supabase';
import {loadSecretKeeperState, type SecretKeeperState} from './secretKeeperApi';

export function SecretKeeperPage() {
  const {studentCredential} = useAuth();
  const [state, setState] = useState<SecretKeeperState>({kind: 'waiting'});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!studentCredential || !isSupabaseConfigured) {
      setState({kind: 'waiting'});
      setLoading(false);
      return;
    }

    setError(null);
    try {
      const next = await loadSecretKeeperState();
      setState(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load your Secret Keeper room.');
    } finally {
      setLoading(false);
    }
  }, [studentCredential]);

  useEffect(() => {
    setLoading(true);
    refresh().catch(() => undefined);
  }, [refresh]);

  useEffect(() => {
    if (!studentCredential || !isSupabaseConfigured) return;

    const supabase = getStudentSupabase();
    supabase.realtime.setAuth(studentCredential.accessToken).catch(() => undefined);

    const channel = supabase
      .channel(`secret-keeper-${studentCredential.studentSessionId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'game_events',
          filter: `session_id=eq.${studentCredential.sessionId}`,
        },
        () => {
          refresh().catch(() => undefined);
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel).catch(() => undefined);
    };
  }, [studentCredential, refresh]);

  return (
    <ScreenShell
      audience="Current Secret Keeper"
      title="Secret Keeper View"
      purpose="View only the single room assigned to you. Answer the Detective’s spoken questions aloud in the external meeting."
      moduleName="secret-keeper"
    >
      {error ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <p>{error}</p>
          <button type="button" onClick={() => refresh().catch(() => undefined)} className="mt-3 rounded-lg border border-red-300 px-3 py-2 text-xs font-semibold">Try again</button>
        </div>
      ) : null}

      {loading ? (
        <div role="status" className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">Loading your assigned room…</div>
      ) : !studentCredential ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="font-semibold text-slate-900">Join the classroom first</h2>
          <p className="mt-2 text-sm text-slate-600">Enter the shared session code, select your name, and wait for teacher approval.</p>
        </div>
      ) : state.kind === 'active' ? (
        <div className="mx-auto max-w-3xl space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Your Secret Room</h2>
              <p className="mt-1 text-sm text-slate-600">Only your assigned room is shown here.</p>
            </div>
            <span className={state.roundStatus === 'paused'
              ? 'rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800'
              : 'rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800'}>
              {state.roundStatus === 'paused' ? 'Round Paused' : 'Round Active'}
            </span>
          </div>

          <figure className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex aspect-[4/3] items-center justify-center bg-slate-50 p-3">
              <img src={state.imageUrl} alt="Your assigned secret living room" className="h-full w-full object-contain" />
            </div>
            <figcaption className="border-t border-slate-200 px-5 py-4 text-center text-base font-semibold text-slate-900">{state.roomLabel}</figcaption>
          </figure>

          {state.roundStatus === 'paused' ? (
            <p className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">The round is paused. Keep your room private and wait for the teacher to resume.</p>
          ) : (
            <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm leading-relaxed text-slate-700">Answer the Detective aloud during the external meeting. Do not share your room image with the other students.</p>
          )}
        </div>
      ) : state.kind === 'ended' ? (
        <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-8 text-center">
          <h2 className="text-xl font-semibold text-slate-900">This round has ended</h2>
          <p className="mt-3 text-sm text-slate-600">
            {state.roundStatus === 'completed'
              ? 'The Detective has finished the final room guesses.'
              : 'The teacher ended this round before it was completed.'}
          </p>
          <p className="mt-2 text-xs text-slate-500">Wait for your next role assignment.</p>
        </div>
      ) : (
        <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-8 text-center">
          <h2 className="text-xl font-semibold text-slate-900">Waiting for your Secret Keeper round</h2>
          <p className="mt-3 text-sm text-slate-600">Your room will appear here automatically when the teacher starts the round.</p>
        </div>
      )}

      <div className="mt-5 flex justify-center">
        <button type="button" onClick={() => refresh().catch(() => undefined)} disabled={loading} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 disabled:opacity-50">
          {loading ? 'Refreshing…' : 'Refresh status'}
        </button>
      </div>
    </ScreenShell>
  );
}
