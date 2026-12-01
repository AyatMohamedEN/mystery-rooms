import {useCallback, useEffect, useMemo, useState} from 'react';
import {RefreshCw, Trophy} from 'lucide-react';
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
    <section className="rounded-2xl border border-[#D6E2F5] bg-white p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FEF3C7] text-[#D97706]">
            <Trophy className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-lg font-bold text-[#152238]">Detective Leaderboard</h2>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-[#475569]">
              Fewer questions is better. Only completed Detective rounds count. Wins and losses count the same; Secret Keeper turns and abandoned rounds add no score.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => refresh().catch(() => undefined)}
          disabled={loading}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#334155] transition-colors duration-150 hover:border-[#2563EB] hover:text-[#2563EB] disabled:opacity-50 whitespace-nowrap"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      {error ? (
        <p role="alert" className="mt-4 rounded-xl border border-[#FECDD3] bg-[#FFF1F2] p-3.5 text-sm font-semibold text-[#9F1239]">{error}</p>
      ) : loading ? (
        <p role="status" className="mt-4 text-sm text-[#64748B]">Loading completed Detective scores…</p>
      ) : entries.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFF] p-5 text-sm text-[#475569]">
          No completed Detective rounds have been recorded yet.
        </p>
      ) : (
        <div className="mt-5 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#E4ECF9] text-xs font-semibold text-[#64748B]">
                <th className="py-2.5 pr-4">Student</th>
                <th className="py-2.5 pr-4">Total Questions</th>
                <th className="py-2.5">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E4ECF9]">
              {entries.map((entry) => (
                <tr key={entry.sessionStudentId}>
                  <td className="py-3 pr-4 font-semibold text-[#152238]">{entry.displayName}</td>
                  <td className="py-3 pr-4 font-mono text-base font-bold tabular-nums text-[#2563EB]">{entry.detectiveScore}</td>
                  <td className="py-3 text-xs font-medium text-[#64748B]">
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
