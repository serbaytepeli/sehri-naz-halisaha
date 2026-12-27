export const TZ = 'Europe/Istanbul';
/** UNAVAILABLE: gelemeyecek. Takım sınırına, yedeklere ve istatistiklere girmez. */
export type Team = 'BLUE' | 'ORANGE' | 'SUBSTITUTE' | 'UNAVAILABLE';
export type Result = 'BLUE' | 'ORANGE' | 'DRAW';
export type Status = 'SCHEDULED' | 'CANCELLED' | 'COMPLETED';
/** Kart bilgisi (isteğe bağlı): kadroda mevki simgesi ve forma numarası için. Kartı olmayan oyuncuda null. */
export type RosterCard = { primary_position: string | null; jersey_number: number | null };
export type RosterRow = {
  team: Team;
  player_id: number;
  players: { first_name: string; last_name: string; player_cards?: RosterCard | RosterCard[] | null };
};

/** 05XX..., 5XX..., +905XX..., 905XX... girişlerini 5XXXXXXXXX biçimine çevirir. */
export function normalizePhone(input: string): string | null {
  let d = input.replace(/[\s()\-.]/g, '');
  if (d.startsWith('+90')) d = d.slice(3);
  else if (d.startsWith('0090')) d = d.slice(4);
  else if (d.startsWith('90') && d.length === 12) d = d.slice(2);
  else if (d.startsWith('0')) d = d.slice(1);
  return /^5\d{9}$/.test(d) ? d : null;
}

