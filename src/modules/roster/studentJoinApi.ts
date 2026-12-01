import {invokeEdgeFunction, setStudentAccessToken} from '../../lib/supabase';
import type {
  JoinRequestStatus,
  StudentActiveCredential,
  WaitingListCandidate,
} from '../../types';

export const SHARED_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const SHARED_CODE_LENGTH = 8;

export interface VerifyCodeResult {
  session_id: string;
  session_title: string;
  waiting_list: WaitingListCandidate[];
}

export interface RequestJoinResult {
  request_id: string;
  session_id: string;
  expires_at: string;
  claim_secret: string;
}

export interface PollJoinStatusResult {
  status: JoinRequestStatus;
  session_id: string;
  expires_at: string;
}

export interface CredentialSyncOptions {
  shouldApply?: () => boolean;
}

interface EdgeSessionPayload {
  session: {
    access_token: string;
    refresh_token: string;
    expires_at?: number;
  };
  student_session_id: string;
  session_id: string;
  session_student_id: string;
  display_name?: string;
  session_expires_at: string;
}

export function sanitizeSharedCodeInput(raw: string): string {
  return raw.toUpperCase().replace(/[^23456789ABCDEFGHJKLMNPQRSTUVWXYZ]/g, '').slice(0, SHARED_CODE_LENGTH);
}

export async function verifySharedSessionCode(code: string): Promise<VerifyCodeResult> {
  return invokeEdgeFunction<VerifyCodeResult>('student-join-flow', {
    action: 'verify_code',
    code: code.trim().toUpperCase(),
  });
}

export async function submitStudentJoinRequest(
  code: string,
  sessionStudentId: string,
): Promise<RequestJoinResult> {
  return invokeEdgeFunction<RequestJoinResult>('student-join-flow', {
    action: 'request_join',
    code: code.trim().toUpperCase(),
    session_student_id: sessionStudentId,
  });
}

export async function pollStudentJoinStatus(
  requestId: string,
  claimSecret: string,
): Promise<PollJoinStatusResult> {
  return invokeEdgeFunction<PollJoinStatusResult>('student-join-flow', {
    action: 'poll_status',
    request_id: requestId,
    claim_secret: claimSecret,
  });
}

export async function claimApprovedStudentJoin(
  requestId: string,
  claimSecret: string,
  options?: CredentialSyncOptions,
): Promise<StudentActiveCredential> {
  const payload = await invokeEdgeFunction<EdgeSessionPayload>('student-claim-join', {
    request_id: requestId,
    claim_secret: claimSecret,
  });

  if (!payload.session?.access_token || !payload.session?.refresh_token) {
    throw new Error('The approved student session did not include valid session credentials.');
  }
  if (!options?.shouldApply || options.shouldApply()) {
    await setStudentAccessToken(payload.session.access_token);
  }

  return {
    accessToken: payload.session.access_token,
    refreshToken: payload.session.refresh_token,
    tokenExpiresAt: payload.session.expires_at ?? null,
    sessionExpiresAt: payload.session_expires_at,
    studentSessionId: payload.student_session_id,
    sessionId: payload.session_id,
    sessionStudentId: payload.session_student_id,
    displayName: payload.display_name ?? 'Student',
  };
}

export async function renewStudentSessionCredential(
  current: StudentActiveCredential,
  options?: CredentialSyncOptions,
): Promise<StudentActiveCredential> {
  const payload = await invokeEdgeFunction<EdgeSessionPayload>(
    'student-session-renew',
    {refresh_token: current.refreshToken},
    current.accessToken,
  );

  if (!payload.session?.access_token || !payload.session?.refresh_token) {
    throw new Error('The renewed student session did not include valid session credentials.');
  }
  if (!options?.shouldApply || options.shouldApply()) {
    await setStudentAccessToken(payload.session.access_token);
  }

  return {
    accessToken: payload.session.access_token,
    refreshToken: payload.session.refresh_token,
    tokenExpiresAt: payload.session.expires_at ?? null,
    sessionExpiresAt: payload.session_expires_at,
    studentSessionId: payload.student_session_id,
    sessionId: payload.session_id,
    sessionStudentId: payload.session_student_id,
    displayName: current.displayName,
  };
}
