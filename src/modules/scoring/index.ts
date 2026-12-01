import {getTeacherSupabase} from '../../lib/supabase';

/**
 * Scoring module boundary.
 *
 * Confirmed rules:
 * - Only the Detective earns a score, and only when a round completes.
 * - Score equals the teacher-recorded final_question_count (lower is better).
 * - Secret Keeper participation adds no points; abandoned rounds add no score.
 * - Equal totals are displayed as tied without an unapproved tie-break order.
 */

export interface LeaderboardEntry {
  sessionStudentId: string;
  displayName: string;
  detectiveScore: number;
}

export interface LeaderboardEntryPlaceholder extends LeaderboardEntry {}

export const SCORING_RULE_SUMMARY =
  'Fewer questions is a better result. Only completed Detective rounds contribute to the total.';

export async function loadTeacherLeaderboard(sessionId: string): Promise<LeaderboardEntry[]> {
  const {data, error} = await getTeacherSupabase()
    .from('leaderboard')
    .select('session_student_id, display_name, detective_score')
    .eq('session_id', sessionId)
    .order('detective_score', {ascending: true});

  if (error) throw new Error(error.message);

  return (data ?? []).map((row) => ({
    sessionStudentId: row.session_student_id,
    displayName: row.display_name,
    detectiveScore: row.detective_score,
  }));
}
