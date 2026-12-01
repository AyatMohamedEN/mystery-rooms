import {useCallback, useEffect, useState} from 'react';
import {CheckCircle2, EyeOff, KeyRound, PauseCircle, RefreshCw} from 'lucide-react';
import {useAuth} from '../../app/AuthContext';
import {IllustratedFrame} from '../../components/IllustratedFrame';
import {ScreenShell} from '../../components/ScreenShell';
import {getStudentSupabase, isSupabaseConfigured} from '../../lib/supabase';
import {loadSecretKeeperState, type SecretKeeperState} from './secretKeeperApi';

const SECRET_KEEPER_IMAGE = '/src/assets/images/secret_keeper_key_1796124955689.jpg';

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
      purpose="Only you can see this secret room! Answer the Detective's spoken questions truthfully with Yes or No."
      moduleName="secret-keeper"
    >
      {error ? (
        <div role="alert" className="rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-4 text-sm font-semibold text-[#9F1239]">
          <p>{error}</p>
          <button type="button" onClick={() => refresh().catch(() => undefined)} className="mt-3 min-h-10 rounded-xl border border-[#FDA4AF] bg-white px-3.5 py-2 text-xs font-semibold text-[#9F1239]">Try again</button>
        </div>
      ) : null}

      {loading ? (
        <div role="status" className="rounded-2xl border border-[#D6E2F5] bg-white p-6 text-sm font-medium text-[#475569]">Loading your assigned room…</div>
      ) : !studentCredential ? (
        <div className="rounded-2xl border border-[#D6E2F5] bg-white p-6">
          <h2 className="text-lg font-bold text-[#152238]">Join the classroom first</h2>
          <p className="mt-2 text-sm text-[#475569]">Enter the shared session code, select your name, and wait for teacher approval.</p>
        </div>
      ) : state.kind === 'active' ? (
        <div className="mx-auto max-w-3xl space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#D6E2F5] bg-white p-5">
            <div>
              <h2 className="text-xl font-bold text-[#152238]">Your Secret Room</h2>
              <p className="mt-1 text-sm text-[#475569]">Keep your screen private from other players.</p>
            </div>
            {state.roundStatus === 'paused' ? (
              <div className="inline-flex items-center gap-2 text-sm font-bold text-[#B45309]">
                <PauseCircle className="h-4 w-4" aria-hidden="true" />
                <span>Round Paused</span>
              </div>
            ) : (
              <div className="inline-flex items-center gap-2 text-sm font-bold text-[#059669]">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>Round Active</span>
              </div>
            )}
          </div>

          <figure className="overflow-hidden rounded-2xl border border-[#D6E2F5] bg-white shadow-xs">
            <div className="aspect-[4/3] bg-[#F8FAFF] p-4">
              <IllustratedFrame
                src={state.imageUrl}
                alt="Your assigned secret living room"
                fallbackTitle={state.roomLabel}
                fallbackIcon={<KeyRound className="h-6 w-6" aria-hidden="true" />}
                className="h-full w-full"
                imgClassName="h-full w-full object-contain"
              />
            </div>
            <figcaption className="border-t border-[#E4ECF9] px-6 py-4 text-center font-display text-xl font-bold text-[#152238]">
              {state.roomLabel}
            </figcaption>
          </figure>

          {state.roundStatus === 'paused' ? (
            <div className="flex items-center gap-3 rounded-xl border border-[#FCD34D] bg-[#FEF3C7] p-4 text-sm font-semibold text-[#78350F]">
              <PauseCircle className="h-5 w-5 shrink-0 text-[#D97706]" aria-hidden="true" />
              <span>The round is paused. Keep your room private and wait for the teacher to resume.</span>
            </div>
          ) : (
            <div className="flex items-center gap-3 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-4 text-sm font-medium text-[#1E3A8A]">
              <EyeOff className="h-5 w-5 shrink-0 text-[#2563EB]" aria-hidden="true" />
              <span>Answer the Detective aloud during your class call. Do not show your room picture to other students!</span>
            </div>
          )}
        </div>
      ) : state.kind === 'ended' ? (
        <div className="mx-auto grid max-w-3xl items-center gap-6 rounded-2xl border border-[#D6E2F5] bg-white p-6 sm:grid-cols-5 sm:p-8">
          <IllustratedFrame
            src={SECRET_KEEPER_IMAGE}
            alt="Golden key and cozy framed room"
            fallbackTitle="Round Finished"
            fallbackIcon={<KeyRound className="h-5 w-5" aria-hidden="true" />}
            className="aspect-[4/3] overflow-hidden rounded-xl border border-[#E4ECF9] sm:col-span-2"
          />
          <div className="sm:col-span-3">
            <h2 className="text-2xl font-bold text-[#152238]">This round has ended</h2>
            <p className="mt-2.5 text-sm leading-relaxed text-[#475569]">
              {state.roundStatus === 'completed'
                ? 'The Detective has finished the final room guesses.'
                : 'The teacher ended this round before it was completed.'}
            </p>
            <p className="mt-2 text-xs font-semibold text-[#2563EB]">Wait for your next role assignment.</p>
          </div>
        </div>
      ) : (
        <div className="mx-auto grid max-w-3xl items-center gap-6 rounded-2xl border border-[#D6E2F5] bg-white p-6 sm:grid-cols-5 sm:p-8">
          <IllustratedFrame
            src={SECRET_KEEPER_IMAGE}
            alt="Golden key and cozy framed room"
            fallbackTitle="Secret Keeper Ready"
            fallbackIcon={<KeyRound className="h-5 w-5" aria-hidden="true" />}
            className="aspect-[4/3] overflow-hidden rounded-xl border border-[#E4ECF9] sm:col-span-2"
          />
          <div className="sm:col-span-3">
            <h2 className="text-2xl font-bold text-[#152238]">Waiting for your Secret Keeper round</h2>
            <p className="mt-2.5 text-sm leading-relaxed text-[#475569]">
              Your secret room picture will appear here automatically as soon as your teacher starts the round.
            </p>
          </div>
        </div>
      )}

      <div className="mt-5 flex justify-center">
        <button
          type="button"
          onClick={() => refresh().catch(() => undefined)}
          disabled={loading}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#CBD5E1] bg-white px-5 py-2.5 text-sm font-semibold text-[#334155] transition-colors duration-150 hover:border-[#2563EB] hover:text-[#2563EB] disabled:opacity-50 whitespace-nowrap"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          {loading ? 'Refreshing…' : 'Refresh status'}
        </button>
      </div>
    </ScreenShell>
  );
}
