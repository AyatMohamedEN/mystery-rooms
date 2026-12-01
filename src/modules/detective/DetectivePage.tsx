import {useCallback, useEffect, useState} from 'react';
import {useAuth} from '../../app/AuthContext';
import {ScreenShell} from '../../components/ScreenShell';
import {isSupabaseConfigured} from '../../lib/supabase';
import {
  eliminateDetectiveRoom,
  loadDetectiveState,
  submitDetectiveFinalGuess,
  undoDetectiveElimination,
  type DetectiveState,
  type FinalGuessResult,
} from './detectiveApi';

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
      } else {
        await eliminateDetectiveRoom(state.roundId, roomId);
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
      purpose="View all ten room images, use X marks to eliminate rooms, and submit up to two final room guesses. Spoken questions and answers remain in the external meeting."
      moduleName="detective"
    >
      {error ? (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p>
      ) : null}

      {loading ? (
        <p role="status" className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">Loading your Detective board…</p>
      ) : !studentCredential ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          Join the classroom and wait for the teacher to approve your role assignment.
        </div>
      ) : !state ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          You do not have an active round assignment right now. Your Detective board will appear when your round starts.
        </div>
      ) : state.role !== 'detective' ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="font-semibold text-slate-900">Secret Keeper Round</h2>
          <p className="mt-2 text-sm text-slate-600">This is not the Detective board. Open your Secret Keeper screen to view only your assigned room.</p>
        </div>
      ) : (
        <div className="grid gap-8 lg:grid-cols-3">
          <div className="space-y-5 lg:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">10-Room Catalog Board</h2>
                <p className="mt-1 text-sm text-slate-600">Mark rooms with X as you eliminate them.</p>
              </div>
              <div className="text-sm font-medium text-slate-700">
                Remaining rooms: <span className="font-mono text-lg font-bold tabular-nums">{remainingRooms}</span> / 10
              </div>
            </div>

            {state.roundStatus === 'paused' ? (
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">The round is paused. Your room board is visible, but marking and guessing are temporarily disabled.</p>
            ) : null}
            {state.roundStatus === 'completed' ? (
              <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
                Round completed: {state.outcome === 'detective_won' ? 'You found the secret room.' : 'The two guesses have been used.'}
              </p>
            ) : null}

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5">
              {state.rooms.map((room) => (
                <article key={room.roomId} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                  <div className="relative aspect-[4/3] bg-slate-100">
                    <img src={room.imageUrl} alt={room.label} className="h-full w-full object-contain" />
                    {room.isEliminated ? (
                      <div aria-label="Eliminated" className="absolute inset-0 flex items-center justify-center bg-white/35">
                        <span className="text-8xl font-black leading-none text-red-600 drop-shadow">×</span>
                      </div>
                    ) : null}
                  </div>
                  <div className="space-y-2 p-3">
                    <h3 className="text-sm font-semibold text-slate-900">{room.label}</h3>
                    <button
                      type="button"
                      onClick={() => handleToggleElimination(room.roomId, room.isEliminated)}
                      disabled={!roundActive || busy}
                      className={room.isEliminated
                        ? 'w-full rounded-lg border border-slate-300 px-2 py-2 text-xs font-medium text-slate-700 disabled:opacity-50'
                        : 'w-full rounded-lg bg-slate-900 px-2 py-2 text-xs font-medium text-white disabled:opacity-50'}
                    >
                      {room.isEliminated ? 'Undo X' : 'Mark X'}
                    </button>
                  </div>
                </article>
              ))}
            </div>

            <section className="rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="text-base font-semibold text-slate-900">Two Final Room Guesses</h2>
              <p className="mt-1 text-sm text-slate-600">Choose the room you think is the secret room. The system checks only this final guess.</p>
              {state.guesses.length > 0 ? (
                <ol className="mt-4 space-y-2 text-sm text-slate-700">
                  {state.guesses.map((guess) => (
                    <li key={guess.attemptNumber}>
                      Guess {guess.attemptNumber}: {state.rooms.find((room) => room.roomId === guess.selectedRoomId)?.label ?? 'Selected room'} — {guess.isCorrect ? 'Correct' : 'Not correct'}
                    </li>
                  ))}
                </ol>
              ) : null}
              {lastGuessResult && !lastGuessResult.round_completed && !lastGuessResult.is_correct ? (
                <p role="status" className="mt-3 text-sm font-medium text-amber-800">That guess was not correct. One final attempt remains.</p>
              ) : null}
              {state.roundStatus === 'completed' ? (
                <p className="mt-3 text-sm font-semibold text-slate-800">No more guesses are available.</p>
              ) : (
                <div className="mt-4 flex flex-wrap items-end gap-2">
                  <label className="flex min-w-48 flex-col gap-1 text-xs font-medium text-slate-600">
                    Select a room
                    <select
                      value={selectedGuessRoomId}
                      onChange={(event) => setSelectedGuessRoomId(event.target.value)}
                      disabled={!roundActive || attemptsRemaining === 0 || busy}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 disabled:bg-slate-100"
                    >
                      <option value="">Choose a room…</option>
                      {state.rooms.map((room) => <option key={room.roomId} value={room.roomId}>{room.label}</option>)}
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={handleFinalGuess}
                    disabled={!roundActive || attemptsRemaining === 0 || !selectedGuessRoomId || busy}
                    className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {busy ? 'Submitting…' : `Submit Final Guess (${attemptsRemaining} left)`}
                  </button>
                </div>
              )}
            </section>
          </div>

          <aside className="self-start rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-lg font-semibold text-slate-900">Room Items Hint</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              One combined list of the object names saved across all ten rooms. It does not show which item belongs to which room.
            </p>
            {state.vocabularyItems.length > 0 ? (
              <ul className="mt-5 divide-y divide-slate-200 border-t border-b border-slate-200">
                {state.vocabularyItems.map((item) => (
                  <li key={item} className="py-2.5 text-sm font-medium text-slate-800">{item}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-5 text-sm text-slate-500">No room items have been saved yet.</p>
            )}
          </aside>
        </div>
      )}
    </ScreenShell>
  );
}
