import {useEffect, useState} from 'react';
import {useAuth} from '../../app/AuthContext';
import {ScreenShell} from '../../components/ScreenShell';
import {getStudentSupabase, isSupabaseConfigured} from '../../lib/supabase';
import {PLACEHOLDER_ROOM_SLOTS, ROOM_CATALOG_SIZE} from '../rooms';
import {buildVocabularyGuide} from './vocabularyGuide';

interface DetectiveSeatRow {
  game_role: string;
  assignment_status: string;
  round_status: string;
}

interface RoomContentsRow {
  contents: string[] | null;
}

export function DetectivePage() {
  const {studentCredential, clearStudentCredential} = useAuth();
  const [vocabularyItems, setVocabularyItems] = useState<string[]>([]);
  const [vocabularyLoading, setVocabularyLoading] = useState(false);
  const [vocabularyError, setVocabularyError] = useState<string | null>(null);

  useEffect(() => {
    if (!studentCredential || !isSupabaseConfigured) {
      setVocabularyItems([]);
      setVocabularyLoading(false);
      return;
    }

    let cancelled = false;

    async function loadDetectiveVocabulary() {
      setVocabularyLoading(true);
      setVocabularyError(null);

      try {
        const supabase = getStudentSupabase();
        const {data: seat, error: seatError} = await supabase
          .from('my_seat')
          .select('game_role, assignment_status, round_status')
          .maybeSingle();

        if (seatError) throw seatError;

        const currentSeat = seat as DetectiveSeatRow | null;
        if (
          !currentSeat ||
          currentSeat.game_role !== 'detective' ||
          currentSeat.assignment_status !== 'active' ||
          !['active', 'paused'].includes(currentSeat.round_status)
        ) {
          if (!cancelled) setVocabularyItems([]);
          return;
        }

        // RLS permits this catalog read only for the owning teacher or an
        // assigned Detective in an active/paused round. Secret Keepers receive no rows.
        const {data, error} = await supabase
          .from('room_catalog')
          .select('contents')
          .order('sort_order', {ascending: true});

        if (error) throw error;

        const rows = (data ?? []) as RoomContentsRow[];
        const combined = buildVocabularyGuide(
          rows.map((room) => Array.isArray(room.contents) ? room.contents : []),
        );

        if (!cancelled) setVocabularyItems(combined);
      } catch (err) {
        if (!cancelled) {
          setVocabularyError(
            err instanceof Error ? err.message : 'Unable to load the saved room items.',
          );
          setVocabularyItems([]);
        }
      } finally {
        if (!cancelled) setVocabularyLoading(false);
      }
    }

    loadDetectiveVocabulary().catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [studentCredential, clearStudentCredential]);

  return (
    <ScreenShell
      audience="Current Detective"
      title="Detective Board"
      purpose="Displays all 10 living-room images while a round is active or paused, alongside the consolidated room-items hint, X elimination controls, remaining-room count, and two final room guesses."
      moduleName="detective"
    >
      <div className="grid gap-8 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-slate-200 pb-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                10-Room Catalog Board
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                The ten fixed rooms are available to the Detective during an active or paused round.
              </p>
            </div>
            <div className="text-sm text-slate-700">
              Remaining rooms:{' '}
              <span className="font-mono font-semibold tabular-nums text-slate-900">
                {ROOM_CATALOG_SIZE}
              </span>{' '}
              <span className="text-slate-500">/ {ROOM_CATALOG_SIZE}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
            {PLACEHOLDER_ROOM_SLOTS.map((room) => (
              <div
                key={room.sortOrder}
                className="flex aspect-[4/3] flex-col justify-between rounded-xl border border-slate-200 bg-white p-3"
              >
                <span className="font-mono text-xs font-medium tabular-nums text-slate-500">
                  {String(room.sortOrder).padStart(2, '0')}
                </span>
                <span className="text-sm font-medium text-slate-900">
                  {room.label}
                </span>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h3 className="text-base font-semibold text-slate-900">
              Elimination &amp; Two Final Guesses
            </h3>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
              The Detective marks or undoes X notes on individual rooms and submits up to two final room guesses. Spoken questions and answers remain in the external meeting; this page does not collect or judge them.
            </p>
          </div>
        </div>

        <aside className="rounded-xl border border-slate-200 bg-white p-6 self-start">
          <h2 className="text-lg font-semibold text-slate-900">
            Room Items Hint
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            One combined list of the object names saved across all ten rooms. It does not show which item belongs to which room.
          </p>

          {vocabularyLoading ? (
            <p role="status" className="mt-5 text-sm text-slate-500">Loading saved room items…</p>
          ) : vocabularyError ? (
            <p role="alert" className="mt-5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              {vocabularyError}
            </p>
          ) : vocabularyItems.length > 0 ? (
            <ul className="mt-5 divide-y divide-slate-200 border-t border-b border-slate-200">
              {vocabularyItems.map((item) => (
                <li key={item} className="py-2.5 text-sm font-medium text-slate-800">
                  {item}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-5 text-sm text-slate-500">
              The saved room-items hint will appear here when the Detective&apos;s round is active.
            </p>
          )}
        </aside>
      </div>
    </ScreenShell>
  );
}
