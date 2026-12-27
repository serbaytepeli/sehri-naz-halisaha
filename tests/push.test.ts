// PR #8: Admin Web Push bildirimleri. Bildirim metinleri, olay kararları, doğrulama (SSRF), gönderim davranışı
// (push servisi taklit edilir) ve yetki/güvenlik kuralları. Gerçek bir cihaza gönderim burada test edilemez.
import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { generateRequestDetails, generateVAPIDKeys } from 'web-push';
import { unsubscribeThisDevice } from '../lib/push-browser.ts';
import {
  deliver,
  MAX_PENDING,
  parsePending,
  parseSubscription,
  releaseDevice,
  pushConfig,
  rosterPush,
  testPush,
  unavailablePush,
  validEndpoint,
  type AttendanceChange,
  type DeviceIO,
  type DeviceRef,
  type Snapshot,
  type StoredSubscription,
} from '../lib/push.ts';

const DATE = '2026-12-23T19:00:00+00:00'; // 23 Aralık 2026 Çarşamba, 22.00 İstanbul
const snap = (blue: number, orange: number, extra: Partial<Snapshot> = {}): Snapshot => ({
  blue, orange, version: 5, status: 'SCHEDULED', upcoming: true, date: DATE, ...extra,
});
const away = (from: AttendanceChange['from'], before: Snapshot, after: Snapshot, name = 'Ahmet Yılmaz'): AttendanceChange => ({
  team: 'UNAVAILABLE', from, name, before, after,
});

/* ---------- Olaylar ---------- */

test('A: oyuncu gelemeyeceğini bildirdi; eksiklik yarattıysa TEK birleşik bildirim', () => {
  const p = unavailablePush(12, away('BLUE', snap(7, 7), snap(6, 7)));
  assert.deepEqual(p, {
    title: 'Şehri Naz Halısaha',
    body: '❌ Ahmet Yılmaz gelemeyeceğini bildirdi.\n🔵 Mavi: 6/7 · 🟠 Turuncu: 7/7\n⚠️ 1 oyuncuya ihtiyaç var.',
    url: '/mac/12',
    tag: 'mac-12-v5',
  });
  // Kadro zaten eksikti: toplam eksik yazılır.
  assert.equal(unavailablePush(3, away('ORANGE', snap(6, 7), snap(6, 6)))?.body.split('\n')[2], '⚠️ 2 oyuncuya ihtiyaç var.');
});

test('A: kadro hâlâ tamsa (yedekten ayrıldı) uyarı satırı yok', () => {
  const p = unavailablePush(12, away('SUBSTITUTE', snap(7, 7), snap(7, 7)));
  assert.equal(p?.body, '❌ Ahmet Yılmaz gelemeyeceğini bildirdi.\n🔵 Mavi: 7/7 · 🟠 Turuncu: 7/7');
});

test('A: tekrar gönderim, tekrar katılım, iptal/tamamlanmış/başlamış maç bildirim üretmez', () => {
  assert.equal(unavailablePush(1, away('UNAVAILABLE', snap(6, 7), snap(6, 7))), null, 'zaten gelemeyecekti');
  assert.equal(unavailablePush(1, { ...away('UNAVAILABLE', snap(6, 7), snap(6, 7)), team: 'SUBSTITUTE' }), null, 'tekrar katılım');
  assert.equal(unavailablePush(1, away('BLUE', snap(7, 7), snap(6, 7), '')), null);
  assert.equal(unavailablePush(1, away('BLUE', snap(7, 7), snap(6, 7, { status: 'CANCELLED' }))), null);
  assert.equal(unavailablePush(1, away('BLUE', snap(7, 7), snap(6, 7, { status: 'COMPLETED' }))), null);
  assert.equal(unavailablePush(1, away('BLUE', snap(7, 7), snap(6, 7, { upcoming: false }))), null);
});

test('A: oyuncu adı düz metin (satır sonu/biçimlendirme ile bildirim bozulamaz)', () => {
  const p = unavailablePush(1, away('BLUE', snap(7, 7), snap(6, 7), 'Ali\nSahte satır *kalın*'));
  assert.equal(p?.body.split('\n')[0], '❌ Ali Sahte satır kalın gelemeyeceğini bildirdi.');
});

