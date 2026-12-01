import {useCallback, useEffect, useMemo, useState, type FormEvent} from 'react';
import {CheckCircle2, PauseCircle, RefreshCw} from 'lucide-react';
import {useAuth} from '../../app/AuthContext';
import {Link} from '../../app/router';
import {ROUTES} from '../../app/routes';
import {IllustratedFrame} from '../../components/IllustratedFrame';
import {ScreenShell} from '../../components/ScreenShell';
import {getTeacherSupabase, isSupabaseConfigured} from '../../lib/supabase';
import {
  ROLE_STATUS_LABELS,
  ROUND_STATUS_LABELS,
  SESSION_STATUS_LABELS,
  type GameSessionRecord,
  type StudentRoleStatusSummary,
  type StudentSessionConnectionRow,
  type TeacherJoinRequestRow,
} from '../../types';
import {ROLE_STATUS_ORDER} from '../schedule';
import {TeacherLeaderboard} from '../scoring/TeacherLeaderboard';
import {
  addRosterStudent,
  approveStudentJoinRequest,
  closeTeacherSession,
  issueSharedSessionCode,
  importRoomImagesFromDropbox,
  listActiveStudentSessions,
  listTeacherJoinRequests,
  listTeacherRoleStatus,
  listTeacherSessions,
  rejectStudentJoinRequest,
  revokeActiveStudentSession,
  revokeSharedSessionCode,
  listTeacherSchedule,
  buildTeacherSchedule,
  startTeacherRound,
  loadTeacherRoundDetails,
  changeTeacherQuestionCount,
  pauseTeacherRound,
  resumeTeacherRound,
  abandonTeacherRound,
  type TeacherRoundDetails,
  type TeacherSchedulePair,
} from './teacherSessionApi';

