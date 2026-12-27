// Gol ve asist istatistikleri: doğrulama, sıralama ve biçimlendirme (saf fonksiyonlar, birim testli).
// Veritabanı kuralları 0008_player_match_stats.sql içindedir; buradaki sınır oradaki stats_max() ile aynı olmalıdır.
import type { Result, Team } from './utils.ts';

/** Maç başına alan başına üst sınır (gol ve asist ayrı ayrı). */
export const STAT_MAX = 30;

/**
 * Gol/asist değeri: 0..STAT_MAX tam sayı. Boş, negatif, ondalıklı, metin, NaN ve sınır dışı değerler reddedilir.
 * Yalnızca rakamlardan oluşan metin kabul edilir ("2", "02"); "2.0", "1e1", " 3", "+3" kabul edilmez.
 */
export function parseStat(v: unknown): number | null {
  if (typeof v === 'number') return Number.isInteger(v) && v >= 0 && v <= STAT_MAX ? v : null;
  if (typeof v !== 'string' || !/^\d{1,2}$/.test(v)) return null;
  const n = Number(v);
  return n <= STAT_MAX ? n : null;
}

/** Admin düzeltmesi: boş = düzeltme yok (null), aksi halde parseStat. Geçersizse 'invalid'. */
export function parseOverride(v: unknown): number | null | 'invalid' {
  if (v === null || v === undefined || v === '') return null;
  const n = parseStat(v);
  return n === null ? 'invalid' : n;
}

export const STAT_ERROR = `Gol ve asist 0 ile ${STAT_MAX} arasında tam sayı olmalıdır.`;

/** Türkçe ondalık (iki basamak): 2,25. Oynanan maç yoksa 0,00 (sıfıra bölme yok). */
export function perMatch(total: number, played: number): string {
  const v = played > 0 ? total / played : 0;
  return v.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export type GoalRow = { id: number; first_name: string; last_name: string; played: number; goals: number; assists: number; submitted: number };
export type Ranked<T> = T & { rank: number };

/**
 * Gol veya asist krallığı: yalnızca toplamı en az 1 olan oyuncular, toplama göre azalan.
 * Standart yarışma sıralaması (1, 2, 2, 4): eşit toplamlar aynı sırayı paylaşır. Eşitler kendi aralarında Türkçe
 * alfabetik (ad, soyad) gösterilir; bu sıralama paylaşılan sırayı değiştirmez.
 */
export function rankBy<T extends GoalRow>(rows: T[], key: 'goals' | 'assists'): Ranked<T>[] {
  const sorted = rows
    .filter((r) => r[key] > 0)
    .sort((a, b) => b[key] - a[key] || `${a.first_name} ${a.last_name}`.localeCompare(`${b.first_name} ${b.last_name}`, 'tr'));
  let rank = 0;
  return sorted.map((r, i) => {
    if (i === 0 || sorted[i - 1][key] !== r[key]) rank = i + 1;
    return { ...r, rank };
  });
}

/** Oyuncunun kendi istatistik satırı (player_match_stats_editor): yalnızca etkin değerler ve kilit bilgisi. */
export type OwnMatchStats = {
  match_id: number;
  match_date: string;
  team: Extract<Team, 'BLUE' | 'ORANGE'>;
  result: Result;
  submitted: boolean;
  goals: number | null;
  assists: number | null;
  goals_locked: boolean;
  assists_locked: boolean;
  version: number;
};

/** Oyuncunun takımına göre maç sonucu: Galibiyet / Mağlubiyet / Beraberlik. */
export function outcomeText(team: 'BLUE' | 'ORANGE', result: Result): string {
  return result === 'DRAW' ? 'Beraberlik' : result === team ? 'Galibiyet' : 'Mağlubiyet';
}

/** Admin ekranı satırı (match_stats_admin). */
export type AdminStatsRow = {
  player_id: number;
  first_name: string;
  last_name: string;
  team: 'BLUE' | 'ORANGE';
  player_goals: number | null;
  player_assists: number | null;
  admin_goals: number | null;
  admin_assists: number | null;
  admin_at: string | null;
  version: number;
};

export const effectiveStat = (player: number | null, admin: number | null) => admin ?? player;

const UNITS = ['', "'inde", "'sinde", "'ünde", "'ünde", "'inde", "'sında", "'sinde", "'inde", "'unda"]; // bir, iki, üç, dört, beş, altı, yedi, sekiz, dokuz
const TENS = ['', "'unda", "'sinde", "'unda", "'ında", "'sinde", "'ında", "'inde", "'inde", "'ında"]; // on, yirmi, otuz, kırk, elli, altmış, yetmiş, seksen, doksan

/** Sayıdan sonra gelen iyelik + bulunma eki: "8 maçın 6'sında", "10'unda", "20'sinde", "100'ünde", "0'ında". */
export function locativeSuffix(n: number): string {
  if (n % 10) return UNITS[n % 10];
  if (n % 100) return TENS[(n % 100) / 10];
  if (n === 0) return "'ında"; // sıfır
  if (n % 1000) return "'ünde"; // yüz
  return "'inde"; // bin
}
