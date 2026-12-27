// Admin Web Push bildirimleri: saf fonksiyonlar (metin, olay kararı, doğrulama, gönderim döngüsü).
// web-push, veritabanı ve Next.js bağımlılıkları lib/notify.ts içindedir; burası doğrudan test edilir.
// Bildirim içeriğinde telefon numarası, şifre, belirteç veya anahtar bulunmaz; yalnızca oyuncu adı ve takım sayıları.
import { plainName } from './share.ts';
import { POSITION_TEXT, type Position } from './cards.ts';
import { formatTime, TZ, type Result, type Status, type Team } from './utils.ts';

export const PUSH_TITLE = 'Şehri Naz Halısaha';
const MAX = 7;

/* ---------- Kategoriler ve admin tercihleri ---------- */

/** Admin bildirim kategorileri (admin_notification_prefs sütunları). */
export const CATEGORIES = ['registrations', 'attendance', 'substitutes', 'roster', 'matches', 'results', 'cards'] as const;
export type Category = (typeof CATEGORIES)[number];
export const CATEGORY_TEXT: Record<Category, string> = {
  registrations: 'Yeni oyuncu kayıtları',
  attendance: 'Oyuncu katılım değişiklikleri',
  substitutes: 'Yedek liste hareketleri',
  roster: 'Kadro eksilmesi ve tamamlanması',
  matches: 'Maç oluşturma ve iptal',
  results: 'Maç sonuçları',
  cards: 'Oyuncu kartı oluşturma',
};
export type Prefs = Record<Category, boolean>;
/** Tercih kaydı olmayan admin için: tüm kategoriler açık. */
export const DEFAULT_PREFS: Prefs = Object.fromEntries(CATEGORIES.map((c) => [c, true])) as Prefs;

/** Veritabanı satırından tercih (bilinmeyen/eksik alan → açık). */
export function prefsFrom(row: Partial<Record<string, unknown>> | null | undefined): Prefs {
  return Object.fromEntries(CATEGORIES.map((c) => [c, row?.[c] !== false])) as Prefs;
}

/* ---------- Bildirim taslağı: bir iş işlemi = tek taslak = her admine en fazla tek bildirim ---------- */

/**
 * Bir işlemin bildirim parçaları (kategori başına). Her admin için yalnızca açık kategoriler birleştirilir:
 * ilk açık parçanın başlığı (lead) ve ayrıntısı (detail), sonraki açık parçaların ek satırları (extra), en sonda ilk
 * parçanın alt satırı (footer). Aynı satır iki kez yazılmaz. Hiç açık kategori yoksa o admine bildirim gönderilmez.
 */
export type Part = { cat: Category; lead: string; detail?: string[]; extra?: string[]; footer?: string[] };
export type Draft = { url: string; tag: string; parts: Part[] };
export type PushPayload = { title: string; body: string; url: string; tag: string };

export function compose(d: Draft | null, prefs: Prefs): PushPayload | null {
  const on = d?.parts.filter((p) => prefs[p.cat]) ?? [];
  if (!d || !on.length) return null;
  const [first, ...rest] = on;
  const lines = [first.lead, ...(first.detail ?? []), ...rest.flatMap((p) => p.extra ?? []), ...(first.footer ?? [])];
  return { title: PUSH_TITLE, body: [...new Set(lines)].join('\n'), url: d.url, tag: d.tag };
}

/* ---------- Kadro durumu ---------- */

/** İşlemden önce/sonra aynı veritabanı işleminde okunan kayıtlı kadro durumu (roster_state). */
export type Snapshot = { blue: number; orange: number; subs: number; version: number; status: Status; upcoming: boolean; date: string };
export type Move = { name: string; from: Team | null; to: Team | null };
export type RosterSave = { before: Snapshot | null; after: Snapshot | null; moves: Move[]; completed_before: boolean };
export type AttendanceChange = { before: Snapshot | null; after: Snapshot | null; team: Team; from: Team | null; name: string | null };

