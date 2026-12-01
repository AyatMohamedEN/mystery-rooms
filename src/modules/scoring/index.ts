/**
 * Scoring module boundary.
 *
 * Confirmed rules:
 * - Only the Detective earns a score, and only when a round completes.
 * - Score equals the teacher-recorded final_question_count (lower is better).
 * - Secret Keeper participation adds no points; abandoned rounds add no score.
 * - Equal totals are displayed as tied without an unapproved tie-break order.
 */

export interface LeaderboardEntryPlaceholder {
  sessionStudentId: string;
  displayName: string;
  detectiveScore: number;
}

export const SCORING_RULE_SUMMARY =
  'Fewer questions is a better result. Only completed Detective rounds contribute to the total.';
