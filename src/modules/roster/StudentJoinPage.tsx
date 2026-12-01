import {useEffect, useState, type FormEvent} from 'react';
import {useAuth} from '../../app/AuthContext';
import {useRouter} from '../../app/router';
import {ROUTES} from '../../app/routes';
import {ScreenShell} from '../../components/ScreenShell';
import {isSupabaseConfigured} from '../../lib/supabase';
import type {JoinRequestStatus, WaitingListCandidate} from '../../types';
import {
  claimApprovedStudentJoin,
  pollStudentJoinStatus,
  sanitizeSharedCodeInput,
  SHARED_CODE_LENGTH,
  submitStudentJoinRequest,
  verifySharedSessionCode,
} from './studentJoinApi';

type JoinStep = 'enter_code' | 'select_name' | 'pending_approval';

export function StudentJoinPage() {
  const {
    studentCredential,
    studentRevokedReason,
    activateStudentCredential,
    clearStudentCredential,
  } = useAuth();
  const {navigate} = useRouter();

  const [step, setStep] = useState<JoinStep>('enter_code');
  const [codeInput, setCodeInput] = useState('');
  const [verifiedCode, setVerifiedCode] = useState('');
  const [sessionTitle, setSessionTitle] = useState('');
  const [waitingList, setWaitingList] = useState<WaitingListCandidate[]>([]);
  const [selectedStudentId, setSelectedStudentId] = useState<string>('');
  const [selectedStudentName, setSelectedStudentName] = useState<string>('');

  // Kept in page memory only (never stored in localStorage/sessionStorage/URL)
  const [requestId, setRequestId] = useState<string | null>(null);
  const [claimSecret, setClaimSecret] = useState<string | null>(null);
  const [requestStatus, setRequestStatus] = useState<JoinRequestStatus>('pending');

  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleVerifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    const cleaned = sanitizeSharedCodeInput(codeInput);
    if (cleaned.length !== SHARED_CODE_LENGTH) {
      setErrorMessage('Enter the 8-character session access code from your teacher.');
      return;
    }

    setErrorMessage(null);
    setBusy(true);
    try {
      const result = await verifySharedSessionCode(cleaned);
      setVerifiedCode(cleaned);
      setSessionTitle(result.session_title);
      setWaitingList(result.waiting_list);
      setSelectedStudentId('');
      setSelectedStudentName('');
      setStep('select_name');
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Unable to verify session code. Check the 8-character code and try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleRequestJoin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !selectedStudentId || !verifiedCode) return;

    setErrorMessage(null);
    setBusy(true);
    try {
      const res = await submitStudentJoinRequest(verifiedCode, selectedStudentId);
      setRequestId(res.request_id);
      setClaimSecret(res.claim_secret);
      setRequestStatus('pending');
      setStep('pending_approval');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to submit join request.',
      );
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (step !== 'pending_approval' || !requestId || !claimSecret) {
      return;
    }

    let cancelled = false;
    let claiming = false;
    let polling = false;

    async function checkStatus() {
      if (cancelled || polling || claiming || !requestId || !claimSecret) return;
      polling = true;
      try {
        const res = await pollStudentJoinStatus(requestId, claimSecret);
        if (cancelled || claiming) return;
        setRequestStatus(res.status);

        if (res.status === 'approved') {
          claiming = true;
          try {
            const cred = await claimApprovedStudentJoin(requestId, claimSecret, {
              shouldApply: () => !cancelled,
            });
            if (!cancelled) {
              setClaimSecret(null);
              setRequestId(null);
              activateStudentCredential(cred);
              navigate(ROUTES.waiting);
            }
          } catch (claimErr) {
            claiming = false;
            throw claimErr;
          }
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMessage(
            err instanceof Error ? err.message : 'Unable to check approval status.',
          );
        }
      } finally {
        polling = false;
      }
    }

    checkStatus();
    const intervalId = window.setInterval(checkStatus, 2500);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [step, requestId, claimSecret, activateStudentCredential, navigate]);

  function handleResetToCodeEntry() {
    setStep('enter_code');
    setVerifiedCode('');
    setSessionTitle('');
    setWaitingList([]);
    setSelectedStudentId('');
    setSelectedStudentName('');
    setRequestId(null);
    setClaimSecret(null);
    setRequestStatus('pending');
    setErrorMessage(null);
  }

  return (
    <ScreenShell
      audience="Student"
      title="Join Classroom Session"
      purpose="Verifies the session's 8-character shared access code, lets a student select their registered Waiting List name, and waits for teacher approval."
      moduleName="roster"
    >
      <div className="grid gap-8 md:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-900">
            {step === 'enter_code' && 'Step 1: Enter Shared Session Code'}
            {step === 'select_name' && 'Step 2: Select Your Name'}
            {step === 'pending_approval' && 'Step 3: Waiting for Teacher Approval'}
          </h2>

          {!isSupabaseConfigured ? (
            <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              Configure <span className="font-mono text-xs">VITE_SUPABASE_URL</span> and{' '}
              <span className="font-mono text-xs">VITE_SUPABASE_ANON_KEY</span> to enable live
              student joining.
            </div>
          ) : null}

          {studentRevokedReason ? (
            <div
              role="status"
              className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
            >
              {studentRevokedReason}
            </div>
          ) : null}

          {studentCredential ? (
            <div className="mt-4 space-y-4">
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
                Joined as <span className="font-semibold">{studentCredential.displayName}</span>.
              </div>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => navigate(ROUTES.waiting)}
                  className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                >
                  Open Waiting Room
                </button>
                <button
                  type="button"
                  onClick={() => clearStudentCredential(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:border-slate-400 whitespace-nowrap"
                >
                  Leave Student Session
                </button>
              </div>
            </div>
          ) : (
            <>
              {errorMessage ? (
                <p role="alert" className="mt-4 text-sm font-medium text-red-700">
                  {errorMessage}
                </p>
              ) : null}

              {step === 'enter_code' ? (
                <form
                  onSubmit={handleVerifyCode}
                  className="mt-6 space-y-4"
                  aria-label="Student shared code form"
                >
                  <div>
                    <label
                      htmlFor="shared-access-code"
                      className="block text-sm font-medium text-slate-700"
                    >
                      8-Character Session Code
                    </label>
                    <input
                      id="shared-access-code"
                      type="text"
                      maxLength={SHARED_CODE_LENGTH}
                      autoComplete="off"
                      required
                      disabled={!isSupabaseConfigured || busy}
                      value={codeInput}
                      onChange={(event) =>
                        setCodeInput(sanitizeSharedCodeInput(event.target.value))
                      }
                      placeholder="e.g., A7K9P2MX"
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-base tracking-[0.2em] text-slate-900 uppercase placeholder:tracking-normal placeholder:font-sans placeholder:text-slate-400 focus:border-slate-900 focus:outline-none disabled:bg-slate-50"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={!isSupabaseConfigured || busy}
                    className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                  >
                    {busy ? 'Checking Code...' : 'Continue'}
                  </button>
                </form>
              ) : null}

              {step === 'select_name' ? (
                <form onSubmit={handleRequestJoin} className="mt-5 space-y-4">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-700">
                    Session: <span className="font-semibold text-slate-900">{sessionTitle}</span>
                  </div>

                  {waitingList.length === 0 ? (
                    <p className="text-sm text-slate-600">
                      Your teacher has not added names to the Waiting List yet. Ask your teacher
                      and try again.
                    </p>
                  ) : (
                    <fieldset className="space-y-2">
                      <legend className="text-sm font-medium text-slate-700">
                        Choose your name on the Waiting List
                      </legend>
                      <div className="max-h-72 space-y-2 overflow-y-auto pt-1">
                        {waitingList.map((candidate) => (
                          <label
                            key={candidate.id}
                            className={`flex cursor-pointer items-center justify-between rounded-lg border px-3.5 py-2.5 text-sm transition-colors ${
                              selectedStudentId === candidate.id
                                ? 'border-slate-900 bg-slate-50'
                                : 'border-slate-200 bg-white hover:border-slate-300'
                            }`}
                          >
                            <span className="flex items-center gap-3">
                              <input
                                type="radio"
                                name="waiting-list-student"
                                value={candidate.id}
                                checked={selectedStudentId === candidate.id}
                                onChange={() => {
                                  setSelectedStudentId(candidate.id);
                                  setSelectedStudentName(candidate.display_name);
                                }}
                                className="h-4 w-4 text-slate-900"
                              />
                              <span className="font-medium text-slate-900">
                                {candidate.display_name}
                              </span>
                            </span>
                            {candidate.has_active_session ? (
                              <span className="text-xs text-amber-700">
                                Active session (rejoin requires teacher approval)
                              </span>
                            ) : null}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}

                  <div className="flex flex-wrap gap-3">
                    <button
                      type="submit"
                      disabled={busy || !selectedStudentId}
                      className="flex-1 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                      {busy ? 'Sending Request...' : 'Request Teacher Approval'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleResetToCodeEntry}
                      className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:border-slate-400 whitespace-nowrap"
                    >
                      Back
                    </button>
                  </div>
                </form>
              ) : null}

              {step === 'pending_approval' ? (
                <div className="mt-5 space-y-4">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700 space-y-1.5">
                    <div>
                      Name: <span className="font-semibold text-slate-900">{selectedStudentName}</span>
                    </div>
                    <div>
                      Status:{' '}
                      <span className="font-semibold text-slate-900 capitalize">
                        {requestStatus}
                      </span>
                    </div>
                  </div>

                  {requestStatus === 'pending' ? (
                    <p className="text-sm text-slate-600">
                      Your teacher sees your selected name on the dashboard. You will enter the
                      Waiting Room automatically as soon as your request is approved.
                    </p>
                  ) : null}

                  {requestStatus === 'rejected' ||
                  requestStatus === 'expired' ||
                  requestStatus === 'cancelled' ? (
                    <div className="space-y-3">
                      <p className="text-sm font-medium text-red-700">
                        This join request was {requestStatus}.
                      </p>
                      <button
                        type="button"
                        onClick={handleResetToCodeEntry}
                        className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                      >
                        Try Again
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-900">
            Confirmed Access Rules
          </h2>
          <ul className="mt-4 space-y-3 text-sm leading-relaxed text-slate-600">
            <li>
              All students on the Waiting List share the session&apos;s
              8-character code (valid for 12 hours).
            </li>
            <li>
              Waiting List names are hidden until the shared code is verified by
              the backend.
            </li>
            <li>
              No student can enter the game before teacher approval; approved
              credentials renew automatically every 30 minutes while active.
            </li>
            <li>
              If you disconnect and need to rejoin, submit a new join request
              using your name and the shared code for teacher approval.
            </li>
          </ul>
        </div>
      </div>
    </ScreenShell>
  );
}