const complete = (s: Snapshot) => s.blue >= MAX && s.orange >= MAX;
const missing = (s: Snapshot) => Math.max(0, MAX - s.blue) + Math.max(0, MAX - s.orange);
/** Kadro ve katılım olayları yalnızca planlanmış ve henüz başlamamış maç için (iptal, tamamlanmış, başlamış maç hariç). */
const live = (s: Snapshot | null): s is Snapshot => !!s && s.status === 'SCHEDULED' && s.upcoming;
const counts = (s: Snapshot) => `🔵 Mavi ${s.blue}/7 · 🟠 Turuncu ${s.orange}/7`;
const subsTotal = (s: Snapshot) => `👥 Toplam yedek sayısı: ${s.subs}`;
const need = (s: Snapshot) => `⚠️ ${missing(s)} oyuncuya ihtiyaç var.`;
const ACTIVE = (t: Team | null) => t === 'BLUE' || t === 'ORANGE';
export const day = (d: string) => {
  const date = new Date(d);
  const dm = date.toLocaleDateString('tr-TR', { timeZone: TZ, day: 'numeric', month: 'long' });
  return `📅 ${dm} ${date.toLocaleDateString('tr-TR', { timeZone: TZ, weekday: 'long' })}, ${formatTime(date)}`;
};
/** Aynı kayıt (maç + kadro sürümü) için aynı etiket: cihaz ve push servisi aynı olayın kopyasını yenisiyle değiştirir. */
const matchDraft = (matchId: number, s: Snapshot, parts: (Part | null)[]): Draft | null => {
  const list = parts.filter((p): p is Part => p !== null);
  return list.length ? { url: `/mac/${matchId}`, tag: `mac-${matchId}-v${s.version}`, parts: list } : null;
};

/**
 * Kadro durumu olayı (yalnızca kayıtlı Mavi/Turuncu sayılarından; yedek ve gelemeyecekler kapasiteye sayılmaz):
 * eksik → 7+7: Kadrolar tamamlandı (daha önce 7+7 olmuşsa "yeniden"); 7+7 → eksik: Kadroda eksiklik oluştu;
 * eksik → daha eksik: Kadroda eksiklik arttı. Sayılar değişmeyen takım değişimi veya eksikken oyuncu eklenmesi olay değildir.
 */
export function rosterStatusPart(before: Snapshot | null, after: Snapshot | null, completedBefore: boolean): Part | null {
  if (!before || !live(after)) return null;
  const was = complete(before);
  const now = complete(after);
  if (!was && now) {
    const lead = completedBefore ? '✅ Kadrolar yeniden tamamlandı!' : '✅ Kadrolar tamamlandı!';
    return { cat: 'roster', lead, detail: [counts(after), `👥 Yedek sayısı: ${after.subs}`, day(after.date)], extra: [lead, counts(after), `👥 Yedek sayısı: ${after.subs}`] };
  }
  if (was && !now) return { cat: 'roster', lead: '⚠️ Kadroda eksiklik oluştu!', detail: [counts(after), `${missing(after)} oyuncuya ihtiyaç var.`], extra: [need(after)] };
  if (!was && !now && missing(after) > missing(before))
    return { cat: 'roster', lead: '⚠️ Kadroda eksiklik arttı.', detail: [counts(after), `Toplam ${missing(after)} oyuncuya ihtiyaç var.`], extra: [need(after)] };
  return null;
}

/**
 * Oyuncunun kendi katılım bildirimi (gerçek, kayıtlı liste değişikliği; tekrar gönderimde olay yok). Tek bildirim:
 * "gelemeyeceğim" + eksiklik; "tekrar gelebilirim" + yedek listesine ekleme. Yedek listesi mesajı kayıtlı sonuca göre yazılır.
 */
export function attendancePush(matchId: number, c: AttendanceChange): Draft | null {
  if (!c.name || !c.from || c.team === c.from || !live(c.after)) return null;
  const n = plainName(c.name);
  const after = c.after;
  const status = rosterStatusPart(c.before, after, false);
  if (c.team === 'UNAVAILABLE') {
    const detail = [counts(after), ...(c.from === 'SUBSTITUTE' ? [subsTotal(after)] : []), ...(complete(after) ? [] : [need(after)])];
    const left: Part | null = c.from === 'SUBSTITUTE' ? { cat: 'substitutes', lead: `↩️ ${n} yedek listeden ayrıldı.`, detail: [subsTotal(after)] } : null;
    return matchDraft(matchId, after, [{ cat: 'attendance', lead: `❌ ${n} gelemeyeceğini bildirdi.`, detail }, status, left]);
  }
  if (c.from === 'UNAVAILABLE') {
    const joined = c.team === 'SUBSTITUTE';
    const detail = joined ? ['Yedek listesine eklendi.', subsTotal(after)] : [counts(after)];
    const sub: Part | null = joined ? { cat: 'substitutes', lead: `🪑 ${n} yedek listeye katıldı.`, detail: [subsTotal(after)] } : null;
    return matchDraft(matchId, after, [{ cat: 'attendance', lead: `✅ ${n} tekrar gelebileceğini bildirdi.`, detail }, sub, status]);
  }
  return null;
}

