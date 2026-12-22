// WhatsApp paylaşım mesajları. Saf fonksiyonlar: aynı girdi her zaman aynı metni üretir (test edilebilir).
// Mesaj yalnızca https://wa.me/?text=... bağlantısıyla WhatsApp'a aktarılır; grubu seçip gönderen kullanıcıdır.
// Telefon numarası veya başka kişisel veri bu fonksiyonlara hiç verilmez.
import { formatTime, fullName, hasStarted, teamCount, teamNames, TZ, type Result, type RosterRow, type Status, type Team } from './utils.ts';

export const APP_NAME = 'Şehri Naz Halısaha Grubu';
/** Paylaşılan bağlantılar her zaman canlı alan adını gösterir (localhost veya önizleme adresi değil). */
export const SITE_URL = 'https://sehri-naz-halisaha.vercel.app';

const HEADER = APP_NAME.toLocaleUpperCase('tr'); // ŞEHRİ NAZ HALISAHA GRUBU

export const matchUrl = (id: number) => `${SITE_URL}/mac/${id}`;

/** Mesajın tamamı tek seferde kodlanır (Türkçe karakterler, emojiler ve satır sonları korunur). */
export const whatsappUrl = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;

/**
 * Oyuncu adı düz metin olarak kullanılır: satır sonu/kontrol karakterleri boşluğa çevrilir,
 * WhatsApp biçimlendirme karakterleri (* _ ~ `) ve yön/görünmez karakterler silinir.
 */
