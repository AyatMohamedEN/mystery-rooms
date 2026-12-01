import {getTeacherSupabase, invokeEdgeFunction} from '../../lib/supabase';
import type {
  GameSessionRecord,
  StudentRoleStatusSummary,
  StudentSessionConnectionRow,
  TeacherJoinRequestRow,
} from '../../types';

async function getTeacherAccessToken(): Promise<string> {
  const supabase = getTeacherSupabase();
  const {data} = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) {
    throw new Error('Teacher sign-in required.');
  }
  return token;
}

export async function listTeacherSessions(): Promise<GameSessionRecord[]> {
  const supabase = getTeacherSupabase();
  const {data, error} = await supabase
    .from('game_sessions')
    .select('id, teacher_id, title, status, rules_version, created_at, started_at, ended_at')
    .order('created_at', {ascending: false});

  if (error) {
    throw new Error(error.message);
  }
  return (data ?? []) as GameSessionRecord[];
}

export async function createTeacherSession(title: string): Promise<string> {
  const supabase = getTeacherSupabase();
  const {data, error} = await supabase.rpc('create_session', {p_title: title});
  if (error || !data) {
    throw new Error(error?.message ?? 'Unable to create session.');
  }
  return data as string;
}

export async function addRosterStudent(
  sessionId: string,
  displayName: string,
): Promise<string> {
  const supabase = getTeacherSupabase();
  const {data, error} = await supabase.rpc('add_session_student', {
    p_session_id: sessionId,
    p_display_name: displayName,
  });
  if (error || !data) {
    throw new Error(error?.message ?? 'Unable to add student to the Waiting List.');
  }
  return data as string;
}

export async function importRoomImagesFromDropbox(): Promise<{
  imported: number;
  already_imported: boolean;
  count: number;
}> {
  const token = await getTeacherAccessToken();
  return invokeEdgeFunction<{
    imported: number;
    already_imported: boolean;
    count: number;
  }>('room-catalog-import', {}, token);
}

export async function issueSharedSessionCode(sessionId: string): Promise<{
  access_code_id: string;
  expires_at: string;
  code: string;
}> {
  const token = await getTeacherAccessToken();
  return invokeEdgeFunction<{
    access_code_id: string;
    expires_at: string;
    code: string;
  }>('teacher-access-code', {action: 'issue', session_id: sessionId}, token);
}

export async function revokeSharedSessionCode(sessionId: string): Promise<void> {
  const supabase = getTeacherSupabase();
  const {error} = await supabase.rpc('revoke_session_access_code', {
    p_session_id: sessionId,
  });
  if (error) {
    throw new Error(error.message);
  }
}

export async function listTeacherRoleStatus(
  sessionId: string,
): Promise<StudentRoleStatusSummary[]> {
  const supabase = getTeacherSupabase();
  const {data, error} = await supabase
    .from('teacher_role_status')
    .select('session_student_id, display_name, game_role, role_status')
    .eq('session_id', sessionId)
    .order('display_name', {ascending: true});

  if (error) {
    throw new Error(error.message);
  }

  const byStudent = new Map<string, StudentRoleStatusSummary>();
  for (const row of data ?? []) {
    const existing = byStudent.get(row.session_student_id) ?? {
      sessionStudentId: row.session_student_id,
      displayName: row.display_name,
      detective: 'not_completed',
      secretKeeper: 'not_completed',
    };
    if (row.game_role === 'detective') {
      existing.detective = row.role_status;
    } else if (row.game_role === 'secret_keeper') {
      existing.secretKeeper = row.role_status;
    }
    byStudent.set(row.session_student_id, existing);
  }

  return Array.from(byStudent.values());
}

