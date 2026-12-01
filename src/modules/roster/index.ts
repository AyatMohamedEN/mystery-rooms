/**
 * Roster module boundary.
 *
 * Confirmed rules:
 * - Present students are added per session by display name (duplicates allowed; UUID is identity).
 * - One 8-character, 12-hour shared access code per session gates Waiting List selection.
 * - Students select their Waiting List name to submit a join/rejoin request requiring teacher approval.
 * - Roster modifications are locked once the rotation schedule is built.
 */

export interface RosterModuleBoundary {
  readonly module: 'roster';
  readonly operations: readonly [
    'add_session_student',
    'issue_session_access_code',
    'revoke_session_access_code',
    'verify_session_access_code',
    'request_session_join',
    'approve_join_request',
    'reject_join_request',
    'claim_approved_join',
    'renew_student_session',
    'revoke_student_session',
  ];
}

export const ROSTER_BOUNDARY: RosterModuleBoundary = {
  module: 'roster',
  operations: [
    'add_session_student',
    'issue_session_access_code',
    'revoke_session_access_code',
    'verify_session_access_code',
    'request_session_join',
    'approve_join_request',
    'reject_join_request',
    'claim_approved_join',
    'renew_student_session',
    'revoke_student_session',
  ],
};

export {StudentJoinPage} from './StudentJoinPage';
export * from './studentJoinApi';
