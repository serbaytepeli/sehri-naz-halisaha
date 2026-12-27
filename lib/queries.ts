import { db, must } from '@/lib/db';
import { byName, recentForm, type FormLetter, type Foot, type Position, type PublicCard, type Skill, type SkillValues } from '@/lib/cards';
import { prefsFrom, type Prefs } from '@/lib/push';
import type { AdminStatsRow, GoalRow, OwnMatchStats } from '@/lib/stats';
import { splitMatches, type Result, type RosterRow, type Status, type Team } from '@/lib/utils';

export type MatchRow = { id: number; match_date: string; status: Status; result: Result | null; match_players: { team: Team }[] };

export async function listMatches() {
  const all: MatchRow[] = must(await db().from('matches').select('id, match_date, status, result, match_players(team)'));
  return splitMatches(all);
}

export async function getMatch(id: number) {
  if (!Number.isSafeInteger(id)) return null;
  const match: (Omit<MatchRow, 'match_players'> & { roster_version: number; match_players: RosterRow[] }) | null = must(
    await db()
      .from('matches')
      .select('id, match_date, status, result, roster_version, match_players(team, player_id, players(first_name, last_name, player_cards(primary_position, jersey_number)))')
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

/* ---------- Oyuncu kartları ---------- */

type PlayerName = { id: number; first_name: string; last_name: string };
export type DirectoryEntry = PlayerName & { card: PublicCard | null };

/** Herkese açık kart satırları (player_cards_public: yalnızca etkin puanlar; kalibrasyon bilgisi yok). */
const PUBLIC_CARD = 'player_id, nickname, jersey_number, primary_position, secondary_position, preferred_foot, skills, completed';

/** Oyuncu rehberi: aktif oyuncular + kartları (iki sorgu, oyuncu başına sorgu yok). Telefon seçilmez. Türkçe alfabetik. */
export async function listDirectory(): Promise<DirectoryEntry[]> {
  const [players, cards] = await Promise.all([
    db().from('players').select('id, first_name, last_name').eq('is_active', true),
    db().from('player_cards_public').select(PUBLIC_CARD),
  ]);
  const byId = new Map((must(cards) as PublicCard[]).map((c) => [c.player_id, c]));
  return (must(players) as PlayerName[]).map((p) => ({ ...p, card: byId.get(p.id) ?? null })).sort(byName);
}

export type PlayerProfile = PlayerName & {
  card: PublicCard | null;
  stats: { played: number; wins: number; draws: number; losses: number };
  form: FormLetter[];
  /** Gol/asist toplamları (player_goal_stats: yalnızca uygun maçlardaki etkin değerler; submitted = istatistik girilen maç). */
  goals: { goals: number; assists: number; submitted: number };
};

/**
 * Oyuncu kartı sayfası: ad, herkese açık kart, istatistik (player_stats: liderlik tablosuyla aynı kural) ve son 5 maç
 * (yalnızca tamamlanmış maçlarda Mavi/Turuncu oynadığı maçlar). Sabit sayıda sorgu.
 */
export async function getPlayerProfile(id: number): Promise<PlayerProfile | null> {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const [player, card, stats, games, goals] = await Promise.all([
    db().from('players').select('id, first_name, last_name').eq('id', id).maybeSingle(),
    db().from('player_cards_public').select(PUBLIC_CARD).eq('player_id', id).maybeSingle(),
    db().from('player_stats').select('played, wins, draws, losses').eq('id', id).maybeSingle(),
    db()
      .from('match_players')
      .select('team, matches!inner(result, match_date, status)')
      .eq('player_id', id)
      .in('team', ['BLUE', 'ORANGE'])
      .eq('matches.status', 'COMPLETED'),
    db().from('player_goal_stats').select('goals, assists, submitted').eq('id', id).maybeSingle(),
  ]);
  const p = must(player) as PlayerName | null;
  if (!p) return null;
  const rows = (must(games) as { team: Team; matches: { result: Result | null; match_date: string } | { result: Result | null; match_date: string }[] }[]).map((g) => {
    const m = Array.isArray(g.matches) ? g.matches[0] : g.matches;
    return { team: g.team, result: m?.result ?? null, match_date: m?.match_date ?? '' };
  });
  const s = must(stats) as PlayerProfile['stats'] | null;
  const g = must(goals) as PlayerProfile['goals'] | null;
  return {
    ...p,
    card: (must(card) as PublicCard | null) ?? null,
    stats: s ?? { played: 0, wins: 0, draws: 0, losses: 0 },
    form: recentForm(rows),
    goals: g ?? { goals: 0, assists: 0, submitted: 0 },
  };
}

/**
 * Oyuncunun kendi kart düzenleyicisi: etkin değerler ve hangi becerilerin değiştirilemez olduğu (locked).
 * Kalibre edilmiş becerinin oyuncunun asıl değeri, admin değeri, kim ve ne zaman bilgisi istemciye gönderilmez.
 */
export type OwnCard = {
  nickname: string | null;
  jersey_number: number | null;
  primary_position: Position | null;
  secondary_position: Position | null;
  preferred_foot: Foot | null;
  version: number;
  values: SkillValues;
  locked: Skill[];
};

export async function getOwnCard(playerId: number): Promise<OwnCard> {
  // Tek SQL ifadesi (tek anlık görüntü): sürüm ile değerler her zaman aynı kayıttan gelir (0006 player_card_editor).
  // Yalnızca etkin değerler ve kilitli becerilerin listesi döner; oyuncunun kalibrasyon altındaki asıl değeri gelmez.
  const c = must(await db().rpc('player_card_editor', { p_player: playerId })) as OwnCard | null;
  return {
    nickname: c?.nickname ?? null,
    jersey_number: c?.jersey_number ?? null,
    primary_position: c?.primary_position ?? null,
    secondary_position: c?.secondary_position ?? null,
    preferred_foot: c?.preferred_foot ?? null,
    version: c?.version ?? 0,
    values: c?.values ?? {},
    locked: c?.locked ?? [],
  };
}

/** YALNIZCA ADMIN sayfası: oyuncunun değeri, admin değeri ve etkin değer (kalibrasyon). */
export type CalibrationRow = { skill: Skill; self: number | null; admin: number | null; admin_at: string | null };
export type Calibration = PlayerName & { card: PublicCard; version: number; skills: CalibrationRow[] };

export async function getCalibration(id: number): Promise<Calibration | null> {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  // Tek SQL ifadesi (tek anlık görüntü): oyuncu, herkese açık kart, sürüm ve ham değerler aynı kayıttan (0006 player_card_calibration).
  return must(await db().rpc('player_card_calibration', { p_player: id })) as Calibration | null;
}

/** Oturumdaki adminin bildirim tercihleri (satır yoksa tümü açık). */
export async function getNotificationPrefs(adminId: number): Promise<Prefs> {
  const row = must(await db().from('admin_notification_prefs').select('registrations, attendance, substitutes, roster, matches, results, cards').eq('admin_id', adminId).maybeSingle());
  return prefsFrom(row as Record<string, unknown> | null);
}

/* ---------- Maç istatistikleri (gol ve asist) ---------- */

/** Maçtaki uygun oyuncuların ETKİN gol/asist değerleri (match_stats_public; düzeltme bilgisi yok). Tek sorgu. */
export async function getMatchStats(matchId: number): Promise<Map<number, { goals: number; assists: number }>> {
  const rows = must(await db().from('match_stats_public').select('player_id, goals, assists').eq('match_id', matchId)) as { player_id: number; goals: number; assists: number }[];
  return new Map(rows.map((r) => [r.player_id, { goals: r.goals, assists: r.assists }]));
}

/**
 * Oyuncunun kendi istatistik ekranı: uygun maçları, etkin değerleri, kilitli alanları ve sürümü TEK SQL ifadesiyle
 * (tek anlık görüntü) okur (0008 player_match_stats_editor). Düzeltilmiş asıl değer ve admin bilgisi gelmez.
 */
export async function getOwnMatchStats(playerId: number, matchId?: number): Promise<OwnMatchStats[]> {
  return must(await db().rpc('player_match_stats_editor', { p_player: playerId, p_match: matchId ?? null })) as OwnMatchStats[];
}

/** YALNIZCA ADMIN: maçtaki Mavi/Turuncu oyuncuların oyuncu ve admin değerleri, sürüm (0008 match_stats_admin; tek ifade). */
export async function getMatchStatsAdmin(matchId: number): Promise<AdminStatsRow[]> {
  return must(await db().rpc('match_stats_admin', { p_match: matchId })) as AdminStatsRow[];
}

/** Gol ve asist krallığı: tüm oyuncuların toplamları (player_goal_stats; tek sorgu). */
export async function listGoalStats(): Promise<GoalRow[]> {
  return must(await db().from('player_goal_stats').select('id, first_name, last_name, played, goals, assists, submitted')) as GoalRow[];
}