export async function listTeacherJoinRequests(
  sessionId: string,
): Promise<TeacherJoinRequestRow[]> {
  const supabase = getTeacherSupabase();
  const {data, error} = await supabase
    .from('teacher_join_requests')
    .select(
      'id, session_id, session_student_id, display_name, access_code_id, status, created_at, decided_at, expires_at, claimed_at, has_active_session',
    )
    .eq('session_id', sessionId)
    .order('created_at', {ascending: false});

  if (error) {
    throw new Error(error.message);
  }
  return (data ?? []) as TeacherJoinRequestRow[];
}

export async function listActiveStudentSessions(
  sessionId: string,
): Promise<StudentSessionConnectionRow[]> {
  const supabase = getTeacherSupabase();
  const {data, error} = await supabase
    .from('student_sessions')
    .select('id, session_id, session_student_id, issued_at, expires_at, last_seen_at, revoked_at')
    .eq('session_id', sessionId)
    .is('revoked_at', null)
    .order('issued_at', {ascending: false});

  if (error) {
    throw new Error(error.message);
  }
  return (data ?? []) as StudentSessionConnectionRow[];
}

async function cleanupRevokedStudentAuthUsers(sessionId: string): Promise<void> {
  const token = await getTeacherAccessToken().catch(() => null);
  if (!token) {
    return;
  }
  await invokeEdgeFunction(
    'teacher-session-admin',
    {action: 'cleanup_revoked_students', session_id: sessionId},
    token,
  ).catch(() => undefined);
}

export async function approveStudentJoinRequest(
  requestId: string,
  sessionId: string,
): Promise<void> {
  const supabase = getTeacherSupabase();
  const {error} = await supabase.rpc('approve_join_request', {
    p_request_id: requestId,
  });
  if (error) {
    throw new Error(error.message);
  }
  await cleanupRevokedStudentAuthUsers(sessionId);
}

export async function rejectStudentJoinRequest(requestId: string): Promise<void> {
  const supabase = getTeacherSupabase();
  const {error} = await supabase.rpc('reject_join_request', {
    p_request_id: requestId,
  });
  if (error) {
    throw new Error(error.message);
  }
}

export async function revokeActiveStudentSession(
  studentSessionId: string,
  sessionId: string,
): Promise<void> {
  const supabase = getTeacherSupabase();
  const {error} = await supabase.rpc('revoke_student_session', {
    p_student_session_id: studentSessionId,
  });
  if (error) {
    throw new Error(error.message);
  }
  await cleanupRevokedStudentAuthUsers(sessionId);
}

export async function closeTeacherSession(sessionId: string): Promise<string> {
  const supabase = getTeacherSupabase();
  const {data, error} = await supabase.rpc('close_session', {
    p_session_id: sessionId,
  });
  if (error) {
    throw new Error(error.message);
  }
  await cleanupRevokedStudentAuthUsers(sessionId);
  return (data as string) ?? 'cancelled';
}


export interface TeacherSchedulePair {
  id: string;
  cycle_id: string;
  round_number: number;
  detective_student_id: string;
  secret_keeper_student_id: string;
  status: 'pending' | 'in_progress' | 'satisfied';
}

export async function listTeacherSchedule(sessionId: string): Promise<TeacherSchedulePair[]> {
  const supabase = getTeacherSupabase();
  const {data: cycle, error: cycleError} = await supabase
    .from('rotation_cycles')
    .select('id')
    .eq('session_id', sessionId)
    .maybeSingle();

  if (cycleError) throw new Error(cycleError.message);
  if (!cycle) return [];

  const {data, error} = await supabase
    .from('cycle_pairings')
    .select('id, cycle_id, round_number, detective_student_id, secret_keeper_student_id, status')
    .eq('cycle_id', cycle.id)
    .order('round_number', {ascending: true});

  if (error) throw new Error(error.message);
  return (data ?? []) as TeacherSchedulePair[];
}

export async function buildTeacherSchedule(sessionId: string): Promise<TeacherSchedulePair[]> {
  const supabase = getTeacherSupabase();
  const {data, error} = await supabase.rpc('lock_roster_and_build_schedule', {
    p_session_id: sessionId,
  });

  if (error) throw new Error(error.message);
  return (data ?? []) as TeacherSchedulePair[];
}


