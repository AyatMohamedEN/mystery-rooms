/**
 * Secret Keeper module boundary.
 *
 * Confirmed rules:
 * - Requests secret_keeper_room only while assigned on an active or paused round.
 * - Never queries secrets or room_catalog directly.
 * - Displays only the single assigned room image and safe round-ended status.
 */
export {SecretKeeperPage} from './SecretKeeperPage';
export * from './secretKeeperApi';
