import { db, must } from '@/lib/db';
import { splitMatches, type Result, type Status, type Team } from '@/lib/utils';

export type MatchRow = { id: number; match_date: string; status: Status; result: Result | null; match_players: { team: Team }[] };
export type RosterRow = { team: Team; player_id: number; players: { first_name: string; last_name: string } };

export async function listMatches() {
  const all: MatchRow[] = must(await db().from('matches').select('id, match_date, status, result, match_players(team)'));
  return splitMatches(all);
}

export async function getMatch(id: number) {
  if (!Number.isSafeInteger(id)) return null;
  const match: (Omit<MatchRow, 'match_players'> & { roster_version: number; match_players: RosterRow[] }) | null = must(
    await db()
      .from('matches')
      .select('id, match_date, status, result, roster_version, match_players(team, player_id, players(first_name, last_name))')
      .eq('id', id)
      .maybeSingle(),
  );
  return match;
}

/**
 * Kadro kopyalama önizlemesi: verilen tarihten önceki en son tamamlanmış maç ve kopyalanacak (aktif, gelemeyecek olmayan) oyuncu sayıları.
 * Aynı seçim veritabanında (create_match) tekrar yapılır; id ve sürüm eşleşmezse kopyalama reddedilir.
 */
export async function getCopySource(beforeIso: string) {
  const source: { id: number; match_date: string; roster_version: number; match_players: { team: Team; player_id: number; players: { is_active: boolean } }[] } | null = must(
    await db()
      .from('matches')
      .select('id, match_date, roster_version, match_players(team, player_id, players(is_active))')
      .eq('status', 'COMPLETED')
      .lt('match_date', beforeIso)
      .order('match_date', { ascending: false })
      .limit(1)
      .maybeSingle(),
  );
  if (!source) return null;
  const copied = source.match_players.filter((r) => r.team !== 'UNAVAILABLE' && r.players.is_active);
  // Kopyalanacak oyuncular: oluşturma sırasında veritabanı bu listeyi yeniden hesaplayıp karşılaştırır.
  const players = copied.map((r) => r.player_id).sort((a, b) => a - b);
  const count = (t: Team) => copied.filter((r) => r.team === t).length;
  return { id: source.id, date: source.match_date, version: source.roster_version, players, blue: count('BLUE'), orange: count('ORANGE'), subs: count('SUBSTITUTE'), total: copied.length };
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