/** Fazla boşlukları siler, Türkçe kurallarıyla "Baş Harf Büyük" yapar. */
export function normalizeName(input: string): string | null {
  const s = input.trim().replace(/\s+/g, ' ');
  if (!/^[\p{L}' .-]{1,50}$/u.test(s)) return null;
  return s
    .split(' ')
    .map((w) => w.charAt(0).toLocaleUpperCase('tr') + w.slice(1).toLocaleLowerCase('tr'))
    .join(' ');
}

export type StatRow = { id: number; first_name: string; last_name: string; played: number; wins: number; draws: number; losses: number };

export function winRate(r: StatRow): number {
  return r.played ? (r.wins / r.played) * 100 : 0;
}

/** Galibiyet > galibiyet yüzdesi > alfabetik > id. Hiç maç oynamamış oyuncular her zaman en sonda. */
export function rankPlayers(rows: StatRow[]): StatRow[] {
  const name = (r: StatRow) => `${r.first_name} ${r.last_name}`;
  return [...rows].sort(
    (a, b) =>
      Number(b.played > 0) - Number(a.played > 0) ||
      b.wins - a.wins ||
      winRate(b) - winRate(a) ||
      name(a).localeCompare(name(b), 'tr') ||
      a.id - b.id,
  );
}

/** Galibiyet yüzdesi metni; hiç maç oynamamışsa uzun çizgi. */
export function winRateText(r: StatRow): string {
  return r.played ? `%${Math.round(winRate(r))}` : '—';
}

/** Date -> İstanbul saatine göre "YYYY-MM-DDTHH:mm" (datetime-local değeri). */
export function toLocalInput(d: Date): string {
  return d.toLocaleString('sv-SE', { timeZone: TZ }).slice(0, 16).replace(' ', 'T');
}

/** İstanbul saatine göre "YYYY-MM-DDTHH:mm" -> Date. */
export function fromLocalInput(s: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) return null;
  const asUtc = new Date(`${s}:00Z`);
  if (isNaN(asUtc.getTime())) return null;
  const offset = new Date(`${toLocalInput(asUtc)}:00Z`).getTime() - asUtc.getTime();
  return new Date(asUtc.getTime() - offset);
}

/** Sıradaki çarşamba 22.00 (İstanbul), datetime-local biçiminde. */
export function nextWednesday(now = new Date()): string {
  const local = toLocalInput(now);
  const [y, m, d] = local.slice(0, 10).split('-').map(Number);
  const hour = Number(local.slice(11, 13));
  let add = (3 - new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 7) % 7;
  if (add === 0 && hour >= 22) add = 7;
  return `${new Date(Date.UTC(y, m - 1, d + add)).toISOString().slice(0, 10)}T22:00`;
}

/**
 * Maçları gruplar; her maç tam olarak bir grupta yer alır.
 * Gelecek: tamamlanmamış ve başlama saatinin üzerinden 3 saatten fazla geçmemiş maçlar (en yakını önce).
 * Geçmiş: diğer tüm maçlar (yeniden eskiye).
 */
export function splitMatches<T extends { match_date: string; status: Status }>(all: T[], now = Date.now()) {
  const time = (m: T) => new Date(m.match_date).getTime();
  const isUpcoming = (m: T) => m.status !== 'COMPLETED' && time(m) >= now - 3 * 60 * 60 * 1000;
  const upcoming = all.filter(isUpcoming).sort((a, b) => time(a) - time(b));
  const past = all.filter((m) => !isUpcoming(m)).sort((a, b) => time(b) - time(a));
  return { next: upcoming[0], later: upcoming.slice(1), past };
}

export function formatDate(d: string | Date): string {
  return new Date(d).toLocaleDateString('tr-TR', { timeZone: TZ, day: 'numeric', month: 'long', year: 'numeric', weekday: 'long' });
}

/** Maç başladı mı? (Sonuç ancak başlama saatinden sonra girilebilir; asıl kontrol veritabanında.) */
export function hasStarted(matchDate: string, now = Date.now()): boolean {
  return new Date(matchDate).getTime() <= now;
}

/** Kadro: oyuncu id -> liste ('' = kadroda değil). */
export type Roster = Record<number, Team | ''>;

/** İki kadro farklı mı? (Eksik anahtar '' sayılır.) */
export function rosterChanged(a: Roster, b: Roster): boolean {
  const ids = new Set([...Object.keys(a), ...Object.keys(b)].map(Number));
  return [...ids].some((id) => (a[id] ?? '') !== (b[id] ?? ''));
}

/**
 * Sonuç girişi neden kapalı? null = açık. Arayüz içindir; aynı kurallar veritabanında (set_result) da uygulanır.
 * saved: sunucuda kayıtlı kadro, local: ekrandaki (kaydedilmemiş olabilir) kadro.
 */
export function resultBlockReason(match: { cancelled: boolean; started: boolean }, saved: Roster, local: Roster): string | null {
  if (match.cancelled) return 'İptal edilmiş maça sonuç girilemez.';
  if (!match.started) return 'Maç başlamadan sonuç girilemez.';
  if (rosterChanged(saved, local)) return 'Kaydedilmemiş kadro değişiklikleri var. Önce kadroyu kaydedin.';
  const count = (t: Team) => Object.values(saved).filter((v) => v === t).length;
  if (count('BLUE') !== 7 || count('ORANGE') !== 7)
    return `Sonuç için kayıtlı kadroda iki takımda da 7 oyuncu olmalı (Mavi ${count('BLUE')}/7, Turuncu ${count('ORANGE')}/7).`;
  return null;
}

/** "16 Aralık 2026" (gün adı olmadan). */
export function formatDay(d: string | Date): string {
  return new Date(d).toLocaleDateString('tr-TR', { timeZone: TZ, day: 'numeric', month: 'long', year: 'numeric' });
}

export function formatWeekday(d: string | Date): string {
  return new Date(d).toLocaleDateString('tr-TR', { timeZone: TZ, weekday: 'long' });
}

export function formatTime(d: string | Date): string {
  return new Date(d).toLocaleTimeString('tr-TR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).replace(':', '.');
}

export const TEAM_TEXT: Record<Team, string> = { BLUE: 'Mavi Takım', ORANGE: 'Turuncu Takım', SUBSTITUTE: 'Yedek', UNAVAILABLE: 'Gelemeyecek' };
export const STATUS_TEXT: Record<Status, string> = { SCHEDULED: 'Planlandı', CANCELLED: 'İptal edildi', COMPLETED: 'Tamamlandı' };
export const RESULT_TEXT: Record<Result, string> = { BLUE: 'Mavi Takım Kazandı', ORANGE: 'Turuncu Takım Kazandı', DRAW: 'Beraberlik' };

/* ---------- Form girdisi doğrulama (eksik/boş/hatalı değer sessizce 0 veya false olmaz) ---------- */

/** "0", "12" gibi negatif olmayan tam sayı; eksik, boş, ondalıklı, işaretli veya çok büyük değer -> null. */
export function parseNonNegInt(v: unknown): number | null {
  if (typeof v !== 'string' || !/^(0|[1-9]\d{0,15})$/.test(v)) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : null;
}

/** "1" -> true, "0" -> false; diğer her şey (eksik dahil) -> null. */
export function parseFlag(v: unknown): boolean | null {
  return v === '1' ? true : v === '0' ? false : null;
}

/** "3,7,12" -> [3, 7, 12]; "" -> []. Pozitif ve tekrarsız olmayan veya hatalı liste -> null. */
export function parseIdList(v: unknown): number[] | null {
  if (typeof v !== 'string') return null;
  if (v === '') return [];
  const ids = v.split(',').map(parseNonNegInt);
  if (ids.some((n) => !n) || new Set(ids).size !== ids.length) return null;
  return ids as number[];
}

export const fullName = (p: { first_name: string; last_name: string }) => `${p.first_name} ${p.last_name}`;

export type RosterPlayer = { id: number; name: string; position: string | null; jersey: number | null };

/** Takımdaki oyuncular (ad, kart varsa mevki ve forma no), Türkçe alfabetik. */
export function teamPlayers(rows: RosterRow[], team: Team): RosterPlayer[] {
  return rows
    .filter((r) => r.team === team)
    .map((r) => {
      const c = Array.isArray(r.players.player_cards) ? r.players.player_cards[0] : r.players.player_cards;
      return { id: r.player_id, name: fullName(r.players), position: c?.primary_position ?? null, jersey: c?.jersey_number ?? null };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'tr') || a.id - b.id);
}

/** Takımdaki oyuncu adları, alfabetik; kalecilerin yanında 🧤 (WhatsApp mesajlarında da kullanılır). Puan yazılmaz. */
export function teamNames(rows: RosterRow[], team: Team): string[] {
  return teamPlayers(rows, team).map((p) => (p.position === 'GK' ? `${p.name} 🧤` : p.name));
}

export const teamCount = (m: { match_players: { team: Team }[] }, team: Team) => m.match_players.filter((r) => r.team === team).length;
