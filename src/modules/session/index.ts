/**
 * Session module boundary.
 *
 * Confirmed rules:
 * - Owns classroom session lifecycle transitions via trusted backend operations
 *   (`create_session`, `close_session`).
 * - Session statuses: roster, scheduled, in_round, paused, between_rounds,
 *   cycle_complete, completed, cancelled.
 */

export {CreateSessionPage} from './CreateSessionPage';
export {WaitingPage} from './WaitingPage';