/** Tek oyuncunun yedek listesi hareketi (admin kaydında tek değişiklik). */
function singleSubstituteMove(m: Move, after: Snapshot): Part | null {
  const n = plainName(m.name);
  if (m.to === 'SUBSTITUTE' && ACTIVE(m.from)) return { cat: 'substitutes', lead: `🔄 ${n} yedek listeye geçti.`, detail: [counts(after)] };
  if (m.to === 'SUBSTITUTE') return { cat: 'substitutes', lead: `🪑 ${n} yedek listeye katıldı.`, detail: [subsTotal(after)] };
  if (m.from === 'SUBSTITUTE' && ACTIVE(m.to))
    return { cat: 'substitutes', lead: `✅ ${n} yedekten ${m.to === 'BLUE' ? 'Mavi' : 'Turuncu'} Takım'a geçti.`, detail: [counts(after)] };
  if (m.from === 'SUBSTITUTE') return { cat: 'substitutes', lead: `↩️ ${n} yedek listeden ayrıldı.`, detail: [subsTotal(after)] };
  return null;
}

/** Admin kadro kaydının özeti (tek tek oyuncu bildirimi yerine tek satırlık sayılar). */
export function moveSummary(moves: Move[]): string[] {
  const count = (f: (m: Move) => boolean) => moves.filter(f).length;
  const lines: [number, string][] = [
    [count((m) => ACTIVE(m.to) && !ACTIVE(m.from)), 'oyuncu kadroya eklendi.'],
    [count((m) => ACTIVE(m.to) && ACTIVE(m.from)), 'oyuncu takım değiştirdi.'],
    [count((m) => m.to === 'SUBSTITUTE'), 'oyuncu yedek listeye geçti.'],
    [count((m) => m.to === 'UNAVAILABLE'), 'oyuncu gelemeyecek olarak işaretlendi.'],
    [count((m) => m.to === null), 'oyuncu kadrodan çıkarıldı.'],
  ];
  return lines.filter(([n]) => n > 0).map(([n, t]) => `${n} ${t}`);
}

/**
 * Admin kadro kaydı: kaç oyuncu değişirse değişsin tek bildirim. Yedek listesi hareketi varsa: tek değişiklikte ilgili
 * olay metni, birden fazlasında "Maç kadrosu güncellendi" özeti. Kadro durumu olayı (tamamlandı/eksildi) aynı bildirime
 * eklenir. Yalnızca takım değişimi veya durumu değiştirmeyen ekleme/çıkarma bildirim üretmez.
 */
export function rosterSavePush(matchId: number, c: RosterSave): Draft | null {
  if (!c.before || !live(c.after)) return null;
  const after = c.after;
  const status = rosterStatusPart(c.before, after, c.completed_before);
  const subMoves = c.moves.filter((m) => m.from === 'SUBSTITUTE' || m.to === 'SUBSTITUTE');
  let subs: Part | null = null;
  if (c.moves.length === 1 && subMoves.length === 1) subs = singleSubstituteMove(c.moves[0], after);
  else if (subMoves.length)
    subs = { cat: 'substitutes', lead: '📋 Maç kadrosu güncellendi.', detail: [...moveSummary(c.moves), counts(after), subsTotal(after)] };
  return matchDraft(matchId, after, [subs, status]);
}

/** Yeni maç (gelecek tarihli, planlanmış). Önceki 7+7 kadro kopyalandıysa tek bildirimde "Kadrolar tamamlandı". */
export function matchCreatedPush(matchId: number, after: Snapshot | null): Draft | null {
  if (!live(after)) return null;
  const created: Part = { cat: 'matches', lead: '⚽ Yeni maç oluşturuldu!', detail: [day(after.date)], footer: ['Kadroları görüntülemek için dokun.'] };
  const empty = { ...after, blue: 0, orange: 0 };
  return matchDraft(matchId, after, [created, rosterStatusPart(empty, after, false)]);
}

