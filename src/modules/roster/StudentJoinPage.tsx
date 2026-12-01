import {useEffect, useState, type FormEvent} from 'react';
import {ArrowLeft, CheckCircle2, Clock, KeyRound} from 'lucide-react';
import {useAuth} from '../../app/AuthContext';
import {useRouter} from '../../app/router';
import {ROUTES} from '../../app/routes';
import {IllustratedFrame} from '../../components/IllustratedFrame';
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

const WAITING_BOOKS_IMAGE = '/src/assets/images/waiting_room_books_1796124956480.jpg';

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
            const cred = await claimApprovedStudentJoin(requestId, claimSecret);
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

  const stepNumber = step === 'enter_code' ? 1 : step === 'select_name' ? 2 : 3;

  return (
    <ScreenShell
      audience="Student"
      title="Join Classroom Session"
      purpose="Enter your teacher's 8-character class code, pick your name on the Waiting List, and wait for teacher approval."
      moduleName="roster"
    >
      <div className="grid items-start gap-8 lg:grid-cols-12">
        <div className="rounded-2xl border border-[#D6E2F5] bg-white p-6 sm:p-8 lg:col-span-7">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#2563EB]">
            <span className="tabular-nums">Step {stepNumber} of 3</span>
            <span aria-hidden="true">·</span>
            <span>
              {step === 'enter_code' && 'Class Code'}
              {step === 'select_name' && 'Choose Your Name'}
              {step === 'pending_approval' && 'Teacher Approval'}
            </span>
          </div>

          <h2 className="mt-2 text-2xl font-bold text-[#152238]">
            {step === 'enter_code' && 'Step 1: Enter Shared Session Code'}
            {step === 'select_name' && 'Step 2: Select Your Name'}
            {step === 'pending_approval' && 'Step 3: Waiting for Teacher Approval'}
          </h2>

          {!isSupabaseConfigured ? (
            <div className="mt-4 rounded-xl border border-[#FCD34D] bg-[#FEF3C7] p-4 text-sm text-[#78350F]">
              Configure <span className="font-mono text-xs">VITE_SUPABASE_URL</span> and{' '}
              <span className="font-mono text-xs">VITE_SUPABASE_ANON_KEY</span> to enable live
              student joining.
            </div>
          ) : null}

          {studentRevokedReason ? (
            <div
              role="status"
              className="mt-4 rounded-xl border border-[#FCD34D] bg-[#FEF3C7] p-4 text-sm text-[#78350F]"
            >
              {studentRevokedReason}
            </div>
          ) : null}

          {studentCredential ? (
            <div className="mt-5 space-y-5">
              <div className="flex items-start gap-3 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-4 text-sm text-[#065F46]">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#059669]" aria-hidden="true" />
                <div>
                  You are joined as{' '}
                  <span className="font-bold">{studentCredential.displayName}</span>.
                </div>
              </div>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => navigate(ROUTES.waiting)}
                  className="min-h-11 rounded-xl bg-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] whitespace-nowrap"
                >
                  Open Waiting Room
                </button>
                <button
                  type="button"
                  onClick={() => clearStudentCredential(null)}
                  className="min-h-11 rounded-xl border border-[#CBD5E1] bg-white px-5 py-2.5 text-sm font-semibold text-[#334155] transition-colors duration-150 hover:border-[#94A3B8] whitespace-nowrap"
                >
                  Leave Student Session
                </button>
              </div>
            </div>
          ) : (
            <>
              {errorMessage ? (
                <p
                  role="alert"
                  className="mt-4 rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-3.5 text-sm font-semibold text-[#9F1239]"
                >
                  {errorMessage}
                </p>
              ) : null}

              {step === 'enter_code' ? (
                <form
                  onSubmit={handleVerifyCode}
                  className="mt-6 space-y-5"
                  aria-label="Student shared code form"
                >
                  <div>
                    <label
                      htmlFor="shared-access-code"
                      className="block text-sm font-semibold text-[#152238]"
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
                      className="mt-2 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFF] px-4 py-3.5 font-mono text-xl font-bold tracking-[0.22em] text-[#152238] uppercase placeholder:tracking-normal placeholder:font-sans placeholder:text-base placeholder:font-normal placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:bg-white focus:outline-none disabled:bg-slate-100"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={!isSupabaseConfigured || busy}
                    className="min-h-12 w-full rounded-xl bg-[#2563EB] px-5 py-3 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                  >
                    {busy ? 'Checking Code...' : 'Continue'}
                  </button>
                </form>
              ) : null}

              {step === 'select_name' ? (
                <form onSubmit={handleRequestJoin} className="mt-5 space-y-5">
                  <div className="border-b border-[#E4ECF9] pb-3 text-sm text-[#475569]">
                    Classroom Session:{' '}
                    <span className="font-bold text-[#152238]">{sessionTitle}</span>
                  </div>

                  {waitingList.length === 0 ? (
                    <p className="text-sm text-[#475569]">
                      Your teacher has not added names to the Waiting List yet. Ask your teacher
                      and try again.
                    </p>
                  ) : (
                    <fieldset className="space-y-2.5">
                      <legend className="text-sm font-semibold text-[#152238]">
                        Choose your name on the Waiting List
                      </legend>
                      <div className="max-h-72 space-y-2.5 overflow-y-auto pt-1">
                        {waitingList.map((candidate) => (
                          <label
                            key={candidate.id}
                            className={`flex min-h-12 cursor-pointer items-center justify-between rounded-xl border px-4 py-3 text-sm transition-colors duration-150 ${
                              selectedStudentId === candidate.id
                                ? 'border-[#2563EB] bg-[#EFF6FF]'
                                : 'border-[#D6E2F5] bg-white hover:border-[#93C5FD]'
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
                                className="h-4 w-4 text-[#2563EB]"
                              />
                              <span className="font-semibold text-[#152238]">
                                {candidate.display_name}
                              </span>
                            </span>
                            {candidate.has_active_session ? (
                              <span className="text-xs font-medium text-[#B45309]">
                                Active (rejoin needs teacher approval)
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
                      className="min-h-12 flex-1 rounded-xl bg-[#2563EB] px-5 py-3 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                    >
                      {busy ? 'Sending Request...' : 'Request Teacher Approval'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleResetToCodeEntry}
                      className="inline-flex min-h-12 items-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-4 py-3 text-sm font-semibold text-[#334155] transition-colors duration-150 hover:border-[#94A3B8] whitespace-nowrap"
                    >
                      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                      Back
                    </button>
                  </div>
                </form>
              ) : null}

              {step === 'pending_approval' ? (
                <div className="mt-5 space-y-5">
                  <dl className="divide-y divide-[#E4ECF9] border-t border-b border-[#E4ECF9] text-sm">
                    <div className="flex items-center justify-between py-3">
                      <dt className="text-[#64748B]">Your Name</dt>
                      <dd className="font-bold text-[#152238]">{selectedStudentName}</dd>
                    </div>
                    <div className="flex items-center justify-between py-3">
                      <dt className="text-[#64748B]">Approval Status</dt>
                      <dd className="inline-flex items-center gap-1.5 font-semibold text-[#B45309] capitalize">
                        <Clock className="h-4 w-4" aria-hidden="true" />
                        <span>{requestStatus}</span>
                      </dd>
                    </div>
                  </dl>

                  {requestStatus === 'pending' ? (
                    <p className="text-sm leading-relaxed text-[#475569]">
                      Your teacher sees your name on the classroom screen. You will enter the Waiting
                      Room automatically as soon as your teacher taps Approve!
                    </p>
                  ) : null}

                  {requestStatus === 'rejected' ||
                  requestStatus === 'expired' ||
                  requestStatus === 'cancelled' ? (
                    <div className="space-y-3">
                      <p className="text-sm font-semibold text-[#9F1239]">
                        This join request was {requestStatus}.
                      </p>
                      <button
                        type="button"
                        onClick={handleResetToCodeEntry}
                        className="min-h-11 rounded-xl bg-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] whitespace-nowrap"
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

        <aside className="rounded-2xl border border-[#D6E2F5] bg-white p-6 lg:col-span-5">
          <IllustratedFrame
            src={WAITING_BOOKS_IMAGE}
            alt="Colorful storybooks, cocoa mug, and tabletop board game by a sunny classroom window"
            fallbackTitle="Classroom Waiting List"
            fallbackIcon={<KeyRound className="h-5 w-5" aria-hidden="true" />}
            className="aspect-[4/3] overflow-hidden rounded-xl border border-[#E4ECF9]"
          />

          <h2 className="mt-5 text-lg font-bold text-[#152238]">
            How Joining Works
          </h2>
          <ul className="mt-3 space-y-2.5 text-sm leading-relaxed text-[#475569]">
            <li>Everyone in the class shares the same 8-character code from the teacher.</li>
            <li>Student names appear only after the class code is checked.</li>
            <li>Your teacher approves each seat before the game starts, and keeps your pass active automatically.</li>
            <li>If you get disconnected, enter the code and pick your name again to rejoin.</li>
          </ul>
        </aside>
      </div>
    </ScreenShell>
  );
}
