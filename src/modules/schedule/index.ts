import {ROLE_STATUS_LABELS, type RoleStatus} from '../../types';

/**
 * Schedule module boundary.
 *
 * Confirmed rules:
 * - Backend locks the roster (>= 2 students) and generates N shift-by-one pairs once.
 * - Each student plays Detective once and Secret Keeper once per cycle.
 * - Role statuses are tracked separately: Not completed, Temporarily assigned, Completed.
 */

export const ROLE_STATUS_ORDER: readonly RoleStatus[] = [
  'not_completed',
  'temporarily_assigned',
  'completed',
];

export function formatRoleStatus(status: RoleStatus): string {
  return ROLE_STATUS_LABELS[status];
}