/** Maç iptal edildi (yalnızca gerçek durum geçişinde; tekrar istek değişiklik yapmaz). */
export const matchCancelledPush = (matchId: number, date: string): Draft => ({
  url: `/mac/${matchId}`,
  tag: `iptal-${matchId}`,
  parts: [{ cat: 'matches', lead: '🚫 Maç iptal edildi.', detail: [day(date)] }],
});

const RESULT_LINE: Record<Result, string> = { BLUE: 'Mavi Takım', ORANGE: 'Turuncu Takım', DRAW: 'Beraberlik' };

/** Sonuç girildi veya gerçekten değişti (aynı sonucun tekrar kaydı bildirim üretmez). Skor uydurulmaz. */
export function resultPush(matchId: number, c: { before: Result | null; after: Result; date: string }): Draft | null {
  if (c.before === c.after) return null;
  const lead = c.before === null ? '🏆 Maç sonucu açıklandı!' : '📝 Maç sonucu güncellendi.';
  const text =
    c.before === null
      ? c.after === 'DRAW' ? 'Maç berabere bitti.' : `Kazanan: ${RESULT_LINE[c.after]}`
      : c.after === 'DRAW' ? 'Yeni sonuç: Beraberlik.' : `Yeni sonuç: ${RESULT_LINE[c.after]} kazandı.`;
  return { url: `/mac/${matchId}`, tag: `sonuc-${matchId}-${c.after}`, parts: [{ cat: 'results', lead, detail: [text, day(c.date)] }] };
}

/** Gerçekten yeni oyuncu kaydı (mevcut oyuncunun girişi veya tekrar kayıt denemesi değil). Telefon yoktur. */
export function registrationPush(r: { id: number; created: boolean; name: string; total: number }): Draft | null {
  if (!r.created) return null;
  return {
    url: `/oyuncular/${r.id}`,
    tag: `kayit-${r.id}`,
    parts: [{ cat: 'registrations', lead: `👋 ${plainName(r.name)} aramıza katıldı.`, detail: [`Toplam kayıtlı oyuncu sayısı: ${r.total}`] }],
  };
}

/** Kart İLK kez tamamlandı (sonraki güncellemeler, lakap/numara değişikliği ve kalibrasyon bildirim üretmez). */
export function cardCreatedPush(playerId: number, r: { created: boolean; name: string; primary: Position; jersey: number | null }): Draft | null {
  if (!r.created) return null;
  const detail = [`Mevki: ${POSITION_TEXT[r.primary]}`, ...(r.jersey ? [`Forma No: ${r.jersey}`] : [])];
  return { url: `/oyuncular/${playerId}`, tag: `kart-${playerId}`, parts: [{ cat: 'cards', lead: `⚽ ${plainName(r.name)} oyuncu kartını oluşturdu.`, detail }] };
}

/** Alıcı satırı: aktif adminin bir cihazı ve o adminin kategori tercihleri. */
export type RecipientRow = StoredSubscription & { admin_id: number; prefs: Prefs };

/**
 * Gönderim planı: her admin için tercihlerine göre TEK bildirim metni oluşturulur ve o adminin tüm cihazlarına gönderilir.
 * Hiç açık kategorisi olmayan admine gönderim yapılmaz (aboneliği silinmez).
 */
export function planDelivery(d: Draft | null, rows: RecipientRow[]): { payload: PushPayload; subs: StoredSubscription[] }[] {
  const byAdmin = new Map<number, RecipientRow[]>();
  for (const r of rows) byAdmin.set(r.admin_id, [...(byAdmin.get(r.admin_id) ?? []), r]);
  const plan: { payload: PushPayload; subs: StoredSubscription[] }[] = [];
  for (const list of byAdmin.values()) {
    const payload = compose(d, list[0].prefs);
    if (payload) plan.push({ payload, subs: list.map(({ id, endpoint, p256dh, auth }) => ({ id, endpoint, p256dh, auth })) });
  }
  return plan;
}

export const testPush = (): PushPayload => ({
  title: PUSH_TITLE,
  body: '✅ Test bildirimi başarılı! Şehri Naz Halısaha bildirimleri etkin.',
  url: '/admin',
  tag: 'test',
});

/* ---------- Doğrulama ---------- */

const B64URL = /^[A-Za-z0-9_-]+$/;
const b64len = (s: string) => Math.floor((s.length * 3) / 4);

