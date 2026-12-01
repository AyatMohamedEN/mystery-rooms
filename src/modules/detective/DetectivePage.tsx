import {useCallback, useEffect, useState} from 'react';
import {CheckCircle2, PauseCircle, Search, Sparkles, X} from 'lucide-react';
import {useAuth} from '../../app/AuthContext';
import {IllustratedFrame} from '../../components/IllustratedFrame';
import {ScreenShell} from '../../components/ScreenShell';
import {playGameSound} from '../../lib/soundFx';
import {isSupabaseConfigured} from '../../lib/supabase';
import {
  eliminateDetectiveRoom,
  loadDetectiveState,
  submitDetectiveFinalGuess,
  undoDetectiveElimination,
  type DetectiveState,
  type FinalGuessResult,
} from './detectiveApi';

const DETECTIVE_IMAGE = '/src/assets/images/detective_kid_tools_1796124956273.jpg';

export function DetectivePage() {
  const {studentCredential} = useAuth();
  const [state, setState] = useState<DetectiveState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedGuessRoomId, setSelectedGuessRoomId] = useState('');
  const [lastGuessResult, setLastGuessResult] = useState<FinalGuessResult | null>(null);

  const refresh = useCallback(async () => {
    if (!studentCredential || !isSupabaseConfigured) {
      setState(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const next = await loadDetectiveState();
      setState(next);
      setLastGuessResult(null);
      setSelectedGuessRoomId('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load the Detective board.');
      setState(null);
    } finally {
      setLoading(false);
    }
  }, [studentCredential]);

  useEffect(() => {
    refresh().catch(() => undefined);
  }, [refresh]);

  async function handleToggleElimination(roomId: string, isEliminated: boolean) {
    if (!state || busy || state.roundStatus !== 'active') return;
    setBusy(true);
    setError(null);
    try {
      if (isEliminated) {
        await undoDetectiveElimination(state.roundId, roomId);
        playGameSound('undo');
      } else {
        await eliminateDetectiveRoom(state.roundId, roomId);
        playGameSound('eliminate');
      }
      const next = await loadDetectiveState();
      if (next) setState(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update the elimination mark.');
    } finally {
      setBusy(false);
    }
  }

  async function handleFinalGuess() {
    if (!state || !selectedGuessRoomId || busy || state.roundStatus !== 'active') return;
    setBusy(true);
    setError(null);
    try {
      const result = await submitDetectiveFinalGuess(state.roundId, selectedGuessRoomId);
      setLastGuessResult(result);
      playGameSound(result.is_correct ? 'win' : 'miss');
      setState((current) => current ? {
        ...current,
        guesses: [
          ...current.guesses,
          {
            attemptNumber: result.attempt_number,
            selectedRoomId: selectedGuessRoomId,
            isCorrect: result.is_correct,
          },
        ],
        roundStatus: result.round_completed ? 'completed' : current.roundStatus,
        outcome: result.outcome,
      } : current);
      setSelectedGuessRoomId('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit the final room guess.');
    } finally {
      setBusy(false);
    }
  }

  const remainingRooms = state?.rooms.filter((room) => !room.isEliminated).length ?? 0;
  const attemptsRemaining = state
    ? (state.guesses.some((guess) => guess.isCorrect) ? 0 : Math.max(0, 2 - state.guesses.length))
    : 0;
  const roundActive = state?.roundStatus === 'active';

  return (
    <ScreenShell
      audience="Current Detective"
      title="Detective Board"
      purpose="Look at all ten rooms, tap Mark X on rooms that do not match the clues you hear aloud, and make up to two final guesses."
      moduleName="detective"
    >
      {error ? (
        <p role="alert" className="rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-4 text-sm font-semibold text-[#9F1239]">{error}</p>
      ) : null}

      {loading ? (
        <p role="status" className="rounded-2xl border border-[#D6E2F5] bg-white p-6 text-sm font-medium text-[#475569]">Loading your Detective board…</p>
      ) : !studentCredential ? (
        <div className="rounded-2xl border border-[#D6E2F5] bg-white p-6 text-sm text-[#475569]">
          Join the classroom and wait for the teacher to approve your role assignment.
        </div>
      ) : !state ? (
        <div className="grid items-center gap-6 rounded-2xl border border-[#D6E2F5] bg-white p-6 md:grid-cols-5">
          <IllustratedFrame
            src={DETECTIVE_IMAGE}
            alt="Detective tools and miniature room cards"
            fallbackTitle="Detective Desk"
            fallbackIcon={<Search className="h-5 w-5" aria-hidden="true" />}
            className="aspect-[4/3] overflow-hidden rounded-xl border border-[#E4ECF9] md:col-span-2"
          />
          <div className="md:col-span-3">
            <h2 className="text-xl font-bold text-[#152238]">No Active Detective Round Yet</h2>
            <p className="mt-2 text-sm leading-relaxed text-[#475569]">
              You do not have an active round assignment right now. Your Detective board will appear here when your turn begins.
            </p>
          </div>
        </div>
      ) : state.role !== 'detective' ? (
        <div className="rounded-2xl border border-[#D6E2F5] bg-white p-6">
          <h2 className="text-lg font-bold text-[#152238]">Secret Keeper Round</h2>
          <p className="mt-2 text-sm text-[#475569]">This is not the Detective board. Open your Secret Keeper screen to view only your assigned room.</p>
        </div>
      ) : (
        <div className="grid items-start gap-8 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#D6E2F5] bg-white p-5">
              <div>
                <h2 className="text-lg font-bold text-[#152238]">10-Room Clue Board</h2>
                <p className="mt-1 text-sm text-[#475569]">Tap Mark X on rooms you want to rule out.</p>
              </div>
              <div className="flex items-center gap-6 text-sm">
                <div>
                  <span className="text-[#64748B]">Rooms left: </span>
                  <span className="font-mono text-xl font-bold tabular-nums text-[#2563EB]">{remainingRooms}</span>
                  <span className="font-mono text-sm text-[#64748B] tabular-nums"> / 10</span>
                </div>
                <div>
                  <span className="text-[#64748B]">Guesses left: </span>
                  <span className="font-mono text-xl font-bold tabular-nums text-[#B45309]">{attemptsRemaining}</span>
                  <span className="font-mono text-sm text-[#64748B] tabular-nums"> / 2</span>
                </div>
              </div>
            </div>

            {state.roundStatus === 'paused' ? (
              <div className="flex items-center gap-2.5 rounded-xl border border-[#FCD34D] bg-[#FEF3C7] p-4 text-sm font-semibold text-[#78350F]">
                <PauseCircle className="h-5 w-5 shrink-0 text-[#D97706]" aria-hidden="true" />
                <span>The round is paused. Your room board stays visible while marking and guessing are paused.</span>
              </div>
            ) : null}

            {state.roundStatus === 'completed' ? (
              <div className="flex items-center gap-2.5 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-4 text-sm font-semibold text-[#065F46]">
                <CheckCircle2 className="h-5 w-5 shrink-0 text-[#059669]" aria-hidden="true" />
                <span>
                  Round completed: {state.outcome === 'detective_won' ? 'Great detective work! You found the secret room.' : 'Both final guesses have been used.'}
                </span>
              </div>
            ) : null}

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5">
              {state.rooms.map((room) => (
                <article
                  key={room.roomId}
                  className={`overflow-hidden rounded-2xl border bg-white transition-transform duration-150 ${
                    room.isEliminated
                      ? 'border-[#FECDD3] bg-[#FFF8F9]'
                      : 'border-[#D6E2F5] hover:-translate-y-0.5'
                  }`}
                >
                  <div className="relative aspect-[4/3] bg-[#F8FAFF]">
                    <IllustratedFrame
                      src={room.imageUrl}
                      alt={room.label}
                      fallbackTitle={room.label}
                      className="h-full w-full"
                      imgClassName={`h-full w-full object-contain transition-opacity duration-150 ${room.isEliminated ? 'opacity-45' : 'opacity-100'}`}
                    />
                    {room.isEliminated ? (
                      <div aria-label="Eliminated" className="absolute inset-0 flex items-center justify-center bg-white/40">
                        <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#FFF1F2]/90 text-[#E11D48] shadow-xs">
                          <X className="h-12 w-12 stroke-[3]" aria-hidden="true" />
                        </span>
                      </div>
                    ) : null}
                  </div>
                  <div className="space-y-2.5 p-3">
                    <h3 className={`text-sm font-bold ${room.isEliminated ? 'text-[#9F1239] line-through' : 'text-[#152238]'}`}>
                      {room.label}
                    </h3>
                    <button
                      type="button"
                      onClick={() => handleToggleElimination(room.roomId, room.isEliminated)}
                      disabled={!roundActive || busy}
                      className={room.isEliminated
                        ? 'min-h-11 w-full rounded-xl border border-[#FDA4AF] bg-white px-3 py-2 text-xs font-semibold text-[#BE123C] transition-colors duration-150 hover:bg-[#FFF1F2] disabled:opacity-50 whitespace-nowrap'
                        : 'min-h-11 w-full rounded-xl bg-[#2563EB] px-3 py-2 text-xs font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap'}
                    >
                      {room.isEliminated ? 'Undo X' : 'Mark X'}
                    </button>
                  </div>
                </article>
              ))}
            </div>

            <section className="rounded-2xl border border-[#D6E2F5] bg-white p-6">
              <h2 className="text-lg font-bold text-[#152238]">Two Final Room Guesses</h2>
              <p className="mt-1 text-sm text-[#475569]">
                Pick the room you think is the Secret Keeper&apos;s room. Only your final guesses are checked here.
              </p>

              {state.guesses.length > 0 ? (
                <ol className="mt-4 divide-y divide-[#E4ECF9] border-t border-b border-[#E4ECF9] text-sm">
                  {state.guesses.map((guess) => (
                    <li key={guess.attemptNumber} className="flex items-center justify-between py-2.5">
                      <span className="font-semibold text-[#152238]">
                        Guess {guess.attemptNumber}: {state.rooms.find((room) => room.roomId === guess.selectedRoomId)?.label ?? 'Selected room'}
                      </span>
                      <span className={guess.isCorrect ? 'font-bold text-[#059669]' : 'font-semibold text-[#BE123C]'}>
                        {guess.isCorrect ? 'Correct!' : 'Not correct'}
                      </span>
                    </li>
                  ))}
                </ol>
              ) : null}

              {lastGuessResult && !lastGuessResult.round_completed && !lastGuessResult.is_correct ? (
                <p role="status" className="mt-3 text-sm font-semibold text-[#B45309]">
                  That guess was not correct. You still have one final guess!
                </p>
              ) : null}

              {state.roundStatus === 'completed' ? (
                <p className="mt-4 text-sm font-bold text-[#152238]">No more guesses are available for this round.</p>
              ) : (
                <div className="mt-5 flex flex-wrap items-end gap-3">
                  <label className="flex min-w-52 flex-1 flex-col gap-1.5 text-xs font-semibold text-[#334155]">
                    Select a room
                    <select
                      value={selectedGuessRoomId}
                      onChange={(event) => setSelectedGuessRoomId(event.target.value)}
                      disabled={!roundActive || attemptsRemaining === 0 || busy}
                      className="min-h-11 rounded-xl border border-[#CBD5E1] bg-[#F8FAFF] px-3.5 py-2.5 text-sm font-medium text-[#152238] focus:border-[#2563EB] focus:bg-white focus:outline-none disabled:bg-slate-100"
                    >
                      <option value="">Choose a room…</option>
                      {state.rooms.map((room) => <option key={room.roomId} value={room.roomId}>{room.label}</option>)}
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={handleFinalGuess}
                    disabled={!roundActive || attemptsRemaining === 0 || !selectedGuessRoomId || busy}
                    className="min-h-11 rounded-xl bg-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {busy ? 'Submitting…' : `Submit Final Guess (${attemptsRemaining} left)`}
                  </button>
                </div>
              )}
            </section>
          </div>

          <aside className="self-start rounded-2xl border border-[#D6E2F5] bg-white p-6">
            <IllustratedFrame
              src={DETECTIVE_IMAGE}
              alt="Detective notebook and clue cards"
              fallbackTitle="Word Clue List"
              fallbackIcon={<Sparkles className="h-5 w-5" aria-hidden="true" />}
              className="aspect-[4/3] overflow-hidden rounded-xl border border-[#E4ECF9]"
            />
            <h2 className="mt-5 text-lg font-bold text-[#152238]">Room Items Hint</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-[#475569]">
              Objects you can ask about across the rooms. Ask yes-or-no questions like &ldquo;Does your room have a lamp?&rdquo;
            </p>
            {state.vocabularyItems.length > 0 ? (
              <ul className="mt-4 divide-y divide-[#E4ECF9] border-t border-b border-[#E4ECF9]">
                {state.vocabularyItems.map((item) => (
                  <li key={item} className="py-2.5 text-sm font-semibold text-[#152238]">{item}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-4 text-sm text-[#64748B]">No room items have been saved yet.</p>
            )}
          </aside>
        </div>
      )}
    </ScreenShell>
  );
}
