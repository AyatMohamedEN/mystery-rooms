/**
 * Secret Keeper module boundary.
 *
 * Confirmed rules:
 * - Requests `secret_keeper_room` only while assigned on an active or paused round.
 * - Never queries `secrets` or `room_catalog` directly.
 * - Displays safe round-ended status updates without guesses or question counts.
 */

export {SecretKeeperPage} from './SecretKeeperPage';