test('B/D: eksik → 7+7 gerçek geçişte "Kadrolar tamamlandı!" (İstanbul tarihi)', () => {
  const p = rosterPush(12, { before: snap(6, 7), after: snap(7, 7, { version: 9 }) });
  assert.deepEqual(p, {
    title: 'Şehri Naz Halısaha',
    body: '✅ Kadrolar tamamlandı!\n🔵 Mavi: 7/7 · 🟠 Turuncu: 7/7\n📅 23 Aralık Çarşamba, 22.00',
    url: '/mac/12',
    tag: 'mac-12-v9',
  });
  // Gece yarısına yakın saat: UTC değil İstanbul günü yazılır.
  const late = rosterPush(1, { before: snap(0, 0), after: snap(7, 7, { date: '2026-12-23T21:30:00Z' }) });
  assert.match(late!.body, /📅 24 Aralık Perşembe, 00\.30$/);
});

test('C: 7+7 → eksik geçişte "Kadroda eksiklik oluştu!"', () => {
  const p = rosterPush(12, { before: snap(7, 7), after: snap(6, 7) });
  assert.equal(p?.body, '⚠️ Kadroda eksiklik oluştu!\n🔵 Mavi: 6/7 · 🟠 Turuncu: 7/7\n1 oyuncuya ihtiyaç var.');
  assert.equal(rosterPush(12, { before: snap(7, 7), after: snap(5, 6) })?.body.split('\n')[2], '3 oyuncuya ihtiyaç var.');
});

test('geçiş olmayan değişiklikler bildirim üretmez (takım değişimi, eksikken ekleme/çıkarma)', () => {
  assert.equal(rosterPush(1, { before: snap(7, 7), after: snap(7, 7, { version: 6 }) }), null, 'iki takım tam kalarak değişim');
  assert.equal(rosterPush(1, { before: snap(5, 7), after: snap(6, 7) }), null);
  assert.equal(rosterPush(1, { before: snap(6, 7), after: snap(5, 7) }), null);
  assert.equal(rosterPush(1, { before: null, after: snap(7, 7) }), null);
});

test('iptal, tamamlanmış ve başlamış maçta kadro bildirimi yok', () => {
  for (const extra of [{ status: 'CANCELLED' as const }, { status: 'COMPLETED' as const }, { upcoming: false }]) {
    assert.equal(rosterPush(1, { before: snap(6, 7), after: snap(7, 7, extra) }), null);
    assert.equal(rosterPush(1, { before: snap(7, 7), after: snap(6, 7, extra) }), null);
  }
});

test('bildirim içeriği küçük ve kişisel veri içermez (yalnızca başlık, metin, bağlantı, etiket)', () => {
  const p = unavailablePush(12, away('BLUE', snap(7, 7), snap(6, 7)))!;
  assert.deepEqual(Object.keys(p).sort(), ['body', 'tag', 'title', 'url']);
  const json = JSON.stringify(p);
  assert.ok(Buffer.byteLength(json) < 400);
  assert.ok(!/\d{7,}|phone|telefon|token|password|şifre|key/i.test(json));
  assert.deepEqual(testPush(), {
    title: 'Şehri Naz Halısaha',
    body: '✅ Test bildirimi başarılı! Şehri Naz Halısaha bildirimleri etkin.',
    url: '/admin',
    tag: 'test',
  });
});

/* ---------- Doğrulama ---------- */

test('endpoint yalnızca bilinen push servisleri (SSRF önlemi)', () => {
  for (const ok of [
    'https://fcm.googleapis.com/fcm/send/abc:def',
    'https://web.push.apple.com/QGx_abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://wns2-par02p.notify.windows.com/w/?token=abc',
  ]) assert.ok(validEndpoint(ok), ok);
  for (const bad of [
    'http://fcm.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com:8443/fcm/send/abc',
    'https://fcm.googleapis.com.evil.example/x',
    'https://evilfcm.googleapis.com/x',
    'https://user:pw@fcm.googleapis.com/x',
    'https://localhost/x',
    'https://127.0.0.1/x',
    'https://169.254.169.254/latest/meta-data',
    'https://sehri-naz-halisaha.vercel.app/api',
    'https://push.apple.com.evil.example/x',
    'javascript:alert(1)',
    `https://fcm.googleapis.com/${'a'.repeat(1100)}`,
    '',
    null,
    42,
    { href: 'https://fcm.googleapis.com/x' },
  ]) assert.ok(!validEndpoint(bad), String(bad));
});