/**
 * Yalnızca bilinen tarayıcı push servislerine (https, standart port) istek atılır: istemcinin verdiği adres sunucunun
 * iç ağa veya rastgele sitelere istek atmasına (SSRF) kullanılamaz.
 * Chrome/Android: FCM; Safari/iOS: Apple; Firefox: Mozilla; Edge: Windows (WNS).
 */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^(?:[a-z0-9-]+\.)*push\.apple\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/];

export function validEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string' || endpoint.length > 1024) return false;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  return url.protocol === 'https:' && url.port === '' && !url.username && !url.password && PUSH_HOSTS.some((h) => h.test(url.hostname));
}

export type Subscription = { endpoint: string; p256dh: string; auth: string };

/** PushSubscription.toJSON() çıktısı: p256dh 65 baytlık P-256 açık anahtar, auth 16 bayt (base64url). */
export function parseSubscription(input: unknown): Subscription | null {
  if (!input || typeof input !== 'object') return null;
  const { endpoint, keys } = input as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const clean = (v: unknown) => (typeof v === 'string' ? v.replace(/=+$/, '') : '');
  const p256dh = clean(keys?.p256dh);
  const auth = clean(keys?.auth);
  if (!validEndpoint(endpoint) || !B64URL.test(p256dh) || !B64URL.test(auth)) return null;
  if (b64len(p256dh) !== 65 || !p256dh.startsWith('B') || b64len(auth) !== 16) return null; // 0x04 ile başlar → 'B'
  return { endpoint, p256dh, auth };
}

export type PushConfig = { publicKey: string; privateKey: string; subject: string };

/** Üç ortam değişkeni de geçerliyse yapılandırma; değilse null (uygulama bildirimsiz çalışmaya devam eder). */
export function pushConfig(env: Record<string, string | undefined>): PushConfig | null {
  const publicKey = env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() ?? '';
  const privateKey = env.VAPID_PRIVATE_KEY?.trim() ?? '';
  const subject = env.VAPID_SUBJECT?.trim() ?? '';
  if (!B64URL.test(publicKey) || b64len(publicKey) !== 65 || !B64URL.test(privateKey) || b64len(privateKey) !== 32) return null;
  if (!/^(mailto:\S+@\S+|https:\/\/\S+)$/.test(subject)) return null;
  return { publicKey, privateKey, subject };
}

/* ---------- Gönderim ---------- */

export type StoredSubscription = Subscription & { id: number };
export type Delivery = { sent: number[]; removed: number[]; failed: number[] };
type SendError = { statusCode?: number };

/**
 * Her aboneliğe ayrı ayrı gönderir; hiçbir zaman hata fırlatmaz (iş işlemi bildirim yüzünden başarısız olmaz).
 * 404/410: abonelik artık geçersiz → silinir. 429/5xx/zaman aşımı/ağ hatası: kısa beklemeyle bir kez daha denenir,
 * yine olmazsa abonelik korunur. Diğer hatalar (ör. 400/403): abonelik korunur, yalnızca durum kodu loglanır.
 * Log'a endpoint (kişiye özel adres) veya anahtar yazılmaz; yalnızca push servisinin alan adı ve durum kodu.
 */
export async function deliver(
  subs: StoredSubscription[],
  send: (sub: StoredSubscription) => Promise<unknown>,
  opts: { wait?: (ms: number) => Promise<void>; log?: (msg: string) => void } = {},
): Promise<Delivery> {
  const wait = opts.wait ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  const log = opts.log ?? ((msg) => console.error(msg));
  const out: Delivery = { sent: [], removed: [], failed: [] };
  const temporary = (code?: number) => code === undefined || code === 429 || code >= 500;
  await Promise.all(
    subs.map(async (sub) => {
      for (let attempt = 1; ; attempt++) {
        try {
          await send(sub);
          out.sent.push(sub.id);
          return;
        } catch (e) {
          const code = (e as SendError)?.statusCode;
          if (code === 404 || code === 410) {
            out.removed.push(sub.id);
            return;
          }
          if (attempt < 2 && temporary(code)) {
            await wait(1000);
            continue;
          }
          log(`Bildirim gönderilemedi (${host(sub.endpoint)}, ${code ?? 'ağ hatası/zaman aşımı'}).`);
          out.failed.push(sub.id);
          return;
        }
      }
    }),
  );
  return out;
}

const host = (endpoint: string) => {
  try {
    return new URL(endpoint).hostname;
  } catch {
    return '?';
  }
};

