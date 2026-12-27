// Admin Web Push bildirimleri: saf fonksiyonlar (metin, olay kararı, doğrulama, gönderim döngüsü).
// web-push, veritabanı ve Next.js bağımlılıkları lib/notify.ts içindedir; burası doğrudan test edilir.
// Bildirim içeriğinde telefon numarası, şifre, belirteç veya anahtar bulunmaz; yalnızca oyuncu adı ve takım sayıları.
import { plainName } from './share.ts';
import { formatTime, TZ, type Status, type Team } from './utils.ts';

export const PUSH_TITLE = 'Şehri Naz Halısaha';
const MAX = 7;

/** İşlemden önce/sonra aynı veritabanı işleminde okunan kayıtlı kadro özeti (roster_snapshot). */
export type Snapshot = { blue: number; orange: number; version: number; status: Status; upcoming: boolean; date: string };
export type RosterChange = { before: Snapshot | null; after: Snapshot | null };
export type AttendanceChange = RosterChange & { team: Team; from: Team | null; name: string | null };
export type PushPayload = { title: string; body: string; url: string; tag: string };

const complete = (s: Snapshot) => s.blue >= MAX && s.orange >= MAX;
const missing = (s: Snapshot) => Math.max(0, MAX - s.blue) + Math.max(0, MAX - s.orange);
/** Yalnızca planlanmış ve henüz başlamamış maç için bildirim gönderilir (iptal, tamamlanmış, başlamış maç hariç). */
const live = (s: Snapshot | null): s is Snapshot => !!s && s.status === 'SCHEDULED' && s.upcoming;
const counts = (s: Snapshot) => `🔵 Mavi: ${s.blue}/7 · 🟠 Turuncu: ${s.orange}/7`;
const day = (d: string) => {
  const date = new Date(d);
  const dm = date.toLocaleDateString('tr-TR', { timeZone: TZ, day: 'numeric', month: 'long' });
  return `📅 ${dm} ${date.toLocaleDateString('tr-TR', { timeZone: TZ, weekday: 'long' })}, ${formatTime(date)}`;
};
const payload = (matchId: number, s: Snapshot, lines: string[]): PushPayload => ({
  title: PUSH_TITLE,
  body: lines.join('\n'),
  url: `/mac/${matchId}`,
  // Aynı kayıt (maç + kadro sürümü) için tek bildirim: cihazda aynı etiketli bildirim yenisiyle değişir.
  tag: `mac-${matchId}-v${s.version}`,
});

/**
 * Admin kadro kaydı: yalnızca gerçek geçişlerde bildirim.
 * eksik → 7+7: "Kadrolar tamamlandı!" (ilk tamamlanma ve eksiklikten sonra yeniden tamamlanma aynı metin);
 * 7+7 → eksik: "Kadroda eksiklik oluştu!". Takımlar dolu kalarak yapılan değişiklik (ör. takım değişimi) bildirim üretmez.
 */
export function rosterPush(matchId: number, c: RosterChange): PushPayload | null {
  const { before, after } = c;
  if (!before || !live(after) || complete(before) === complete(after)) return null;
  return complete(after)
    ? payload(matchId, after, ['✅ Kadrolar tamamlandı!', counts(after), day(after.date)])
    : payload(matchId, after, ['⚠️ Kadroda eksiklik oluştu!', counts(after), `${missing(after)} oyuncuya ihtiyaç var.`]);
}

/**
 * Oyuncu "gelemeyeceğim" dedi ve listesi gerçekten değişti (tekrar gönderimde bildirim yok).
 * Bu değişiklik kadroda eksiklik de yarattıysa TEK bildirim gönderilir: eksik sayısı aynı bildirimin son satırıdır.
 */
export function unavailablePush(matchId: number, c: AttendanceChange): PushPayload | null {
  if (c.team !== 'UNAVAILABLE' || !c.from || c.from === 'UNAVAILABLE' || !c.name || !live(c.after)) return null;
  const lines = [`❌ ${plainName(c.name)} gelemeyeceğini bildirdi.`, counts(c.after)];
  if (!complete(c.after)) lines.push(`⚠️ ${missing(c.after)} oyuncuya ihtiyaç var.`);
  return payload(matchId, c.after, lines);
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
