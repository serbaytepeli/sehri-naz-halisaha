import { db, must } from '@/lib/db';
import type { Result, Status, Team } from '@/lib/utils';

export type MatchRow = { id: number; match_date: string; status: Status; result: Result | null; match_players: { team: Team }[] };
export type RosterRow = { team: Team; player_id: number; players: { first_name: string; last_name: string } };

export async function listMatches(): Promise<{ upcoming: MatchRow | undefined; past: MatchRow[] }> {
  const all: MatchRow[] = must(
    await db().from('matches').select('id, match_date, status, result, match_players(team)').order('match_date', { ascending: false }),
  );
  // Gelecek maç: tamamlanmamış ve başlama saatinin üzerinden 3 saatten fazla geçmemiş en yakın maç.
  const cutoff = Date.now() - 3 * 60 * 60 * 1000;
  const upcoming = all.findLast((m) => m.status !== 'COMPLETED' && new Date(m.match_date).getTime() >= cutoff);
  const past = all.filter((m) => m !== upcoming && (m.status === 'COMPLETED' || new Date(m.match_date).getTime() < Date.now()));
  return { upcoming, past };
}

export async function getMatch(id: number) {
  if (!Number.isSafeInteger(id)) return null;
  const match: (Omit<MatchRow, 'match_players'> & { match_players: RosterRow[] }) | null = must(
    await db()
      .from('matches')
      .select('id, match_date, status, result, match_players(team, player_id, players(first_name, last_name))')
      .eq('id', id)
      .maybeSingle(),
  );
  return match;
}

export const fullName = (p: { first_name: string; last_name: string }) => `${p.first_name} ${p.last_name}`;

/** Takımdaki oyuncu adları, alfabetik. */
export function teamNames(rows: RosterRow[], team: Team): string[] {
  return rows
    .filter((r) => r.team === team)
    .map((r) => fullName(r.players))
    .sort((a, b) => a.localeCompare(b, 'tr'));
}

export const teamCount = (m: { match_players: { team: Team }[] }, team: Team) => m.match_players.filter((r) => r.team === team).length;