export interface TeacherRoundDetails {
  id: string;
  status: 'active' | 'paused';
  question_count: number;
  secretRoom: {
    label: string;
    imageUrl: string;
  } | null;
  eliminatedRooms: string[];
}

export async function startTeacherRound(sessionId: string): Promise<string> {
  const supabase = getTeacherSupabase();
  const {data, error} = await supabase.rpc('start_round', {
    p_session_id: sessionId,
    p_request_id: crypto.randomUUID(),
  });
  if (error || !data) throw new Error(error?.message ?? 'Unable to start the next round.');
  return data as string;
}

export async function loadTeacherRoundDetails(sessionId: string): Promise<TeacherRoundDetails | null> {
  const supabase = getTeacherSupabase();
  const {data: round, error: roundError} = await supabase
    .from('rounds')
    .select('id, status, question_count')
    .eq('session_id', sessionId)
    .in('status', ['active', 'paused'])
    .order('started_at', {ascending: false})
    .limit(1)
    .maybeSingle();

  if (roundError) throw new Error(roundError.message);
  if (!round) return null;

  const {data: secret, error: secretError} = await supabase
    .from('teacher_secret_room')
    .select('label, image_key')
    .eq('session_id', sessionId)
    .eq('round_id', round.id)
    .maybeSingle();

  if (secretError) throw new Error(secretError.message);

  let secretRoom: TeacherRoundDetails['secretRoom'] = null;
  if (secret?.image_key) {
    const {data: signed, error: signedError} = await supabase.storage
      .from('room-images')
      .createSignedUrl(secret.image_key, 60 * 60);
    if (signedError) throw new Error(signedError.message);
    secretRoom = {label: secret.label, imageUrl: signed.signedUrl};
  }

  const {data: eliminations, error: eliminationError} = await supabase
    .from('eliminations')
    .select('room_id')
    .eq('round_id', round.id)
    .is('undone_at', null);
  if (eliminationError) throw new Error(eliminationError.message);

  const eliminatedIds = (eliminations ?? []).map((row) => row.room_id);
  let eliminatedRooms: string[] = [];
  if (eliminatedIds.length > 0) {
    const {data: rooms, error: roomsError} = await supabase
      .from('room_catalog')
      .select('id, label')
      .in('id', eliminatedIds)
      .order('sort_order', {ascending: true});
    if (roomsError) throw new Error(roomsError.message);
    eliminatedRooms = (rooms ?? []).map((room) => room.label);
  }

  return {
    id: round.id,
    status: round.status as 'active' | 'paused',
    question_count: round.question_count,
    secretRoom,
    eliminatedRooms,
  };
}

export async function changeTeacherQuestionCount(
  roundId: string,
  change: {delta: number} | {value: number},
): Promise<number> {
  const supabase = getTeacherSupabase();
  const {data, error} = await supabase.rpc('set_question_count', {
    p_round_id: roundId,
    p_question_count: 'value' in change ? change.value : null,
    p_delta: 'delta' in change ? change.delta : null,
  });
  if (error) throw new Error(error.message);
  return data as number;
}

export async function pauseTeacherRound(roundId: string): Promise<void> {
  const {error} = await getTeacherSupabase().rpc('pause_round', {p_round_id: roundId});
  if (error) throw new Error(error.message);
}

export async function resumeTeacherRound(roundId: string): Promise<void> {
  const {error} = await getTeacherSupabase().rpc('resume_round', {p_round_id: roundId});
  if (error) throw new Error(error.message);
}

export async function abandonTeacherRound(roundId: string): Promise<void> {
  const {error} = await getTeacherSupabase().rpc('abandon_round', {p_round_id: roundId});
  if (error) throw new Error(error.message);
}
