/**
 * Shared domain types for Mystery Rooms (Rules version 2).
 */

export const RULES_VERSION = 2 as const;

export type SessionStatus =
  | 'roster'
  | 'scheduled'
  | 'in_round'
  | 'paused'
  | 'between_rounds'
  | 'cycle_complete'
  | 'completed'
  | 'cancelled';

export const SESSION_STATUS_LABELS: Record<SessionStatus, string> = {
  roster: 'Roster',
  scheduled: 'Scheduled',
  in_round: 'In round',
  paused: 'Paused',
  between_rounds: 'Between rounds',
  cycle_complete: 'Cycle complete',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export type RoundStatus = 'active' | 'paused' | 'completed' | 'abandoned';

export const ROUND_STATUS_LABELS: Record<RoundStatus, string> = {
  active: 'Active',
  paused: 'Paused',
  completed: 'Completed',
  abandoned: 'Abandoned',
};

export type RoleStatus = 'not_completed' | 'temporarily_assigned' | 'completed';

export const ROLE_STATUS_LABELS: Record<RoleStatus, string> = {
  not_completed: 'Not completed',
  temporarily_assigned: 'Temporarily assigned',
  completed: 'Completed',
};

export type GameRole = 'detective' | 'secret_keeper';

export const GAME_ROLE_LABELS: Record<GameRole, string> = {
  detective: 'Detective',
  secret_keeper: 'Secret Keeper',
};

export type PairingStatus = 'pending' | 'in_progress' | 'satisfied';

export type AssignmentStatus = 'active' | 'completed' | 'released';

export type RoundOutcome = 'detective_won' | 'detective_lost';

export type JoinRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'expired';

export type ClientModuleName =
  | 'session'
  | 'roster'
  | 'schedule'
  | 'teacher'
  | 'detective'
  | 'secret-keeper'
  | 'rooms'
  | 'scoring'
  | 'realtime';

export interface StudentRoleStatusSummary {
  sessionStudentId: string;
  displayName: string;
  detective: RoleStatus;
  secretKeeper: RoleStatus;
}

export interface TeacherProfile {
  id: string;
  username: string;
  display_name: string;
  created_at: string;
}

export interface GameSessionRecord {
  id: string;
  teacher_id: string;
  title: string;
  status: SessionStatus;
  rules_version: number;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
}

export interface WaitingListCandidate {
  id: string;
  display_name: string;
  has_active_session: boolean;
}

export interface TeacherJoinRequestRow {
  id: string;
  session_id: string;
  session_student_id: string;
  display_name: string;
  access_code_id: string;
  status: JoinRequestStatus;
  created_at: string;
  decided_at: string | null;
  expires_at: string;
  claimed_at: string | null;
  has_active_session: boolean;
}

export interface StudentSessionConnectionRow {
  id: string;
  session_id: string;
  session_student_id: string;
  issued_at: string;
  expires_at: string;
  last_seen_at: string;
  revoked_at: string | null;
}

export interface MyStudentSessionView {
  student_session_id: string;
  session_id: string;
  session_student_id: string;
  display_name: string;
  session_title: string;
  session_status: SessionStatus;
  expires_at: string;
  last_seen_at: string;
}

export interface StudentActiveCredential {
  accessToken: string;
  refreshToken: string;
  tokenExpiresAt: number | null;
  sessionExpiresAt: string;
  studentSessionId: string;
  sessionId: string;
  sessionStudentId: string;
  displayName: string;
}