export function TeacherDashboardPage() {
  const {
    teacherProfile,
    teacherLoading,
    activeTeacherSessionId,
    setActiveTeacherSessionId,
    inMemoryCodes,
    setInMemoryCode,
    clearInMemoryCode,
  } = useAuth();

  const [sessions, setSessions] = useState<GameSessionRecord[]>([]);
  const [roster, setRoster] = useState<StudentRoleStatusSummary[]>([]);
  const [joinRequests, setJoinRequests] = useState<TeacherJoinRequestRow[]>([]);
  const [activeConnections, setActiveConnections] = useState<StudentSessionConnectionRow[]>([]);
  const [schedulePairs, setSchedulePairs] = useState<TeacherSchedulePair[]>([]);
  const [roundDetails, setRoundDetails] = useState<TeacherRoundDetails | null>(null);
  const [questionCountDraft, setQuestionCountDraft] = useState('0');
  const [confirmAbandonRound, setConfirmAbandonRound] = useState(false);

  const [newStudentName, setNewStudentName] = useState('');
  const [codeRevealed, setCodeRevealed] = useState(true);
  const [copiedCode, setCopiedCode] = useState(false);
  const [confirmCloseSession, setConfirmCloseSession] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [roomImportMessage, setRoomImportMessage] = useState<string | null>(null);

  const selectedSession = useMemo(
    () => sessions.find((s) => s.id === activeTeacherSessionId) ?? sessions[0] ?? null,
    [sessions, activeTeacherSessionId],
  );

  const currentSessionId = selectedSession?.id ?? null;
  const currentCode = currentSessionId ? inMemoryCodes[currentSessionId] ?? null : null;

  const refreshSessions = useCallback(async () => {
    if (!teacherProfile || !isSupabaseConfigured) return;
    const rows = await listTeacherSessions();
    setSessions(rows);
    if (rows.length > 0 && (!activeTeacherSessionId || !rows.some((r) => r.id === activeTeacherSessionId))) {
      const openSession = rows.find((r) => r.status !== 'completed' && r.status !== 'cancelled');
      setActiveTeacherSessionId((openSession ?? rows[0]).id);
    }
  }, [teacherProfile, activeTeacherSessionId, setActiveTeacherSessionId]);

  const refreshSessionDetails = useCallback(async () => {
    if (!teacherProfile || !currentSessionId || !isSupabaseConfigured) {
      setRoster([]);
      setJoinRequests([]);
      setActiveConnections([]);
      setSchedulePairs([]);
      setRoundDetails(null);
      return;
    }
    const [roleRows, reqRows, connRows, scheduleRows, activeRound] = await Promise.all([
      listTeacherRoleStatus(currentSessionId),
      listTeacherJoinRequests(currentSessionId),
      listActiveStudentSessions(currentSessionId),
      listTeacherSchedule(currentSessionId),
      loadTeacherRoundDetails(currentSessionId),
    ]);
    setRoster(roleRows);
    setJoinRequests(reqRows);
    setActiveConnections(connRows);
    setSchedulePairs(scheduleRows);
    setRoundDetails(activeRound);
    if (activeRound) setQuestionCountDraft(String(activeRound.question_count));
  }, [teacherProfile, currentSessionId]);

  useEffect(() => {
    refreshSessions().catch((err) => {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to load sessions.');
    });
  }, [refreshSessions]);

  useEffect(() => {
    refreshSessionDetails().catch((err) => {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to load session details.');
    });
  }, [refreshSessionDetails]);

  // Realtime updates for incoming join requests and active student sessions
  useEffect(() => {
    if (!teacherProfile || !currentSessionId || !isSupabaseConfigured) {
      return;
    }
    const supabase = getTeacherSupabase();
    const channel = supabase
      .channel(`teacher-session-${currentSessionId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'game_events',
          filter: `session_id=eq.${currentSessionId}`,
        },
        () => {
          refreshSessionDetails().catch(() => undefined);
          refreshSessions().catch(() => undefined);
        },
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'student_sessions',
          filter: `session_id=eq.${currentSessionId}`,
        },
        () => {
          refreshSessionDetails().catch(() => undefined);
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel).catch(() => undefined);
    };
  }, [teacherProfile, currentSessionId, refreshSessionDetails, refreshSessions]);

  async function handleAddStudent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!currentSessionId || busyAction) return;
    const trimmed = newStudentName.trim();
    if (!trimmed) return;

    setErrorMessage(null);
    setBusyAction('add-student');
    try {
      await addRosterStudent(currentSessionId, trimmed);
      setNewStudentName('');
      await refreshSessionDetails();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to add student.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleIssueCode() {
    if (!currentSessionId || busyAction) return;
    setErrorMessage(null);
    setBusyAction('issue-code');
    try {
      const issued = await issueSharedSessionCode(currentSessionId);
      setInMemoryCode(currentSessionId, issued.code, issued.expires_at);
      setCodeRevealed(true);
      setCopiedCode(false);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to generate shared code.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRevokeCode() {
    if (!currentSessionId || busyAction) return;
    setErrorMessage(null);
    setBusyAction('revoke-code');
    try {
      await revokeSharedSessionCode(currentSessionId);
      clearInMemoryCode(currentSessionId);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to revoke shared code.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCopyCode() {
    if (!currentCode) return;
    try {
      await navigator.clipboard.writeText(currentCode.code);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      setErrorMessage('Clipboard copy failed; select and copy the code manually.');
    }
  }

  async function handleApprove(requestId: string) {
    if (!currentSessionId || busyAction) return;
    setErrorMessage(null);
    setBusyAction(`approve-${requestId}`);
    try {
      await approveStudentJoinRequest(requestId, currentSessionId);
      await refreshSessionDetails();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to approve join request.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleReject(requestId: string) {
    if (busyAction) return;
    setErrorMessage(null);
    setBusyAction(`reject-${requestId}`);
    try {
      await rejectStudentJoinRequest(requestId);
      await refreshSessionDetails();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to reject join request.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRevokeStudentSession(studentSessionId: string) {
    if (!currentSessionId || busyAction) return;
    setErrorMessage(null);
    setBusyAction(`revoke-ss-${studentSessionId}`);
    try {
      await revokeActiveStudentSession(studentSessionId, currentSessionId);
      await refreshSessionDetails();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to revoke student session.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleGenerateSchedule() {
    if (!currentSessionId || busyAction || selectedSession?.status !== 'roster') return;
    setErrorMessage(null);
    setBusyAction('generate-schedule');
    try {
      await buildTeacherSchedule(currentSessionId);
      await Promise.all([refreshSessions(), refreshSessionDetails()]);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to generate the schedule.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleImportRoomImages() {
    if (busyAction) return;
    setErrorMessage(null);
    setRoomImportMessage(null);
    setBusyAction('import-rooms');
    try {
      const result = await importRoomImagesFromDropbox();
      setRoomImportMessage(
        result.already_imported
          ? 'The 10 room images are already in the private library.'
          : `Successfully imported ${result.imported} room images into the private library.`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to import room images.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleStartRound() {
    if (!currentSessionId || busyAction || !['scheduled', 'between_rounds'].includes(selectedSession?.status ?? '')) return;
    setErrorMessage(null);
    setBusyAction('start-round');
    try {
      await startTeacherRound(currentSessionId);
      await Promise.all([refreshSessions(), refreshSessionDetails()]);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to start the next round.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleQuestionCountChange(change: {delta: number} | {value: number}) {
    if (!roundDetails || busyAction || roundDetails.status !== 'active') return;
    setErrorMessage(null);
    setBusyAction('question-count');
    try {
      await changeTeacherQuestionCount(roundDetails.id, change);
      await refreshSessionDetails();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to update the Question Counter.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handlePauseRound() {
    if (!roundDetails || busyAction) return;
    setErrorMessage(null);
    setBusyAction('pause-round');
    try {
      await pauseTeacherRound(roundDetails.id);
      await Promise.all([refreshSessions(), refreshSessionDetails()]);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to pause the round.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleResumeRound() {
    if (!roundDetails || busyAction) return;
    setErrorMessage(null);
    setBusyAction('resume-round');
    try {
      await resumeTeacherRound(roundDetails.id);
      await Promise.all([refreshSessions(), refreshSessionDetails()]);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to resume the round.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleAbandonRound() {
    if (!roundDetails || busyAction) return;
    setErrorMessage(null);
    setBusyAction('abandon-round');
    try {
      await abandonTeacherRound(roundDetails.id);
      setConfirmAbandonRound(false);
      await Promise.all([refreshSessions(), refreshSessionDetails()]);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to abandon the round.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCloseSession() {
    if (!currentSessionId || busyAction) return;
    setErrorMessage(null);
    setBusyAction('close-session');
    try {
      await closeTeacherSession(currentSessionId);
      clearInMemoryCode(currentSessionId);
      setConfirmCloseSession(false);
      await Promise.all([refreshSessions(), refreshSessionDetails()]);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to close session.');
    } finally {
      setBusyAction(null);
    }
  }

  const pendingRequests = joinRequests.filter((r) => r.status === 'pending');
  const activeByStudentId = new Map(
    activeConnections.map((conn) => [conn.session_student_id, conn]),
  );
  const studentNameById = new Map(
    roster.map((item) => [item.sessionStudentId, item.displayName]),
  );
  const isSessionClosed =
    selectedSession?.status === 'completed' || selectedSession?.status === 'cancelled';

  return (
    <ScreenShell
      audience="Teacher"
      title="Teacher Dashboard"
      purpose="Manage your classroom Waiting List, 8-character class code, join approvals, round schedule, Question Counter, and class leaderboard."
      moduleName="teacher"
    >
      {!isSupabaseConfigured ? (
        <div className="rounded-2xl border border-[#FCD34D] bg-[#FEF3C7] p-5 text-sm text-[#78350F]">
          Connect <span className="font-mono text-xs">VITE_SUPABASE_URL</span> and{' '}
          <span className="font-mono text-xs">VITE_SUPABASE_ANON_KEY</span> to manage live
          classroom sessions, shared codes, and student join requests.
        </div>
      ) : teacherLoading ? (
        <div className="rounded-2xl border border-[#D6E2F5] bg-white p-6 text-sm font-medium text-[#475569]">
          Loading teacher session...
        </div>
      ) : !teacherProfile ? (
        <div className="space-y-4 rounded-2xl border border-[#D6E2F5] bg-white p-6">
          <h2 className="text-lg font-bold text-[#152238]">
            Teacher Sign-In Required
          </h2>
          <p className="text-sm text-[#475569]">
            Sign in with your teacher username and password to create sessions, issue shared
            access codes, and approve student join requests.
          </p>
          <Link
            to={ROUTES.teacherSignIn}
            className="inline-flex min-h-11 items-center rounded-xl bg-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] whitespace-nowrap"
          >
            Go to Teacher Sign-In
          </Link>
        </div>
      ) : (
        <div className="space-y-6">
          {errorMessage ? (
            <div
              role="alert"
              className="rounded-xl border border-[#FECDD3] bg-[#FFF1F2] px-5 py-3.5 text-sm font-semibold text-[#9F1239]"
            >
              {errorMessage}
            </div>
          ) : null}

          <div className="rounded-2xl border border-[#D6E2F5] bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-[#152238]">Room Image Library</h2>
                <p className="mt-1 max-w-2xl text-sm leading-relaxed text-[#475569]">
                  Import the ten living-room images from Dropbox once into the permanent project library. Every
                  classroom session reuses the same saved images; this does not start a round or
                  change any classroom schedule.
                </p>
                {roomImportMessage ? (
                  <p role="status" className="mt-2 text-sm font-semibold text-[#059669]">
                    {roomImportMessage}
                  </p>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <Link to={ROUTES.roomContent} className="inline-flex min-h-11 items-center rounded-xl border border-[#CBD5E1] bg-white px-4 py-2.5 text-sm font-semibold text-[#334155] transition-colors duration-150 hover:border-[#2563EB] hover:text-[#2563EB] whitespace-nowrap">
                  Manage Room Content
                </Link>
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={handleImportRoomImages}
                  className="min-h-11 rounded-xl bg-[#2563EB] px-4 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
                >
                  {busyAction === 'import-rooms' ? 'Importing images...' : 'Import 10 Room Images Once'}
                </button>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-[#D6E2F5] bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-lg font-bold text-[#152238]">
                  Classroom Session
                </h2>
                <p className="text-sm text-[#475569]">
                  Select an active session or create a new classroom sitting.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {sessions.length > 0 ? (
                  <select
                    aria-label="Select classroom session"
                    value={currentSessionId ?? ''}
                    onChange={(event) => {
                      setConfirmCloseSession(false);
                      setActiveTeacherSessionId(event.target.value || null);
                    }}
                    className="min-h-11 rounded-xl border border-[#CBD5E1] bg-[#F8FAFF] px-3.5 py-2 text-sm font-medium text-[#152238] focus:border-[#2563EB] focus:bg-white focus:outline-none"
                  >
                    {sessions.map((session) => (
                      <option key={session.id} value={session.id}>
                        {session.title} ({SESSION_STATUS_LABELS[session.status]})
                      </option>
                    ))}
                  </select>
                ) : null}

                <Link
                  to={ROUTES.createSession}
                  className="inline-flex min-h-11 items-center rounded-xl bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] whitespace-nowrap"
                >
                  New Session
                </Link>

                {selectedSession && !isSessionClosed ? (
                  confirmCloseSession ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={handleCloseSession}
                        className="min-h-10 rounded-xl bg-[#E11D48] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#BE123C] disabled:opacity-50 whitespace-nowrap"
                      >
                        {busyAction === 'close-session' ? 'Closing...' : 'Confirm Close'}
                      </button>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => setConfirmCloseSession(false)}
                        className="min-h-10 rounded-xl border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#334155] hover:border-[#94A3B8] whitespace-nowrap"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmCloseSession(true)}
                      className="min-h-11 rounded-xl border border-[#FDA4AF] bg-white px-4 py-2 text-sm font-semibold text-[#BE123C] transition-colors duration-150 hover:bg-[#FFF1F2] whitespace-nowrap"
                    >
                      Close Session
                    </button>
                  )
                ) : null}
              </div>
            </div>
          </div>

          {selectedSession ? (
            <div className="grid gap-6 lg:grid-cols-3">
              {/* Shared 8-Character Session Access Code */}
              <div className="rounded-2xl border border-[#D6E2F5] bg-white p-6">
                <h2 className="text-lg font-bold text-[#152238]">
                  Shared Session Access Code
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[#475569]">
                  One 8-character code valid for 12 hours. Held in page memory
                  only; reloading requires generating a new code (which
                  immediately revokes the previous code).
                </p>

                <div className="mt-5 rounded-xl bg-[#F4F8FF] p-4">
                  {currentCode ? (
                    <div className="space-y-2">
                      <div className="text-xs font-semibold text-[#2563EB]">
                        Active Shared Code
                      </div>
                      <div className="font-mono text-2xl font-bold tracking-[0.22em] text-[#152238]">
                        {codeRevealed ? currentCode.code : '••••••••'}
                      </div>
                      <div className="text-xs text-[#64748B]">
                        Expires at{' '}
                        {new Date(currentCode.expiresAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs leading-relaxed text-[#475569]">
                      {isSessionClosed
                        ? 'This session is closed. Shared codes are revoked.'
                        : 'No plaintext code is currently held in page memory. Generate a new code to share with the Waiting List (any prior code is immediately invalidated).'}
                    </p>
                  )}
                </div>

                {!isSessionClosed ? (
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={handleIssueCode}
                      className="min-h-10 rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap"
                    >
                      {busyAction === 'issue-code'
                        ? 'Generating...'
                        : currentCode
                          ? 'Regenerate Code'
                          : 'Generate Code'}
                    </button>

                    {currentCode ? (
                      <>
                        <button
                          type="button"
                          onClick={handleCopyCode}
                          className="min-h-10 rounded-xl border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#334155] hover:border-[#2563EB] hover:text-[#2563EB] whitespace-nowrap"
                        >
                          {copiedCode ? 'Copied' : 'Copy'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setCodeRevealed((v) => !v)}
                          className="min-h-10 rounded-xl border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#334155] hover:border-[#2563EB] hover:text-[#2563EB] whitespace-nowrap"
                        >
                          {codeRevealed ? 'Hide' : 'Reveal'}
                        </button>
                      </>
                    ) : null}

                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={handleRevokeCode}
                      className="min-h-10 rounded-xl border border-[#FDA4AF] bg-white px-3.5 py-2 text-xs font-semibold text-[#BE123C] hover:bg-[#FFF1F2] disabled:opacity-50 whitespace-nowrap"
                    >
                      {busyAction === 'revoke-code' ? 'Revoking...' : 'Revoke'}
                    </button>
                  </div>
                ) : null}
              </div>

              {/* Pending Join & Rejoin Requests + Active Sessions */}
              <div className="rounded-2xl border border-[#D6E2F5] bg-white p-6 lg:col-span-2">
                <div className="flex items-center justify-between gap-4">
                  <h2 className="text-lg font-bold text-[#152238]">
                    Pending Join &amp; Rejoin Requests ({pendingRequests.length})
                  </h2>
                  <button
                    type="button"
                    onClick={() => refreshSessionDetails().catch(() => undefined)}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#334155] transition-colors duration-150 hover:border-[#2563EB] hover:text-[#2563EB] whitespace-nowrap"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    Refresh
                  </button>
                </div>

                {pendingRequests.length === 0 ? (
                  <p className="mt-3 text-sm text-[#64748B]">
                    No pending student join requests right now.
                  </p>
                ) : (
                  <ul className="mt-4 divide-y divide-[#E4ECF9] border-t border-b border-[#E4ECF9]">
                    {pendingRequests.map((req) => (
                      <li
                        key={req.id}
                        className="flex flex-wrap items-center justify-between gap-4 py-3"
                      >
                        <div>
                          <div className="text-sm font-bold text-[#152238]">
                            {req.display_name}
                          </div>
                          <div className="text-xs text-[#64748B]">
                            Requested{' '}
                            {new Date(req.created_at).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                            {req.has_active_session
                              ? ' · Rejoin request (approving revokes prior active connection)'
                              : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => handleApprove(req.id)}
                            className="min-h-9 rounded-xl bg-[#059669] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors duration-150 hover:bg-[#047857] disabled:opacity-50 whitespace-nowrap"
                          >
                            {busyAction === `approve-${req.id}` ? 'Approving...' : 'Approve'}
                          </button>
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => handleReject(req.id)}
                            className="min-h-9 rounded-xl border border-[#CBD5E1] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#334155] hover:border-[#94A3B8] disabled:opacity-50 whitespace-nowrap"
                          >
                            Reject
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="mt-6">
                  <h3 className="text-sm font-bold text-[#152238]">
                    Active Student Connections ({activeConnections.length})
                  </h3>
                  {activeConnections.length === 0 ? (
                    <p className="mt-2 text-xs text-[#64748B]">
                      No approved students currently connected.
                    </p>
                  ) : (
                    <ul className="mt-2 divide-y divide-[#E4ECF9] border-t border-[#E4ECF9]">
                      {activeConnections.map((conn) => (
                        <li
                          key={conn.id}
                          className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
                        >
                          <div>
                            <span className="font-semibold text-[#152238]">
                              {studentNameById.get(conn.session_student_id) ?? 'Student'}
                            </span>
                            <span className="ml-2 text-xs text-[#64748B]">
                              Renews automatically · expires{' '}
                              {new Date(conn.expires_at).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => handleRevokeStudentSession(conn.id)}
                            className="min-h-9 rounded-xl border border-[#FDA4AF] bg-white px-3 py-1 text-xs font-semibold text-[#BE123C] hover:bg-[#FFF1F2] disabled:opacity-50 whitespace-nowrap"
                          >
                            {busyAction === `revoke-ss-${conn.id}` ? 'Revoking...' : 'Revoke Access'}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-[#D6E2F5] bg-white p-6 text-sm text-[#475569]">
              No classroom sessions created yet. Create a session to generate a shared code and add
              students to the Waiting List.
            </div>
          )}

          {/* Waiting List (Roster) */}
          {selectedSession ? (
            <div className="rounded-2xl border border-[#D6E2F5] bg-white p-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-lg font-bold text-[#152238]">
                    Waiting List ({roster.length})
                  </h2>
                  <p className="mt-1 text-sm text-[#475569]">
                    Present students registered for this session. Students select their name here
                    after verifying the shared session code.
                  </p>
                </div>

                {selectedSession.status === 'roster' ? (
                  <form onSubmit={handleAddStudent} className="flex items-center gap-2">
                    <input
                      type="text"
                      required
                      disabled={busyAction !== null}
                      value={newStudentName}
                      onChange={(event) => setNewStudentName(event.target.value)}
                      placeholder="Student display name"
                      aria-label="Student display name"
                      className="min-h-11 rounded-xl border border-[#CBD5E1] bg-[#F8FAFF] px-3.5 py-2 text-sm text-[#152238] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:bg-white focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={busyAction !== null}
                      className="min-h-11 rounded-xl bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap"
                    >
                      {busyAction === 'add-student' ? 'Adding...' : 'Add Student'}
                    </button>
                  </form>
                ) : (
                  <span className="text-xs font-semibold text-[#64748B]">
                    Roster locked ({SESSION_STATUS_LABELS[selectedSession.status]})
                  </span>
                )}
              </div>

              {roster.length === 0 ? (
                <p className="mt-4 text-sm text-[#64748B]">
                  Add at least 2 present students to build the rotation schedule.
                </p>
              ) : (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[#E4ECF9] text-xs font-semibold text-[#64748B]">
                        <th className="py-2.5 pr-4">Student Name</th>
                        <th className="py-2.5 pr-4">Connection</th>
                        <th className="py-2.5 pr-4">Detective Role</th>
                        <th className="py-2.5">Secret Keeper Role</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4ECF9]">
                      {roster.map((student) => {
                        const connected = activeByStudentId.has(student.sessionStudentId);
                        return (
                          <tr key={student.sessionStudentId}>
                            <td className="py-3 pr-4 font-semibold text-[#152238]">
                              {student.displayName}
                            </td>
                            <td className={`py-3 pr-4 text-xs font-semibold ${connected ? 'text-[#059669]' : 'text-[#64748B]'}`}>
                              {connected ? 'Approved & active' : 'Not connected'}
                            </td>
                            <td className="py-3 pr-4 text-xs text-[#475569]">
                              {ROLE_STATUS_LABELS[student.detective]}
                            </td>
                            <td className="py-3 text-xs text-[#475569]">
                              {ROLE_STATUS_LABELS[student.secretKeeper]}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : null}
        </div>
      )}

      {selectedSession && (roundDetails || ['scheduled', 'between_rounds'].includes(selectedSession.status)) ? (
        <section className="rounded-2xl border border-[#D6E2F5] bg-white p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold text-[#152238]">Round Control</h2>
              <p className="mt-1 text-sm text-[#475569]">
                Start the next scheduled pair, view the secret room, and record spoken Detective questions manually.
              </p>
            </div>
            {roundDetails ? (
              roundDetails.status === 'active' ? (
                <div className="inline-flex items-center gap-2 text-sm font-bold text-[#059669]">
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  <span>Round Active</span>
                </div>
              ) : (
                <div className="inline-flex items-center gap-2 text-sm font-bold text-[#B45309]">
                  <PauseCircle className="h-4 w-4" aria-hidden="true" />
                  <span>Round Paused</span>
                </div>
              )
            ) : (
              <button
                type="button"
                onClick={handleStartRound}
                disabled={busyAction !== null || schedulePairs.length === 0 || !schedulePairs.some((pair) => pair.status === 'pending')}
                className="min-h-11 rounded-xl bg-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
              >
                {busyAction === 'start-round' ? 'Starting…' : 'Start Next Round'}
              </button>
            )}
          </div>

          {roundDetails ? (
            <div className="mt-6 grid gap-6 lg:grid-cols-2">
              <div className="space-y-4">
                <h3 className="text-sm font-bold text-[#152238]">Secret Room (Teacher Only)</h3>
                {roundDetails.secretRoom ? (
                  <div className="overflow-hidden rounded-xl border border-[#D6E2F5] bg-[#F8FAFF]">
                    <IllustratedFrame
                      src={roundDetails.secretRoom.imageUrl}
                      alt={roundDetails.secretRoom.label}
                      fallbackTitle={roundDetails.secretRoom.label}
                      className="aspect-[4/3] w-full"
                      imgClassName="h-full w-full object-contain"
                    />
                    <p className="border-t border-[#E4ECF9] bg-white px-4 py-3 text-sm font-bold text-[#152238]">{roundDetails.secretRoom.label}</p>
                  </div>
                ) : (
                  <p className="text-sm font-semibold text-[#9F1239]">The secret room image is not currently available.</p>
                )}
                <h3 className="pt-2 text-sm font-bold text-[#152238]">Detective Eliminations (Read Only)</h3>
                {roundDetails.eliminatedRooms.length ? (
                  <ul className="list-disc space-y-1 pl-5 text-sm text-[#334155]">
                    {roundDetails.eliminatedRooms.map((label) => <li key={label}>{label}</li>)}
                  </ul>
                ) : (
                  <p className="text-sm text-[#64748B]">No rooms have been eliminated yet.</p>
                )}
              </div>

              <div className="space-y-5">
                <div className="rounded-xl bg-[#F4F8FF] p-5">
                  <h3 className="text-sm font-bold text-[#152238]">Question Counter</h3>
                  <p className="mt-1 text-xs leading-relaxed text-[#475569]">Add one after each spoken Detective question in Zoom. This page does not record questions or answers.</p>
                  <div className="mt-4 font-mono text-5xl font-bold tabular-nums text-[#2563EB]">{roundDetails.question_count}</div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button type="button" onClick={() => handleQuestionCountChange({delta: 1})} disabled={busyAction !== null || roundDetails.status !== 'active'} className="min-h-11 rounded-xl bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap">+ Add Question</button>
                    <button type="button" onClick={() => handleQuestionCountChange({delta: -1})} disabled={busyAction !== null || roundDetails.status !== 'active' || roundDetails.question_count === 0} className="min-h-11 rounded-xl border border-[#CBD5E1] bg-white px-4 py-2 text-sm font-semibold text-[#334155] hover:border-[#94A3B8] disabled:opacity-50 whitespace-nowrap">− Decrease</button>
                  </div>
                  <div className="mt-4 flex flex-wrap items-end gap-2">
                    <label className="flex flex-col gap-1 text-xs font-semibold text-[#334155]">
                      Set exact count
                      <input type="number" min="0" step="1" value={questionCountDraft} onChange={(event) => setQuestionCountDraft(event.target.value)} disabled={busyAction !== null || roundDetails.status !== 'active'} className="min-h-10 w-32 rounded-xl border border-[#CBD5E1] bg-white px-3 py-2 text-sm font-semibold text-[#152238] disabled:bg-slate-100" />
                    </label>
                    <button type="button" onClick={() => {
                      const value = Number(questionCountDraft);
                      if (Number.isSafeInteger(value) && value >= 0) handleQuestionCountChange({value});
                      else setErrorMessage('Enter a whole number greater than or equal to zero.');
                    }} disabled={busyAction !== null || roundDetails.status !== 'active'} className="min-h-10 rounded-xl border border-[#CBD5E1] bg-white px-4 py-2 text-sm font-semibold text-[#334155] hover:border-[#2563EB] hover:text-[#2563EB] disabled:opacity-50 whitespace-nowrap">Save Count</button>
                  </div>
                  {roundDetails.status !== 'active' ? <p className="mt-3 text-xs font-semibold text-[#B45309]">Counter is frozen while the round is paused.</p> : null}
                </div>

                <div className="flex flex-wrap gap-2">
                  {roundDetails.status === 'active' ? (
                    <button type="button" onClick={handlePauseRound} disabled={busyAction !== null} className="min-h-11 rounded-xl border border-[#F59E0B] bg-[#FFFBEB] px-4 py-2 text-sm font-semibold text-[#92400E] hover:bg-[#FEF3C7] disabled:opacity-50 whitespace-nowrap">{busyAction === 'pause-round' ? 'Pausing…' : 'Pause Round'}</button>
                  ) : (
                    <button type="button" onClick={handleResumeRound} disabled={busyAction !== null} className="min-h-11 rounded-xl bg-[#059669] px-4 py-2 text-sm font-semibold text-white hover:bg-[#047857] disabled:opacity-50 whitespace-nowrap">{busyAction === 'resume-round' ? 'Resuming…' : 'Resume Round'}</button>
                  )}
                  {confirmAbandonRound ? (
                    <>
                      <span className="self-center text-xs font-medium text-[#9F1239]">This releases both roles and returns the pairing to pending; no score or participation is recorded.</span>
                      <button type="button" onClick={handleAbandonRound} disabled={busyAction !== null} className="min-h-11 rounded-xl bg-[#E11D48] px-4 py-2 text-sm font-semibold text-white hover:bg-[#BE123C] disabled:opacity-50 whitespace-nowrap">{busyAction === 'abandon-round' ? 'Abandoning…' : 'Confirm Abandon'}</button>
                      <button type="button" onClick={() => setConfirmAbandonRound(false)} disabled={busyAction !== null} className="min-h-11 rounded-xl border border-[#CBD5E1] bg-white px-4 py-2 text-sm font-semibold text-[#334155]">Cancel</button>
                    </>
                  ) : (
                    <button type="button" onClick={() => setConfirmAbandonRound(true)} disabled={busyAction !== null} className="min-h-11 rounded-xl border border-[#FDA4AF] bg-white px-4 py-2 text-sm font-semibold text-[#BE123C] hover:bg-[#FFF1F2] disabled:opacity-50 whitespace-nowrap">Abandon Round</button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <p className="mt-4 text-sm text-[#475569]">No round is active. Start the next pending scheduled pair when the class is ready.</p>
          )}
        </section>
      ) : null}

      <div className="rounded-2xl border border-[#D6E2F5] bg-white p-6">
        <h2 className="text-lg font-bold text-[#152238]">
          Rotation Status Definitions
        </h2>
        <p className="mt-1.5 text-sm leading-relaxed text-[#475569]">
          How each student&apos;s Detective and Secret Keeper turns progress across the class sitting.
        </p>

        <dl className="mt-5 grid gap-5 border-t border-[#E4ECF9] pt-5 sm:grid-cols-3">
          {ROLE_STATUS_ORDER.map((status) => (
            <div key={status} className="space-y-1">
              <dt className="text-sm font-bold text-[#152238]">
                {ROLE_STATUS_LABELS[status]}
              </dt>
              <dd className="text-xs leading-relaxed text-[#64748B]">
                {status === 'not_completed' &&
                  'No completed participation for that role yet.'}
                {status === 'temporarily_assigned' &&
                  'Currently seated in an active or paused round.'}
                {status === 'completed' &&
                  'Completed round recorded for that role.'}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="rounded-2xl border border-[#D6E2F5] bg-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-[#152238]">Scheduled Pairs</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-[#475569]">
              Generate the complete rotation once. Every student becomes Detective once
              and Secret Keeper once; each pair contains two different students.
            </p>
          </div>
          {selectedSession?.status === 'roster' ? (
            <button
              type="button"
              onClick={handleGenerateSchedule}
              disabled={busyAction !== null || roster.length < 2}
              className="min-h-11 rounded-xl bg-[#2563EB] px-5 py-2 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
            >
              {busyAction === 'generate-schedule' ? 'Generating...' : 'Generate Schedule'}
            </button>
          ) : null}
        </div>
        {selectedSession?.status === 'roster' && roster.length < 2 ? (
          <p className="mt-3 text-sm font-semibold text-[#B45309]">Add at least 2 students before generating the schedule.</p>
        ) : null}
        {schedulePairs.length === 0 ? (
          <p className="mt-4 text-sm text-[#64748B]">No schedule generated yet.</p>
        ) : (
          <div className="mt-5 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#E4ECF9] text-xs font-semibold text-[#64748B]">
                  <th className="py-2.5 pr-4">Round</th>
                  <th className="py-2.5 pr-4">Detective</th>
                  <th className="py-2.5 pr-4">Secret Keeper</th>
                  <th className="py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4ECF9]">
                {schedulePairs.map((pair) => (
                  <tr key={pair.id}>
                    <td className="py-3 pr-4 font-mono font-bold tabular-nums text-[#2563EB]">{pair.round_number}</td>
                    <td className="py-3 pr-4 font-semibold text-[#152238]">{roster.find((student) => student.sessionStudentId === pair.detective_student_id)?.displayName ?? '—'}</td>
                    <td className="py-3 pr-4 font-semibold text-[#152238]">{roster.find((student) => student.sessionStudentId === pair.secret_keeper_student_id)?.displayName ?? '—'}</td>
                    <td className="py-3 text-xs font-medium text-[#475569] capitalize">{pair.status.replace('_', ' ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="mt-5 border-t border-[#E4ECF9] pt-4 text-xs text-[#64748B]">
          <div className="font-semibold text-[#334155]">Session Lifecycle States</div>
          <p className="mt-1 leading-relaxed">{Object.values(SESSION_STATUS_LABELS).join(' · ')}</p>
          <div className="mt-3 font-semibold text-[#334155]">Round Lifecycle States</div>
          <p className="mt-1 leading-relaxed">{Object.values(ROUND_STATUS_LABELS).join(' · ')}</p>
        </div>
      </div>

      {currentSessionId ? <TeacherLeaderboard sessionId={currentSessionId} /> : null}
    </ScreenShell>
  );
}