/* ---------- Cihaz kaydını kaldırma (çıkış, hesap değişimi) ---------- */

/**
 * Silinecek bu cihaz kaydı. Yetki yalnızca sunucuda doğrulanmış kimliklerden gelir:
 * - id: imzalı (HMAC) cihaz çerezindeki kayıt; bu tarayıcıda kaydedilmiş abonelik (istemci değiştiremez).
 * - endpoint + owner: tarayıcının bildirdiği adres YALNIZCA doğrulanmış admin oturumunun sahibi (owner) ile birlikte
 *   kullanılır; silme `admin_id = owner` koşuluyla yapılır. Owner yoksa endpoint hiçbir zaman silme için kullanılmaz.
 * - keep: bu admine ait kayıt korunur (aynı admin tekrar giriş yaptı); null: koşulsuz silinir (çıkış).
 */
export type DeviceRef = { id: number | null; endpoint: string | null; owner: number | null; keep: number | null };

const posInt = (v: unknown) => (Number.isSafeInteger(v) && (v as number) > 0 ? (v as number) : null);

/**
 * Çıkışta silinecek kaydın yetkisi. deviceId: imzalı cihaz çerezi; sessionAdmin: veritabanında doğrulanmış admin
 * oturumu (getViewer). İstemcinin gönderdiği endpoint tek başına hiçbir şey sildirmez: yalnızca admin oturumu varken,
 * o adminin kendi kaydıyla sınırlı olarak kullanılır (cihaz çerezi kaybolduysa yedek yol).
 */
export function logoutRef(deviceId: number | null, sentEndpoint: unknown, sessionAdmin: number | null): DeviceRef {
  const owner = posInt(sessionAdmin);
  const endpoint = owner !== null && validEndpoint(sentEndpoint) ? sentEndpoint : null;
  return { id: posInt(deviceId), endpoint, owner: endpoint === null ? null : owner, keep: null };
}

/** Bu kayıtla silinecek bir şey var mı (endpoint yalnızca sahibiyle birlikte sayılır). */
const actionable = (r: DeviceRef) => r.id !== null || (r.endpoint !== null && r.owner !== null);

export type DeviceIO = {
  /** Önceki başarısız temizlikler (imzalı çerez). */
  pending(): Promise<DeviceRef[]>;
  /** Veritabanından siler; hata fırlatabilir (veritabanına ulaşılamadı). */
  remove(ref: DeviceRef): Promise<void>;
  /** Kalan (silinemeyen) kayıtları saklar; boş liste: temizlik tamam. */
  savePending(refs: DeviceRef[]): Promise<void>;
};

/** Çerez boyutu sınırlı: en fazla bu kadar bekleyen kayıt saklanır (en yenileri). */
export const MAX_PENDING = 3;

/**
 * Bekleyen temizlikleri ve (varsa) yeni kaydı silmeyi dener. Hata fırlatmaz: silinemeyen kayıt bilgisi
 * kaybolmaz, bekleyen listede kalır ve sonraki istekte (sayfa açılışı, giriş, çıkış) yeniden denenir.
 * Dönüş: true = silinmesi gereken kayıt kalmadı.
 */
export async function releaseDevice(io: DeviceIO, extra: DeviceRef | null): Promise<boolean> {
  const before = await io.pending();
  const todo = extra && actionable(extra) ? [...before, extra] : before;
  if (!todo.length) return true; // silinecek kayıt yok: veritabanına gidilmez
  const left: DeviceRef[] = [];
  for (const ref of todo) {
    try {
      await io.remove(ref);
    } catch {
      left.push(ref);
    }
  }
  if (left.length || before.length) await io.savePending(left.slice(-MAX_PENDING));
  return left.length === 0;
}

/** Çerezden okunan bekleyen listeyi doğrular (bilinmeyen/hatalı alan atılır). */
export function parsePending(input: unknown): DeviceRef[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((r) => (r && typeof r === 'object' ? (r as Record<string, unknown>) : {}))
    .map((r) => {
      const owner = posInt(r.owner);
      const endpoint = owner !== null && validEndpoint(r.endpoint) ? r.endpoint : null; // sahipsiz endpoint atılır
      return { id: posInt(r.id), endpoint, owner: endpoint === null ? null : owner, keep: posInt(r.keep) };
    })
    .filter(actionable)
    .slice(-MAX_PENDING);
}