export function plainName(name: string): string {
  return name
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
    .replace(/[*_~`\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

/** "23 Aralık Çarşamba" ve "22.00" (İstanbul saati). */
function when(date: string | Date): string {
  const d = new Date(date);
  const day = d.toLocaleDateString('tr-TR', { timeZone: TZ, day: 'numeric', month: 'long' });
  const weekday = d.toLocaleDateString('tr-TR', { timeZone: TZ, weekday: 'long' });
  return `📅 ${day} ${weekday}\n🕙 ${formatTime(d)}`;
}

const TEAM_NAME = { BLUE: 'Mavi', ORANGE: 'Turuncu' } as const;

/** Oyuncu "Bu maça gelemeyeceğim" dediğinde. from: oyuncunun bildirimden önceki listesi. */
export function attendanceMessage(m: { id: number; date: string; name: string; from: Team; blue: number; orange: number }): string {
  const lines = [
    `⚠️ ${HEADER}`,
    'Katılım Güncellemesi',
    `👤 ${plainName(m.name)}, bu maça katılamayacağını bildirdi.`,
    when(m.date),
    `🔵 Mavi Takım: ${m.blue}/7`,
    `🟠 Turuncu Takım: ${m.orange}/7`,
  ];
  // Boş yer yalnızca oyuncu bir takımdan ayrıldıysa yazılır (yedekten ayrılan oyuncu takımda boşluk yaratmaz).
  if (m.from === 'BLUE' || m.from === 'ORANGE') {
    const free = 7 - (m.from === 'BLUE' ? m.blue : m.orange);
    if (free > 0) lines.push(`${TEAM_NAME[m.from]} takımda ${free} kişilik boş yer var.`);
  }
  lines.push('', 'Güncel kadroları görüntüle:', matchUrl(m.id));
  return lines.join('\n');
}

/** Her iki takım 7/7 olduğunda kadro duyurusu. Gelemeyecekler mesaja girmez; yedek yoksa bölüm yazılmaz. */
export function rosterMessage(m: { id: number; date: string; blue: string[]; orange: string[]; subs: string[] }): string {
  const numbered = (names: string[]) => names.map((n, i) => `${i + 1}. ${plainName(n)}`).join('\n');
  const parts = [
    `⚽ ${HEADER}\nKADROLAR HAZIR!\n${when(m.date)}`,
    `🔵 MAVİ TAKIM (${m.blue.length}/7)\n${numbered(m.blue)}`,
    `🟠 TURUNCU TAKIM (${m.orange.length}/7)\n${numbered(m.orange)}`,
  ];
  if (m.subs.length) parts.push(`👥 YEDEKLER\n${m.subs.map((n) => `- ${plainName(n)}`).join('\n')}`);
  parts.push(`Güncel kadroları görüntüle:\n${matchUrl(m.id)}`);
  return parts.join('\n\n');
}

/**
 * En az bir takım eksikse: kısa eksik oyuncu duyurusu (isim listesi yok).
 * blue/orange: kayıtlı takım sayıları (yedek ve gelemeyecekler dahil değil).
 */
export function missingMessage(m: { id: number; date: string; blue: number; orange: number }): string {
  const missing = (n: number) => Math.max(0, 7 - n);
  const line = (n: number) => (missing(n) ? `${missing(n)} kişilik boş yer var.` : '✅ Kadro tamamlandı.');
  // Türkçede sayıdan sonra isim tekil kalır: "1 oyuncuya", "3 oyuncuya".
  const total = missing(m.blue) + missing(m.orange);
  return [
    `⚽ ${HEADER}\n📢 EKSİK OYUNCU DUYURUSU\n${when(m.date)}`,
    `🔵 Mavi Takım: ${m.blue}/7\n${line(m.blue)}\n🟠 Turuncu Takım: ${m.orange}/7\n${line(m.orange)}`,
    `⚠️ Toplam ${total} oyuncuya daha ihtiyacımız var.\nKatılmak isteyenler gruptan iletişime geçebilir.`,
    `Güncel kadroları görüntüle:\n${matchUrl(m.id)}`,
  ].join('\n\n');
}

/** Sonuç girildiğinde veya düzeltildiğinde. Skor yoktur; yalnızca kazanan veya beraberlik. */
export function resultMessage(m: { id: number; date: string; result: Result }): string {
  const body =
    m.result === 'DRAW'
      ? `🤝 ${HEADER}\nMAÇ SONUCU\n${when(m.date)}\nMaç beraberlikle sonuçlandı.\nHer iki takımın da ayağına sağlık!`
      : `🏆 ${HEADER}\nMAÇ SONUCU\n${when(m.date)}\n${m.result === 'BLUE' ? '🔵' : '🟠'} ${TEAM_NAME[m.result]} Takım kazandı!\nTebrikler ${TEAM_NAME[m.result]} Takım! 👏`;
  return `${body}\n\nMaç detaylarını görüntüle:\n${matchUrl(m.id)}`;
}

/* ---------- Paylaşım kararları: işlemden hemen sonra okunan kayıtlı maçtan ---------- */

/**
 * key: mesajın dayandığı kayıt (kadro sürümü veya sonuç). İstemci mesajı yalnızca sayfadaki güncel kayıt
 * aynıysa gösterir (canShare); başka bir değişiklikten sonra eski mesaj paylaşılmaz.
 */
export type Share = { text: string; key: string };
export type SavedMatch = { id: number; match_date: string; status: Status; result: Result | null; roster_version: number; match_players: RosterRow[] };

export const canShare = (share: Share | undefined, currentKey: string | undefined) =>
  !!share && currentKey !== undefined && share.key === currentKey;

/** Oyuncu gelemeyeceğini bildirdi. before: bildirimden önceki listesi; zaten gelemeyecek idiyse yeni olay yoktur. */
export function attendanceShare(m: SavedMatch, playerId: number, before: Team | null): Share | null {
  const me = m.match_players.find((r) => r.player_id === playerId);
  if (!before || before === 'UNAVAILABLE' || me?.team !== 'UNAVAILABLE') return null;
  const text = attendanceMessage({
    id: m.id,
    date: m.match_date,
    name: fullName(me.players),
    from: before,
    blue: teamCount(m, 'BLUE'),
    orange: teamCount(m, 'ORANGE'),
  });
  return { key: String(m.roster_version), text };
}

/**
 * Admin kadro paylaşımı: planlanmış ve başlamamış maçın kayıtlı kadrosu (boş kadro dahil).
 * İki takım 7/7 ise "KADROLAR HAZIR!" (isimlerle), değilse kısa eksik oyuncu duyurusu. Gelemeyecekler hiç yazılmaz.
 */
export function rosterShare(m: SavedMatch, now = Date.now()): Share | null {
  if (m.status !== 'SCHEDULED' || hasStarted(m.match_date, now)) return null;
  const key = String(m.roster_version);
  const [blue, orange] = [teamCount(m, 'BLUE'), teamCount(m, 'ORANGE')];
  if (blue !== 7 || orange !== 7) return { key, text: missingMessage({ id: m.id, date: m.match_date, blue, orange }) };
  const names = (t: Team) => teamNames(m.match_players, t);
  return { key, text: rosterMessage({ id: m.id, date: m.match_date, blue: names('BLUE'), orange: names('ORANGE'), subs: names('SUBSTITUTE') }) };
}

/** Kayıtlı sonuç (tamamlanmış maç). İptal edilmiş veya sonucu olmayan maç için paylaşım yok. */
export function resultShare(m: SavedMatch): Share | null {
  if (m.status !== 'COMPLETED' || !m.result) return null;
  return { key: m.result, text: resultMessage({ id: m.id, date: m.match_date, result: m.result }) };
}
