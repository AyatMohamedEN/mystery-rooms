import {ScreenShell} from '../../components/ScreenShell';

export function SecretKeeperPage() {
  return (
    <ScreenShell
      audience="Current Secret Keeper"
      title="Secret Keeper View"
      purpose="Displays only the single assigned living-room image while the round is active or paused, and a safe round-ended status update once finished."
      moduleName="secret-keeper"
    >
      <div className="grid gap-8 md:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-900">
            Assigned Room Image
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Phase 1 browser shell. In live rounds, this screen requests only{' '}
            <span className="font-mono text-xs text-slate-800">
              secret_keeper_room
            </span>{' '}
            while the round is active or paused, with no direct access to the
            remaining nine rooms.
          </p>

          <div className="mt-6 flex aspect-[4/3] items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center">
            <div className="max-w-xs space-y-1.5">
              <div className="text-sm font-medium text-slate-800">
                Single Assigned Room Frame
              </div>
              <p className="text-xs leading-relaxed text-slate-500">
                One living-room image will appear here during an active or
                paused round once room assets are supplied.
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-900">
            Round Role &amp; Completion State
          </h2>
          <ul className="mt-4 space-y-3 text-sm leading-relaxed text-slate-600">
            <li>
              The Secret Keeper answers the Detective&apos;s spoken questions
              aloud in the external meeting.
            </li>
            <li>
              There are no in-game Yes/No buttons, no question list, no
              elimination controls, and no question counter.
            </li>
            <li>
              When the round is completed or abandoned, this view receives a
              safe round-ended status update via{' '}
              <span className="font-mono text-xs text-slate-800">my_seat</span>{' '}
              and{' '}
              <span className="font-mono text-xs text-slate-800">
                secret_keeper_round_ended
              </span>
              .
            </li>
          </ul>
        </div>
      </div>
    </ScreenShell>
  );
}
