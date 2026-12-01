import {ScreenShell} from '../../components/ScreenShell';
import {PLACEHOLDER_ROOM_SLOTS, ROOM_CATALOG_SIZE} from '../rooms';
import {VOCABULARY_GUIDE} from './vocabularyGuide';

export function DetectivePage() {
  return (
    <ScreenShell
      audience="Current Detective"
      title="Detective Board"
      purpose="Displays all 10 living-room images while a round is active or paused, alongside the Vocabulary Guide, X elimination controls, remaining-room count, and two final room guesses."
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
                Loaded from{' '}
                <span className="font-mono text-xs text-slate-800">
                  detective_room_board
                </span>{' '}
                while the round is active or paused.
              </p>
            </div>
            <div className="text-sm text-slate-700">
              Remaining rooms:{' '}
              <span className="font-mono font-semibold tabular-nums text-slate-900">
                {ROOM_CATALOG_SIZE}
              </span>{' '}
              <span className="text-slate-500">
                / {ROOM_CATALOG_SIZE}
              </span>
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
              While the round is active, the Detective marks or undoes X notes
              on individual rooms and submits up to two final room guesses
              through{' '}
              <span className="font-mono text-xs text-slate-800">
                eliminate_room
              </span>
              ,{' '}
              <span className="font-mono text-xs text-slate-800">
                undo_elimination
              </span>
              , and{' '}
              <span className="font-mono text-xs text-slate-800">
                submit_final_guess
              </span>
              . When completed,{' '}
              <span className="font-mono text-xs text-slate-800">
                detective_result
              </span>{' '}
              shows guess correctness and the round outcome.
            </p>
          </div>
        </div>

        <aside className="rounded-xl border border-slate-200 bg-white p-6 self-start">
          <h2 className="text-lg font-semibold text-slate-900">
            Vocabulary Guide
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Visual reference for spoken questions in the external meeting. Items
            below are static hint copy and do not submit questions.
          </p>

          <ul className="mt-5 divide-y divide-slate-200 border-t border-b border-slate-200">
            {VOCABULARY_GUIDE.map((item) => (
              <li
                key={item}
                className="py-2.5 text-sm font-medium text-slate-800"
              >
                {item}
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </ScreenShell>
  );
}