const browserKeys = () => {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return { ecdh, p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') };
};

test('abonelik: geçerli P-256 anahtar ve 16 baytlık auth; hatalı/eksik veri reddedilir', () => {
  const { p256dh, auth } = browserKeys();
  const endpoint = 'https://fcm.googleapis.com/fcm/send/abc';
  assert.deepEqual(parseSubscription({ endpoint, keys: { p256dh, auth } }), { endpoint, p256dh, auth });
  assert.deepEqual(parseSubscription({ endpoint, keys: { p256dh: `${p256dh}=`, auth: `${auth}==` } }), { endpoint, p256dh, auth }, 'dolgu temizlenir');
  for (const bad of [
    null,
    'x',
    { endpoint },
    { endpoint, keys: { p256dh, auth: 'kisa' } },
    { endpoint, keys: { p256dh: auth, auth } },
    { endpoint, keys: { p256dh: p256dh.replace(/^B/, 'A'), auth } },
    { endpoint, keys: { p256dh: `${p256dh.slice(0, -2)}+/`, auth } },
    { endpoint: 'https://127.0.0.1/x', keys: { p256dh, auth } },
  ]) assert.equal(parseSubscription(bad), null, JSON.stringify(bad));
  // İstemcinin gönderdiği ek alanlar (ör. admin_id) atılır: admin id'si yalnızca oturumdan gelir.
  assert.ok(!('admin_id' in parseSubscription({ endpoint, keys: { p256dh, auth }, admin_id: 99 })!));
});

test('VAPID yapılandırması: eksik veya hatalıysa null (uygulama bildirimsiz çalışır)', () => {
  const k = generateVAPIDKeys();
  const env = { NEXT_PUBLIC_VAPID_PUBLIC_KEY: k.publicKey, VAPID_PRIVATE_KEY: k.privateKey, VAPID_SUBJECT: 'mailto:admin@example.com' };
  assert.deepEqual(pushConfig(env), { publicKey: k.publicKey, privateKey: k.privateKey, subject: 'mailto:admin@example.com' });
  assert.ok(pushConfig({ ...env, VAPID_SUBJECT: 'https://sehri-naz-halisaha.vercel.app' }));
  assert.equal(pushConfig({}), null);
  assert.equal(pushConfig({ ...env, VAPID_PRIVATE_KEY: undefined }), null);
  assert.equal(pushConfig({ ...env, NEXT_PUBLIC_VAPID_PUBLIC_KEY: '' }), null);
  assert.equal(pushConfig({ ...env, VAPID_SUBJECT: 'admin@example.com' }), null);
  assert.equal(pushConfig({ ...env, VAPID_PRIVATE_KEY: k.publicKey, NEXT_PUBLIC_VAPID_PUBLIC_KEY: k.privateKey }), null, 'yer değişmiş anahtarlar');
});

/* ---------- Gönderim (push servisi taklit edilir) ---------- */

const sub = (id: number): StoredSubscription => ({ id, endpoint: `https://fcm.googleapis.com/fcm/send/gizli-${id}`, p256dh: 'p', auth: 'a' });
const fail = (statusCode?: number) => Object.assign(new Error('push'), statusCode ? { statusCode } : {});

test('gönderim: başarılı, süresi dolmuş (404/410) silinir, geçici hata bir kez yeniden denenir, hiç hata fırlatmaz', async () => {
  const calls: number[] = [];
  const logs: string[] = [];
  const plan: Record<number, (number | undefined | 'ok')[]> = {
    1: ['ok'],
    2: [410],
    3: [404],
    4: [500, 'ok'], // geçici hata, ikinci deneme başarılı
    5: [429, 429], // hız sınırı: iki deneme, abonelik korunur
    6: [undefined, undefined], // ağ hatası / zaman aşımı
    7: [400], // kalıcı hata: yeniden deneme yok, abonelik korunur
  };
  const result = await deliver(
    Object.keys(plan).map(Number).map(sub),
    async (s) => {
      calls.push(s.id);
      const next = plan[s.id].shift();
      if (next !== 'ok') throw fail(next);
    },
    { wait: async () => {}, log: (m) => logs.push(m) },
  );
  assert.deepEqual(result.sent.sort(), [1, 4]);
  assert.deepEqual(result.removed.sort(), [2, 3]);
  assert.deepEqual(result.failed.sort(), [5, 6, 7]);
  assert.deepEqual(calls.sort(), [1, 2, 3, 4, 4, 5, 5, 6, 6, 7]);
  // Loglarda kişiye özel endpoint yolu veya anahtar yok; yalnızca servis alan adı ve kod.
  assert.equal(logs.length, 3);
  for (const l of logs) assert.ok(l.includes('fcm.googleapis.com') && !l.includes('gizli'), l);
});

test('gönderim: gönderici beklenmedik şekilde hata fırlatsa da iş işlemi etkilenmez', async () => {
  const r = await deliver([sub(1)], () => {
    throw new TypeError('beklenmedik');
  }, { wait: async () => {}, log: () => {} });
  assert.deepEqual(r, { sent: [], removed: [], failed: [1] });
  assert.deepEqual(await deliver([], async () => {}), { sent: [], removed: [], failed: [] });
});

test('gerçek şifreleme: web-push isteği VAPID imzalı, aes128gcm ve tarayıcı anahtarıyla çözülen aynı bildirim', () => {
  const vapid = generateVAPIDKeys();
  const { ecdh, p256dh, auth } = browserKeys();
  const payload = rosterPush(12, { before: snap(6, 7), after: snap(7, 7) })!;
  const req = generateRequestDetails({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh, auth } }, JSON.stringify(payload), {
    vapidDetails: { subject: 'mailto:admin@example.com', publicKey: vapid.publicKey, privateKey: vapid.privateKey },
    TTL: 21600,
    urgency: 'high',
    topic: payload.tag,
    timeout: 5000,
  });
  assert.equal(req.method, 'POST');
  assert.equal(req.headers['Content-Encoding'], 'aes128gcm');
  assert.equal(req.headers.TTL, 21600);
  assert.equal(req.headers.Urgency, 'high');
  assert.equal(req.headers.Topic, 'mac-12-v5');
  assert.match(String(req.headers.Authorization), new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${vapid.publicKey}$`));
  assert.ok(!req.body.toString('latin1').includes('Kadrolar'), 'içerik şifreli');
  const ece = createRequire(import.meta.url)('http_ece');
  const plain = ece.decrypt(req.body, { version: 'aes128gcm', privateKey: ecdh, authSecret: Buffer.from(auth, 'base64url') });
  assert.deepEqual(JSON.parse(plain.toString('utf8')), payload);
});

/* ---------- Yetki ve güvenlik kuralları (kaynak kod) ---------- */

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const ACTIONS = read('app/actions.ts');
const fn = (name: string) => {
  const start = ACTIONS.indexOf(`export async function ${name}(`);
  const end = ACTIONS.indexOf('\nexport ', start + 1);
  assert.ok(start > 0, name);
  return ACTIONS.slice(start, end === -1 ? undefined : end);
};

test('abonelik işlemleri yalnızca admin; admin id oturumdan, cihaz işlemleri yalnızca kendi kaydına', () => {
  assert.match(ACTIONS, /async function sessionAdmin\(\): Promise<number> \{\s*const \{ adminId \} = await getViewer\(\);\s*if \(adminId === null\) throw/);
  for (const name of ['savePushSubscription', 'removePushSubscription', 'pushStatus', 'sendTestPush']) {
    const body = fn(name);
    assert.match(body, /^export async function \w+\((input|endpoint): unknown\) \{\s*return admin\(/, `${name}: admin() ilk ifade`);
    assert.match(body, /const adminId = await sessionAdmin\(\);/, `${name}: admin id oturumdan`);
    assert.ok(!/input\.|\.admin_id|adminId: (input|endpoint)/.test(body), `${name}: istemciden admin id okunmaz`);
  }
  assert.match(fn('savePushSubscription'), /const sub = parseSubscription\(input\);[\s\S]*upsert\(\{ admin_id: adminId, \.\.\.sub, updated_at:/);
  assert.match(fn('savePushSubscription'), /onConflict: 'endpoint'/, 'aynı cihaz iki kez kaydedilmez');
  assert.match(fn('removePushSubscription'), /delete\(\)\.eq\('endpoint', endpoint\)\.eq\('admin_id', adminId\)/);
  assert.match(fn('pushStatus'), /\.eq\('endpoint', endpoint\)\.eq\('admin_id', adminId\)/);
  // Test bildirimi: yalnızca bu admin + bu cihaz; hız sınırlı.
  const t = fn('sendTestPush');
  assert.match(t, /\.eq\('endpoint', endpoint\)\.eq\('admin_id', adminId\)\.maybeSingle\(\)/);
  assert.match(t, /rateLimit\(`push-test:\$\{adminId\}`/);
  assert.match(t, /sendTestTo\(cfg, sub, testPush\(\)\)/);
  assert.ok(!/notifyAdmins/.test(t));
});

/* ---------- Çıkış ve hesap değişiminde cihaz kaydının kaldırılması ---------- */

/** Sahte veritabanı + bekleyen temizlik çerezi. fail: true iken her silme hata verir (veritabanına ulaşılamıyor). */
function fakeDevices(rows: { id: number; admin: number; endpoint: string }[]) {
  const state = { rows: [...rows], pending: [] as DeviceRef[], fail: false, calls: 0 };
  const io: DeviceIO = {
    pending: async () => state.pending,
    savePending: async (refs) => {
      state.pending = refs;
    },
    // app/actions.ts deviceIO.remove ile aynı kural: id ve/veya endpoint; keep adminine ait satır korunur.
    remove: async (ref) => {
      state.calls++;
      if (state.fail) throw new Error('veritabanına ulaşılamadı');
      state.rows = state.rows.filter((r) => !((r.id === ref.id || r.endpoint === ref.endpoint) && r.admin !== ref.keep));
    },
  };
  return { state, io, ids: () => state.rows.map((r) => r.id).sort() };
}
const EP = (n: string) => `https://fcm.googleapis.com/fcm/send/${n}`;
const ROWS = [
  { id: 1, admin: 10, endpoint: EP('admin1-telefon') }, // bu cihaz
  { id: 2, admin: 10, endpoint: EP('admin1-ipad') }, // aynı adminin başka cihazı
  { id: 3, admin: 20, endpoint: EP('admin2-telefon') }, // başka admin
];

test('çıkış: bu cihazın kaydı silinir; aynı adminin diğer cihazı ve diğer admin etkilenmez', async () => {
  const d = fakeDevices(ROWS);
  assert.equal(await releaseDevice(d.io, { id: 1, endpoint: EP('admin1-telefon'), keep: null }), true);
  assert.deepEqual(d.ids(), [2, 3]);
  assert.deepEqual(d.state.pending, []);
  // Cihaz çerezi yoksa (ör. çerez silinmiş) tarayıcının bildirdiği endpoint yeterli.
  const e = fakeDevices(ROWS);
  assert.equal(await releaseDevice(e.io, { id: null, endpoint: EP('admin2-telefon'), keep: null }), true);
  assert.deepEqual(e.ids(), [1, 2]);
});

test('çıkış: veritabanı hatasında çıkış engellenmez, silinecek kayıt bilgisi kaybolmaz ve sonra yeniden denenir', async () => {
  const d = fakeDevices(ROWS);
  d.state.fail = true;
  const ref = { id: 1, endpoint: EP('admin1-telefon'), keep: null };
  assert.equal(await releaseDevice(d.io, ref), false, 'hata fırlatmaz, başarısızlığı bildirir');
  assert.deepEqual(d.state.pending, [ref], 'bekleyen temizlik olarak saklandı');
  assert.deepEqual(d.ids(), [1, 2, 3]);
  // Hâlâ ulaşılamıyor: bilgi korunur, çoğalmaz.
  assert.equal(await releaseDevice(d.io, null), false);
  assert.deepEqual(d.state.pending, [ref]);
  // Bağlantı düzeldi: sayfa açılışındaki otomatik deneme / "Tekrar Dene" (retryPushCleanup) siler ve listeyi temizler.
  d.state.fail = false;
  assert.equal(await releaseDevice(d.io, null), true);
  assert.deepEqual(d.ids(), [2, 3]);
  assert.deepEqual(d.state.pending, []);
});

test('bekleyen temizlik: hiçbir şey yoksa veritabanına gidilmez; birden fazla kayıt sınırlı sayıda saklanır', async () => {
  const d = fakeDevices(ROWS);
  assert.equal(await releaseDevice(d.io, null), true);
  assert.equal(await releaseDevice(d.io, { id: null, endpoint: null, keep: null }), true);
  assert.equal(d.state.calls, 0, 'oyuncu çıkışı gibi kaydı olmayan durumlarda veritabanı kullanılmaz (kesintide uyarı da çıkmaz)');
  d.state.fail = true;
  for (let i = 1; i <= MAX_PENDING + 2; i++) await releaseDevice(d.io, { id: 100 + i, endpoint: null, keep: null });
  assert.equal(d.state.pending.length, MAX_PENDING);
  assert.equal(d.state.pending.at(-1)?.id, 100 + MAX_PENDING + 2, 'en yeni kayıt her zaman saklanır');
});

test('hesap değişimi: aynı cihazda başka admin/oyuncu girerse kayıt silinir; aynı admin tekrar girerse korunur', async () => {
  // Admin 2 giriş yapar (cihaz admin 1'e kayıtlı): silinir.
  const a = fakeDevices(ROWS);
  assert.equal(await releaseDevice(a.io, { id: 1, endpoint: null, keep: 20 }), true);
  assert.deepEqual(a.ids(), [2, 3], 'admin 1 bu cihazda bildirim almaz; diğer cihazı sürer');
  // Admin 1 oturum süresi dolduktan sonra tekrar girer: korunur (arka plan bildirimleri sürer).
  const b = fakeDevices(ROWS);
  assert.equal(await releaseDevice(b.io, { id: 1, endpoint: null, keep: 10 }), true);
  assert.deepEqual(b.ids(), [1, 2, 3]);
  // Oyuncu giriş yapar, admin oturumu yok: silinir.
  const c = fakeDevices(ROWS);
  assert.equal(await releaseDevice(c.io, { id: 1, endpoint: null, keep: null }), true);
  assert.deepEqual(c.ids(), [2, 3]);
  // Çıkışta silinememiş kayıt, aynı admin tekrar girse bile koşulsuz silinir (çıkış isteği korunur).
  const d = fakeDevices(ROWS);
  d.state.pending = [{ id: 1, endpoint: EP('admin1-telefon'), keep: null }];
  assert.equal(await releaseDevice(d.io, null), true);
  assert.deepEqual(d.ids(), [2, 3]);
});

test('bekleyen temizlik çerezi doğrulanır: hatalı id/endpoint atılır, en fazla MAX_PENDING kayıt', () => {
  assert.deepEqual(parsePending([{ id: 5, endpoint: EP('x'), keep: null }]), [{ id: 5, endpoint: EP('x'), keep: null }]);
  assert.deepEqual(parsePending([{ id: -1, endpoint: 'https://127.0.0.1/x', keep: 'a' }, { id: 7 }]), [{ id: 7, endpoint: null, keep: null }]);
  assert.deepEqual(parsePending('x'), []);
  assert.deepEqual(parsePending(null), []);
  assert.equal(parsePending(Array.from({ length: 9 }, (_, i) => ({ id: i + 1 }))).length, MAX_PENDING);
});

/** Sahte tarayıcı: abonelik bırakma başarılı / reddedilir / hiç yanıt vermez. */
const browser = (mode: 'ok' | 'reject' | 'hang' | 'none' | 'broken') => {
  const calls: string[] = [];
  const sub = {
    endpoint: EP('bu-cihaz'),
    unsubscribe: () => {
      calls.push('unsubscribe');
      return mode === 'reject' ? Promise.reject(new Error('InvalidStateError')) : mode === 'hang' ? new Promise<boolean>(() => {}) : Promise.resolve(true);
    },
  };
  const env = {
    serviceWorker: {
      getRegistration: async () => {
        if (mode === 'broken') throw new Error('SecurityError');
        return { pushManager: { getSubscription: async () => (mode === 'none' ? null : sub) } };
      },
    },
  };
  return { env, calls };
};

test('çıkışta tarayıcı aboneliği bırakılır; başarısız olsa veya yanıt vermese de çıkış sürer ve endpoint sunucuya iletilir', async () => {
  const ok = browser('ok');
  assert.equal(await unsubscribeThisDevice(ok.env, 50), EP('bu-cihaz'));
  assert.deepEqual(ok.calls, ['unsubscribe']);
  const rejected = browser('reject');
  assert.equal(await unsubscribeThisDevice(rejected.env, 50), EP('bu-cihaz'), 'hata: sunucu kaydı yine endpoint ile silinir');
  const t = Date.now();
  assert.equal(await unsubscribeThisDevice(browser('hang').env, 50), EP('bu-cihaz'), 'yanıt yok: beklenmeden devam');
  assert.ok(Date.now() - t < 1000);
  assert.equal(await unsubscribeThisDevice(browser('none').env, 50), null);
  assert.equal(await unsubscribeThisDevice(browser('broken').env, 50), null);
  assert.equal(await unsubscribeThisDevice({}, 50), null, 'servis çalışanı desteği yok');
});

test('çıkış ve giriş akışı (kaynak kod): bilgi kaybolmadan, çıkış her durumda tamamlanır', () => {
  const logout = ACTIONS.slice(ACTIONS.indexOf('export async function logout('), ACTIONS.indexOf("redirect('/hesap')"));
  // Cihaz çerezi + tarayıcı endpoint'i koşulsuz silinir; hata releaseDevice içinde bekleyen temizliğe dönüşür, çıkış sürer.
  assert.match(logout, /const id = await deviceSubscription\(\);\s*const endpoint = validEndpoint\(sent\) \? sent : null;\s*await releaseDevice\(deviceIO, \{ id, endpoint, keep: null \}\);\s*await forgetDeviceSubscription\(\);[^\n]*\n\s*await clearSessions\(\);/);
  assert.ok(!/catch \{\s*\/\/ çıkış her durumda/.test(ACTIONS), 'hata sessizce yutulmaz');
  // remove: yalnızca id/endpoint (diğer cihazlar korunur), keep adminine ait kayıt korunur.
  assert.match(ACTIONS, /return ref\.keep === null \? q : q\.neq\('admin_id', ref\.keep\);/);
  assert.match(ACTIONS, /if \(ref\.id !== null\) must\(await del\(\)\.eq\('id', ref\.id\)\);\s*if \(ref\.endpoint !== null\) must\(await del\(\)\.eq\('endpoint', ref\.endpoint\)\);/);
  // Giriş: oturum açılmadan önce hesap değişimi temizliği; admin için giriş yapan admin, oyuncu için açık admin oturumu korunur.
  const admin = fn('adminLogin');
  assert.ok(admin.indexOf('await releaseThisDevice(row.id);') > admin.indexOf('checkAdminLogin') && admin.indexOf('await releaseThisDevice(row.id);') < admin.indexOf("setSession('admin'"));
  const player = fn('playerLogin');
  assert.ok(player.indexOf('await releaseThisDevice((await getViewer()).adminId);') < player.indexOf("setSession('player'"));
  // Tekrar deneme yalnızca bekleyen kayıtlar (oturumdaki adminin cihazına dokunmaz).
  assert.match(fn('retryPushCleanup'), /const ok = await releaseDevice\(deviceIO, null\);/);
  const session = read('lib/session.ts');
  assert.match(session, /safeEqual\(sig, deviceSig\(n\)\)/);
  assert.match(session, /if \(!payload \|\| !sig \|\| !safeEqual\(sig, pendingSig\(payload\)\)\) return \[\];/, 'bekleyen temizlik çerezi imzalı');
  assert.ok(!/c\.delete\(DEVICE\)/.test(session.slice(session.indexOf('export async function clearSessions'), session.indexOf('const DEVICE'))), 'oturum kapatma cihaz bilgisini silmez');
  // İstemci: önce tarayıcı aboneliği bırakılır, sonra sunucu; sunucuya ulaşılamazsa hata gösterilir.
  const client = read('components/push.tsx');
  assert.match(client, /const endpoint = await unsubscribeThisDevice\(\);\s*try \{\s*await logout\(\{ endpoint \}\);/);
  assert.match(client, /Çıkış yapılamadı\. Bağlantınızı kontrol edip tekrar deneyin\./);
  assert.match(read('app/hesap/page.tsx'), /<LogoutButton logout=\{logout\} \/>/);
  assert.match(read('app/layout.tsx'), /\{cleanupPending && <PushCleanupNotice retry=\{retryPushCleanup\} \/>\}/);
});

test('olay bildirimleri yalnızca kayıt başarılı olduktan sonra ve yalnızca üç yerde', () => {
  assert.equal([...ACTIONS.matchAll(/notifyAdmins\(/g)].length, 3);
  // Kopyalamalı maç oluşturma: create_match ile aynı işlemde yeni maçın özeti; boş → kopyalanan kadro.
  const create = fn('createMatch');
  assert.ok(create.indexOf("rpc('create_match_event'") < create.indexOf('notifyAdmins(after && rosterPush(created.id, { before: { ...after, blue: 0, orange: 0 }, after }))'));
  const save = fn('saveRoster');
  assert.ok(save.indexOf("rpc('save_roster_event'") < save.indexOf('notifyAdmins(rosterPush(matchId, change))'));
  assert.match(save, /const change = must<RosterChange>\(/, 'hata varsa must() fırlatır, bildirim satırına gelinmez');
  const att = fn('setAttendance');
  assert.ok(att.indexOf("rpc('set_attendance_event'") < att.indexOf('notifyAdmins(unavailablePush(matchId, change))'));
  assert.ok(att.indexOf('if (!available) {') < att.indexOf('notifyAdmins('), 'yalnızca "gelemeyeceğim" yönünde');
  const notify = read('lib/notify.ts');
  // Gönderim yanıttan sonra after() ile; yalnızca aktif adminler; hata yutulur; VAPID yoksa hiçbir şey yapılmaz.
  assert.match(notify, /if \(!p \|\| !cfg\) return;\s*after\(async \(\) => \{\s*try \{/);
  assert.match(notify, /admins!inner\(is_active\)'\)\.eq\('admins\.is_active', true\)/);
  assert.match(notify, /deliver\(subs\.filter\(\(s\) => validEndpoint\(s\.endpoint\)\)/);
  assert.match(notify, /timeout: TIMEOUT_MS/);
});

test('VAPID özel anahtarı ve web-push yalnızca sunucuda; istemci yalnızca açık anahtarı alır', () => {
  const client = read('components/push.tsx');
  for (const f of ['components/push.tsx', 'components/client.tsx', 'public/sw.js', 'app/manifest.ts']) {
    const src = read(f);
    assert.ok(!/VAPID_PRIVATE_KEY|privateKey|web-push|lib\/notify|lib\/db|lib\/session/.test(src), f);
  }
  assert.ok(!/NEXT_PUBLIC_\w*PRIVATE|NEXT_PUBLIC_VAPID_SUBJECT/.test(read('.env.example')));
  assert.match(read('.env.example'), /^VAPID_PRIVATE_KEY=$/m, 'örnek dosyada gerçek anahtar yok');
  assert.match(read('app/admin/page.tsx'), /publicKey=\{getPushConfig\(\)\?\.publicKey \?\? null\}/);
  // İzin yalnızca dokunmayla istenir: tek çağrı, enable() içinde ilk ifade; sayfa açılışındaki etkide yok.
  assert.equal([...client.matchAll(/requestPermission\(/g)].length, 1);
  assert.match(client, /const enable = \(\) =>\s*run\(async \(\) => \{\s*\/\/[^\n]*\n\s*const permission = await Notification\.requestPermission\(\);/);
  const effect = client.slice(client.indexOf('useEffect('), client.indexOf('}, [env]);'));
  assert.ok(effect && !/requestPermission|register\(|subscribe\(|save\(/.test(effect), 'açılışta yalnızca durum okunur');
});

test('servis çalışanı önbellek kullanmaz, yalnızca aynı sitedeki sayfayı açar; önbelleksiz sunulur', () => {
  const sw = read('public/sw.js').replace(/\/\/.*$/gm, '');
  assert.ok(!/addEventListener\('fetch'|caches\.|importScripts/.test(sw), 'fetch işleyicisi ve önbellek yok');
  assert.match(sw, /self\.addEventListener\('install', \(\) => self\.skipWaiting\(\)\);/);
  assert.match(sw, /clients\.claim\(\)/);
  assert.match(sw, /return u\.origin === self\.location\.origin \? u\.href : self\.location\.origin \+ '\/';/);
  assert.match(sw, /showNotification\(title,/);
  const config = read('next.config.ts');
  assert.match(config, /source: '\/sw\.js',\s*headers: \[\s*\{ key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' \}/);
});

test('PWA bildirimi ve iOS ana ekran ayarları', async () => {
  const { default: manifest } = await import('../app/manifest.ts');
  const m = manifest();
  assert.equal(m.display, 'standalone');
  assert.equal(m.start_url, '/');
  assert.equal(m.scope, '/');
  assert.equal(m.id, '/');
  assert.equal(m.name, 'Şehri Naz Halısaha Grubu');
  assert.equal(m.short_name, 'Şehri Naz');
  assert.ok(m.icons?.some((i) => i.sizes === '192x192') && m.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable'));
  for (const i of m.icons!) assert.ok(readFileSync(new URL(`../public${i.src}`, import.meta.url)).subarray(1, 4).toString() === 'PNG');
  assert.ok(readFileSync(new URL('../app/apple-icon.png', import.meta.url)).length > 0);
  assert.match(read('app/layout.tsx'), /appleWebApp: \{ capable: true, title: 'Şehri Naz'/);
});
