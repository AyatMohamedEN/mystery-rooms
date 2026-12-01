/**
 * Realtime module boundary.
 *
 * Confirmed rules:
 * - Realtime notifies clients only about rows their credential is already authorized to read.
 * - Teacher subscriptions observe session events and active student connection changes.
 * - Student subscriptions require calling studentSupabase.realtime.setAuth(accessToken)
 *   and immediately drop access on student_sessions revocation or session closure.
 */

export type RealtimeAudience =
  | 'teacher'
  | 'detective'
  | 'secret_keeper'
  | 'waiting_student';

export interface RealtimeBoundaryContract {
  readonly module: 'realtime';
  readonly status: 'phase_3_active';
}

export const REALTIME_BOUNDARY: RealtimeBoundaryContract = {
  module: 'realtime',
  status: 'phase_3_active',
};
