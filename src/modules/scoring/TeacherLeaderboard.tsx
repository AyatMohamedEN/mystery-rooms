import {useCallback, useEffect, useMemo, useState} from 'react';
import {getTeacherSupabase, isSupabaseConfigured} from '../../lib/supabase';
import {loadTeacherLeaderboard, type LeaderboardEntry} from './index';

export function TeacherLeaderboard({sessionId}: {sessionId: string}) {
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!isSupabaseConfigured) {
      setEntries([]);
      setLoading(false);
      return;
    }

    setError(null);
    try {
      const rows = await loadTeacherLeaderboard(sessionId);
      setEntries(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load the leaderboard.');
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    setEntries([]);
    setLoading(true);
    refresh().catch(() => undefined);
  }, [refresh]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;

    const supabase = getTeacherSupabase();
    const channel = supabase
      .channel(`leaderboard-${sessionId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'game_events',
          filter: `session_id=eq.${sessionId}`,
        },
        (payload) => {
          const row = payload.new as {event_type?: string};
          if (row.event_type === 'round_completed') {
            refresh().catch(() => undefined);
          }
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel).catch(() => undefined);
    };
  }, [sessionId, refresh]);

  const scoreCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const entry of entries) {
      counts.set(entry.detectiveScore, (counts.get(entry.detectiveScore) ?? 0) + 1);
    }
    return counts;
  }, [entries]);

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Detective Leaderboard</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-slate-600">
            Fewer questions is better. Only completed Detective rounds count. Wins and losses count the same; Secret Keeper turns and abandoned rounds add no score.
          </p>
        </div>
        <button
          type="button"
          onClick={() => refresh().catch(() => undefined)}
          disabled={loading}
          className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 disabled:opacity-50"
        >
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      {error ? (
        <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>
      ) : loading ? (
        <p role="status" className="mt-4 text-sm text-slate-500">Loading completed Detective scores…</p>
      ) : entries.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-5 text-sm text-slate-600">
          No completed Detective rounds have been recorded yet.
        </p>
      ) : (
        <div className="mt-5 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                <th className="py-2 pr-4">Student</th>
                <th className="py-2 pr-4">Total Questions</th>
                <th className="py-2">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {entries.map((entry) => (
                <tr key={entry.sessionStudentId}>
                  <td className="py-3 pr-4 font-medium text-slate-900">{entry.displayName}</td>
                  <td className="py-3 pr-4 font-mono font-semibold tabular-nums text-slate-900">{entry.detectiveScore}</td>
                  <td className="py-3 text-xs text-slate-600">
                    {scoreCounts.get(entry.detectiveScore)! > 1 ? 'Tied' : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
