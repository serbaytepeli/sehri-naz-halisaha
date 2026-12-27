// PR #9: genişletilmiş admin bildirimleri. Olay metinleri, kategori tercihleri, admin başına tek bildirim (tekilleştirme)
// ve 0007 olay fonksiyonlarıyla gerçek veritabanı kararları (PGlite). Push gönderimi taklit edilir; gerçek cihaz yok.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  attendancePush,
  cardCreatedPush,
  CATEGORIES,
  CATEGORY_TEXT,
  compose,
  DEFAULT_PREFS,
  deliver,
  matchCancelledPush,
  matchCreatedPush,
  moveSummary,
  planDelivery,
  prefsFrom,
  registrationPush,
  resultPush,
  rosterSavePush,
  testPush,
  type AttendanceChange,
  type Category,
  type Draft,
  type Prefs,
  type RecipientRow,
  type RosterSave,
  type Snapshot,
} from '../lib/push.ts';
import { setup, type Db } from './pglite.ts';

const DATE = '2026-12-30T19:00:00Z'; // 30 Aralık 2026 Çarşamba, 22.00 İstanbul
const snap = (blue: number, orange: number, subs = 0, extra: Partial<Snapshot> = {}): Snapshot => ({
  blue, orange, subs, version: 3, status: 'SCHEDULED', upcoming: true, date: DATE, ...extra,
});
const only = (...cats: Category[]): Prefs => Object.fromEntries(CATEGORIES.map((c) => [c, cats.includes(c)])) as Prefs;
const body = (d: Draft | null, prefs: Prefs = DEFAULT_PREFS) => compose(d, prefs)?.body ?? null;
const save = (before: Snapshot, after: Snapshot, moves: RosterSave['moves'] = [], completed_before = false): RosterSave => ({ before, after, moves, completed_before });

/* ---------- Tercihler ---------- */

test('kategoriler: 7 kategori, Türkçe adlar; kayıt yoksa (mevcut adminler) hepsi açık; bilinmeyen alan yok sayılır', () => {
  assert.deepEqual(Object.values(CATEGORY_TEXT), [
    'Yeni oyuncu kayıtları',
    'Oyuncu katılım değişiklikleri',
    'Yedek liste hareketleri',
    'Kadro eksilmesi ve tamamlanması',
    'Maç oluşturma ve iptal',
    'Maç sonuçları',
    'Oyuncu kartı oluşturma',
  ]);
  assert.ok(CATEGORIES.every((c) => DEFAULT_PREFS[c]));
  assert.deepEqual(prefsFrom(null), DEFAULT_PREFS);
  assert.deepEqual(prefsFrom({ results: false, bogus: false }), { ...DEFAULT_PREFS, results: false });
});

/* ---------- Olay metinleri ---------- */

test('PLAYER_REGISTERED: yalnızca gerçekten yeni kayıt; telefon yok; profile açılır', () => {
  const d = registrationPush({ id: 32, created: true, name: 'Ahmet Yılmaz', total: 32 });
  assert.deepEqual(compose(d, DEFAULT_PREFS), {
    title: 'Şehri Naz Halısaha',
    body: '👋 Ahmet Yılmaz aramıza katıldı.\nToplam kayıtlı oyuncu sayısı: 32',
    url: '/oyuncular/32',
    tag: 'kayit-32',
  });
  assert.equal(registrationPush({ id: 5, created: false, name: 'Ahmet Yılmaz', total: 32 }), null, 'mevcut oyuncunun girişi');
});

test('yedek listesi olayları (tek değişiklik): katıldı, yedeğe geçti, yedekten takıma geçti, ayrıldı', () => {
  const n = 'Ahmet Yılmaz';
  assert.equal(body(rosterSavePush(1, save(snap(7, 7, 2), snap(7, 7, 3), [{ name: n, from: null, to: 'SUBSTITUTE' }]))), '🪑 Ahmet Yılmaz yedek listeye katıldı.\n👥 Toplam yedek sayısı: 3');
  assert.equal(
    body(rosterSavePush(1, save(snap(7, 7, 0), snap(6, 7, 1), [{ name: n, from: 'BLUE', to: 'SUBSTITUTE' }]))),
    '🔄 Ahmet Yılmaz yedek listeye geçti.\n🔵 Mavi 6/7 · 🟠 Turuncu 7/7\n⚠️ 1 oyuncuya ihtiyaç var.',
  );
  assert.equal(
    body(rosterSavePush(1, save(snap(6, 7, 1), snap(7, 7, 0), [{ name: n, from: 'SUBSTITUTE', to: 'BLUE' }]))),
    "✅ Ahmet Yılmaz yedekten Mavi Takım'a geçti.\n🔵 Mavi 7/7 · 🟠 Turuncu 7/7\n✅ Kadrolar tamamlandı!\n👥 Yedek sayısı: 0",
  );
  assert.equal(body(rosterSavePush(1, save(snap(5, 7, 2), snap(5, 7, 1), [{ name: n, from: 'SUBSTITUTE', to: null }]))), '↩️ Ahmet Yılmaz yedek listeden ayrıldı.\n👥 Toplam yedek sayısı: 1');
  assert.equal(
    body(rosterSavePush(1, save(snap(5, 6, 1), snap(5, 7, 0), [{ name: n, from: 'SUBSTITUTE', to: 'ORANGE' }]))),
    "✅ Ahmet Yılmaz yedekten Turuncu Takım'a geçti.\n🔵 Mavi 5/7 · 🟠 Turuncu 7/7",
  );
});

test('katılım: tekrar gelebilirim → yedek listesine eklendi (kayıtlı sonuç); gelemeyeceğim + eksiklik TEK bildirim', () => {
  const back: AttendanceChange = { team: 'SUBSTITUTE', from: 'UNAVAILABLE', name: 'Ahmet Yılmaz', before: snap(7, 7, 2), after: snap(7, 7, 3) };
  assert.equal(body(attendancePush(4, back)), '✅ Ahmet Yılmaz tekrar gelebileceğini bildirdi.\nYedek listesine eklendi.\n👥 Toplam yedek sayısı: 3');
  // Katılım kapalı, yedek açık: aynı olay yedek listesi metniyle.
  assert.equal(body(attendancePush(4, back), only('substitutes')), '🪑 Ahmet Yılmaz yedek listeye katıldı.\n👥 Toplam yedek sayısı: 3');
  assert.equal(body(attendancePush(4, back), only('roster', 'results')), null);
  // Tekrar gönderim (değişiklik yok): bildirim yok.
  assert.equal(attendancePush(4, { ...back, from: 'SUBSTITUTE', name: null }), null);
  const away: AttendanceChange = { team: 'UNAVAILABLE', from: 'BLUE', name: 'Ali Veli', before: snap(7, 7), after: snap(6, 7) };
  assert.equal(body(attendancePush(4, away)), '❌ Ali Veli gelemeyeceğini bildirdi.\n🔵 Mavi 6/7 · 🟠 Turuncu 7/7\n⚠️ 1 oyuncuya ihtiyaç var.');
  assert.equal(body(attendancePush(4, away), only('roster')), '⚠️ Kadroda eksiklik oluştu!\n🔵 Mavi 6/7 · 🟠 Turuncu 7/7\n1 oyuncuya ihtiyaç var.');
  // Eksiklik arttı (zaten eksik kadro).
  assert.equal(body(attendancePush(4, { ...away, before: snap(6, 7), after: snap(5, 7) }), only('roster')), '⚠️ Kadroda eksiklik arttı.\n🔵 Mavi 5/7 · 🟠 Turuncu 7/7\nToplam 2 oyuncuya ihtiyaç var.');
});

test('kadro olayları: tamamlandı, eksildi, eksiklik arttı, yeniden tamamlandı; sayısı değişmeyen değişiklik bildirimsiz', () => {
  assert.equal(body(rosterSavePush(1, save(snap(6, 7, 2), snap(7, 7, 2)))), '✅ Kadrolar tamamlandı!\n🔵 Mavi 7/7 · 🟠 Turuncu 7/7\n👥 Yedek sayısı: 2\n📅 30 Aralık Çarşamba, 22.00');
  assert.equal(body(rosterSavePush(1, save(snap(6, 7, 2), snap(7, 7, 2), [], true)))?.split('\n')[0], '✅ Kadrolar yeniden tamamlandı!');
  assert.equal(body(rosterSavePush(1, save(snap(7, 7), snap(6, 7)))), '⚠️ Kadroda eksiklik oluştu!\n🔵 Mavi 6/7 · 🟠 Turuncu 7/7\n1 oyuncuya ihtiyaç var.');
  assert.equal(body(rosterSavePush(1, save(snap(6, 7), snap(5, 6)))), '⚠️ Kadroda eksiklik arttı.\n🔵 Mavi 5/7 · 🟠 Turuncu 6/7\nToplam 3 oyuncuya ihtiyaç var.');
  // Takım değişimi (sayılar aynı), eksikken oyuncu ekleme, eksiklik azalması: bildirim yok.
  const swap = [{ name: 'A', from: 'BLUE' as const, to: 'ORANGE' as const }, { name: 'B', from: 'ORANGE' as const, to: 'BLUE' as const }];
  assert.equal(rosterSavePush(1, save(snap(7, 7), snap(7, 7), swap)), null);
  assert.equal(rosterSavePush(1, save(snap(5, 7), snap(6, 7), [{ name: 'A', from: null, to: 'BLUE' }])), null);
  // Gelemeyecek olarak işaretlenen kadro dışı oyuncu: olay yok.
  assert.equal(rosterSavePush(1, save(snap(7, 7), snap(7, 7), [{ name: 'A', from: null, to: 'UNAVAILABLE' }])), null);
});

test('admin çoklu kadro kaydı: TEK özet bildirim (kadroya eklenen, yedeğe geçen, sayılar)', () => {
  const moves: RosterSave['moves'] = [
    { name: 'A', from: null, to: 'BLUE' },
    { name: 'B', from: 'SUBSTITUTE', to: 'BLUE' },
    { name: 'C', from: null, to: 'ORANGE' },
    { name: 'D', from: 'BLUE', to: 'SUBSTITUTE' },
    { name: 'E', from: 'ORANGE', to: 'SUBSTITUTE' },
  ];
  assert.deepEqual(moveSummary(moves), ['3 oyuncu kadroya eklendi.', '2 oyuncu yedek listeye geçti.']);
  assert.equal(
    body(rosterSavePush(1, save(snap(6, 7, 1), snap(7, 7, 2), moves))),
    '📋 Maç kadrosu güncellendi.\n3 oyuncu kadroya eklendi.\n2 oyuncu yedek listeye geçti.\n🔵 Mavi 7/7 · 🟠 Turuncu 7/7\n👥 Toplam yedek sayısı: 2\n✅ Kadrolar tamamlandı!\n👥 Yedek sayısı: 2',
  );
  // Yalnızca kadro kategorisi açık admin: aynı işlemden yalnızca kadro olayı.
  assert.match(body(rosterSavePush(1, save(snap(6, 7, 1), snap(7, 7, 2), moves)), only('roster'))!, /^✅ Kadrolar tamamlandı!\n/);
});

test('maç olayları: oluşturuldu, iptal, sonuç açıklandı/güncellendi, beraberlik; aynı sonuç tekrar kaydı bildirimsiz', () => {
  assert.deepEqual(compose(matchCreatedPush(9, snap(0, 0)), DEFAULT_PREFS), {
    title: 'Şehri Naz Halısaha',
    body: '⚽ Yeni maç oluşturuldu!\n📅 30 Aralık Çarşamba, 22.00\nKadroları görüntülemek için dokun.',
    url: '/mac/9',
    tag: 'mac-9-v3',
  });
  assert.equal(matchCreatedPush(9, snap(0, 0, 0, { upcoming: false })), null, 'geçmiş tarihli maç');
  // Kadro kopyalanarak 7+7 oluşturuldu: TEK bildirim; yalnızca kadro kategorisi açıksa yalnızca tamamlanma.
  const copy = matchCreatedPush(9, snap(7, 7, 2));
  assert.equal(body(copy), '⚽ Yeni maç oluşturuldu!\n📅 30 Aralık Çarşamba, 22.00\n✅ Kadrolar tamamlandı!\n🔵 Mavi 7/7 · 🟠 Turuncu 7/7\n👥 Yedek sayısı: 2\nKadroları görüntülemek için dokun.');
  assert.match(body(copy, only('roster'))!, /^✅ Kadrolar tamamlandı!/);
  assert.equal(body(matchCancelledPush(9, DATE)), '🚫 Maç iptal edildi.\n📅 30 Aralık Çarşamba, 22.00');
  assert.equal(compose(matchCancelledPush(9, DATE), DEFAULT_PREFS)?.url, '/mac/9');
  assert.equal(body(resultPush(9, { before: null, after: 'BLUE', date: DATE })), '🏆 Maç sonucu açıklandı!\nKazanan: Mavi Takım\n📅 30 Aralık Çarşamba, 22.00');
  assert.equal(body(resultPush(9, { before: null, after: 'DRAW', date: DATE }))?.split('\n')[1], 'Maç berabere bitti.');
  assert.equal(body(resultPush(9, { before: 'BLUE', after: 'ORANGE', date: DATE })), '📝 Maç sonucu güncellendi.\nYeni sonuç: Turuncu Takım kazandı.\n📅 30 Aralık Çarşamba, 22.00');
  assert.equal(body(resultPush(9, { before: 'ORANGE', after: 'DRAW', date: DATE }))?.split('\n')[1], 'Yeni sonuç: Beraberlik.');
  assert.equal(resultPush(9, { before: 'DRAW', after: 'DRAW', date: DATE }), null);
  assert.ok(!/\d+\s*-\s*\d+/.test(body(resultPush(9, { before: null, after: 'BLUE', date: DATE }))!.split('\n').slice(0, 2).join()), 'skor uydurulmaz');
});

test('PLAYER_CARD_CREATED: yalnızca ilk tamamlanma; eksik opsiyonel bilgi yazılmaz; karta açılır', () => {
  assert.deepEqual(compose(cardCreatedPush(7, { created: true, name: 'Serbay Tepeli', primary: 'MID', jersey: 10 }), DEFAULT_PREFS), {
    title: 'Şehri Naz Halısaha',
    body: '⚽ Serbay Tepeli oyuncu kartını oluşturdu.\nMevki: Orta Saha\nForma No: 10',
    url: '/oyuncular/7',
    tag: 'kart-7',
  });
  assert.equal(body(cardCreatedPush(7, { created: true, name: 'Can Kaya', primary: 'GK', jersey: null })), '⚽ Can Kaya oyuncu kartını oluşturdu.\nMevki: Kaleci');
  assert.equal(cardCreatedPush(7, { created: false, name: 'Can Kaya', primary: 'GK', jersey: 1 }), null);
  assert.equal(body(cardCreatedPush(7, { created: true, name: 'Can Kaya', primary: 'GK', jersey: 1 }), only('registrations')), null, 'kategori kapalı');
});

/* ---------- Tekilleştirme: her admine tek bildirim, kendi tercihlerine göre ---------- */

const row = (admin: number, id: number, prefs: Prefs): RecipientRow => ({ id, admin_id: admin, endpoint: `https://fcm.googleapis.com/fcm/send/${id}`, p256dh: 'k', auth: 'a', prefs });

test('gönderim planı: admin başına TEK metin, o adminin tüm cihazlarına; hiçbir kategorisi açık olmayan admine gönderim yok', () => {
  const d = attendancePush(4, { team: 'UNAVAILABLE', from: 'BLUE', name: 'Ali Veli', before: snap(7, 7), after: snap(6, 7) });
  const plan = planDelivery(d, [row(1, 11, DEFAULT_PREFS), row(1, 12, DEFAULT_PREFS), row(2, 21, only('roster')), row(3, 31, only('results'))]);
  assert.equal(plan.length, 2, 'admin 3: ilgili kategori kapalı');
  assert.deepEqual(plan[0].subs.map((s) => s.id), [11, 12]);
  assert.match(plan[0].payload.body, /^❌ Ali Veli gelemeyeceğini bildirdi\./);
  assert.deepEqual(plan[1].subs.map((s) => s.id), [21]);
  assert.match(plan[1].payload.body, /^⚠️ Kadroda eksiklik oluştu!/);
  assert.equal(plan[0].payload.tag, plan[1].payload.tag, 'aynı olay aynı etiket');
  assert.deepEqual(Object.keys(plan[0].subs[0]).sort(), ['auth', 'endpoint', 'id', 'p256dh'], 'tercihler/admin id gönderime girmez');
  assert.deepEqual(planDelivery(null, [row(1, 11, DEFAULT_PREFS)]), []);
  // Test bildirimi tercihlerden bağımsızdır (sendTestTo doğrudan cihaza gönderir).
  assert.equal(testPush().tag, 'test');
});

test('taklit push servisi: bir işlem → her admin için tam bir gönderim isteği; hata işlemi etkilemez', async () => {
  const sent: { endpoint: string; body: string }[] = [];
  const draft = rosterSavePush(4, save(snap(6, 7, 1), snap(7, 7, 0), [{ name: 'B', from: 'SUBSTITUTE', to: 'BLUE' }]));
  const rows = [row(1, 11, DEFAULT_PREFS), row(1, 12, DEFAULT_PREFS), row(2, 21, only('substitutes')), row(3, 31, only('cards'))];
  for (const { payload, subs } of planDelivery(draft, rows)) {
    await deliver(subs, async (s) => {
      sent.push({ endpoint: s.endpoint, body: JSON.parse(JSON.stringify(payload)).body });
      if (s.id === 12) throw Object.assign(new Error('gone'), { statusCode: 410 });
    });
  }
  assert.deepEqual(sent.map((s) => s.endpoint.split('/').at(-1)), ['11', '12', '21']);
  assert.equal(new Set(sent.slice(0, 2).map((s) => s.body)).size, 1, 'aynı adminin cihazlarına aynı metin');
  assert.equal(sent[2].body, "✅ B yedekten Mavi Takım'a geçti.\n🔵 Mavi 7/7 · 🟠 Turuncu 7/7");
});

/* ---------- Gerçek veritabanı kararları (0007) ---------- */

async function roster(db: Db) {
  const ids = await db.players(18);
  const m = await db.match();
  const call = async (blue: number[], orange: number[], subs: number[] = [], away: number[] = [], version?: number) =>
    (await db.one<{ r: RosterSave }>('select save_roster_change($1, $2, $3, $4, $5, false, $6) as r', [m, blue, orange, subs, away, version ?? (await db.version(m))])).r;
  return { ids, m, call };
}

test('register_player: yeni kayıt bir kez created; tekrar giriş, tekrar kayıt ve hatalı giriş bildirimsiz; telefon dönmez', async () => {
  const db = await setup();
  await db.players(3);
  const reg = async (f: string, l: string, p: string) => (await db.one<{ r: { id: number; created: boolean; name: string; total: number } }>('select register_player($1, $2, $3) as r', [f, l, p])).r;
  const first = await reg('Ahmet', 'Yılmaz', '5551112233');
  assert.deepEqual({ ...first, id: undefined }, { id: undefined, created: true, name: 'Ahmet Yılmaz', total: 4 });
  assert.ok(!JSON.stringify(first).includes('555'), 'telefon yok');
  assert.equal((await reg('Ahmet', 'Yılmaz', '5551112233')).created, false, 'aynı oyuncunun girişi (uygulama ad/telefonu önceden normalleştirir)');
  await assert.rejects(reg('Başka', 'Kişi', '5551112233'), /başka bir oyuncuya kayıtlı|kayıtlı/i);
  assert.equal(Number((await db.one<{ c: number }>('select count(*) as c from players')).c), 4);
  assert.equal(registrationPush((await reg('Ahmet', 'Yılmaz', '5551112233'))), null);
});

test('save_roster_change: değişen oyuncular kayıtlı veriden; tekrar kayıt (değişiklik yok) bildirimsiz; eski sürüm reddedilir', async () => {
  const db = await setup();
  const { ids, m, call } = await roster(db);
  const blue = ids.slice(0, 7);
  const orange = ids.slice(7, 14);
  const r1 = await call(blue, orange, [ids[14], ids[15]]);
  assert.equal(r1.moves.length, 16);
  assert.match(body(rosterSavePush(m, r1))!, /^📋 Maç kadrosu güncellendi\.\n14 oyuncu kadroya eklendi\.\n2 oyuncu yedek listeye geçti\.\n🔵 Mavi 7\/7 · 🟠 Turuncu 7\/7\n👥 Toplam yedek sayısı: 2\n✅ Kadrolar tamamlandı!/);
  // Aynı kadro tekrar kaydedildi: değişiklik yok → bildirim yok.
  const again = await call(blue, orange, [ids[14], ids[15]]);
  assert.deepEqual(again.moves, []);
  assert.equal(rosterSavePush(m, again), null);
  // Eşzamanlı ikinci admin (aynı sürüm): reddedilir; yalnızca ilk kayıt bildirim üretir.
  const v = await db.version(m);
  const ok = await call(blue.slice(1), orange, [ids[14], ids[15], blue[0]], [], v);
  assert.equal(body(rosterSavePush(m, ok)), '🔄 Oyuncu No0 yedek listeye geçti.\n🔵 Mavi 6/7 · 🟠 Turuncu 7/7\n⚠️ 1 oyuncuya ihtiyaç var.');
  await assert.rejects(call(blue, orange.slice(1), [], [], v), /başka bir kullanıcı tarafından güncellendi/);
  // Yeniden tamamlandı: işaret kalıcıdır.
  const re = await call(blue, orange, [ids[14], ids[15]]);
  assert.equal(re.completed_before, true);
  assert.match(body(rosterSavePush(m, re))!, /✅ Kadrolar yeniden tamamlandı!/);
  // Eksiklik arttı (6+7 → 5+7).
  await call(blue.slice(1), orange, [ids[14], ids[15]]);
  const more = await call(blue.slice(2), orange, [ids[14], ids[15]]);
  assert.equal(body(rosterSavePush(m, more), only('roster')), '⚠️ Kadroda eksiklik arttı.\n🔵 Mavi 5/7 · 🟠 Turuncu 7/7\nToplam 2 oyuncuya ihtiyaç var.');
});

test('set_attendance_change: gelemeyeceğim + eksiklik tek bildirim; tekrar gelebilirim → yedek; tekrarlar bildirimsiz', async () => {
  const db = await setup();
  const { ids, m, call } = await roster(db);
  await call(ids.slice(0, 7), ids.slice(7, 14), [ids[14]]);
  const att = async (p: number, available: boolean) => (await db.one<{ r: AttendanceChange }>('select set_attendance_change($1, $2, $3) as r', [m, p, available])).r;
  const away = await att(ids[0], false);
  assert.equal(body(attendancePush(m, away)), '❌ Oyuncu No0 gelemeyeceğini bildirdi.\n🔵 Mavi 6/7 · 🟠 Turuncu 7/7\n⚠️ 1 oyuncuya ihtiyaç var.');
  assert.equal(attendancePush(m, await att(ids[0], false)), null, 'tekrar');
  const back = await att(ids[0], true);
  assert.equal(body(attendancePush(m, back)), '✅ Oyuncu No0 tekrar gelebileceğini bildirdi.\nYedek listesine eklendi.\n👥 Toplam yedek sayısı: 2');
  assert.equal(attendancePush(m, await att(ids[0], true)), null, 'tekrar');
  // İptal edilmiş maç: işlem reddedilir, bildirim satırına gelinmez.
  await db.pg.query("select set_match_status_change($1, 'SCHEDULED', 'CANCELLED')", [m]);
  await assert.rejects(att(ids[1], false), /İptal edilmiş/);
});

test('set_match_status_change ve set_result_change: geçiş bir kez; aynı istek ikinci kez değişiklik/bildirim üretmez', async () => {
  const db = await setup();
  const { ids, m, call } = await roster(db);
  await call(ids.slice(0, 7), ids.slice(7, 14));
  const status = async (from: string, to: string) => (await db.one<{ r: { changed: boolean; date: string | null } }>('select set_match_status_change($1, $2, $3) as r', [m, from, to])).r;
  assert.equal((await status('SCHEDULED', 'CANCELLED')).changed, true);
  assert.deepEqual(await status('SCHEDULED', 'CANCELLED'), { changed: false, date: null, status: 'CANCELLED' } as never);
  assert.equal((await status('CANCELLED', 'SCHEDULED')).changed, true);
  await assert.rejects(status('SCHEDULED', 'COMPLETED'), /Geçersiz işlem/);
  await assert.rejects(status('SCHEDULED', 'SCHEDULED'), /Geçersiz işlem/);
  // Sonuç: başlamamış maçta reddedilir; başladıktan sonra girilir; aynı sonuç tekrar → before = after.
  const res = async (r: string) => (await db.one<{ r: { before: 'BLUE' | null; after: 'BLUE'; date: string } }>('select set_result_change($1, $2) as r', [m, r])).r;
  await assert.rejects(res('BLUE'), /başlamadan|başla/i);
  await db.pg.query("update matches set match_date = now() - interval '2 hours' where id = $1", [m]);
  const first = await res('BLUE');
  assert.equal(first.before, null);
  assert.match(body(resultPush(m, first))!, /^🏆 Maç sonucu açıklandı!\nKazanan: Mavi Takım/);
  assert.equal(resultPush(m, await res('BLUE')), null, 'aynı sonuç');
  assert.match(body(resultPush(m, await res('DRAW')))!, /^📝 Maç sonucu güncellendi\.\nYeni sonuç: Beraberlik\./);
});

test('kadro/katılım olayları yalnızca planlanmış ve başlamamış maçta (kopya dahil); tercih tablosu varsayılanları', async () => {
  const db = await setup();
  const ids = await db.players(14);
  const past = await db.match(new Date(Date.now() - 3_600_000).toISOString());
  const r = (await db.one<{ r: RosterSave }>('select save_roster_change($1, $2, $3, $4, $5, false, 0) as r', [past, ids.slice(0, 7), ids.slice(7, 14), [], []])).r;
  assert.equal(rosterSavePush(past, r), null);
  const a = await db.admin('admin');
  await db.pg.query('insert into admin_notification_prefs (admin_id, results) values ($1, false)', [a]);
  const row = await db.one('select registrations, attendance, substitutes, roster, matches, results, cards from admin_notification_prefs where admin_id = $1', [a]);
  assert.deepEqual(prefsFrom(row), { ...DEFAULT_PREFS, results: false });
  // Admin silinince tercihleri de silinir; abonelikler etkilenmez (kategori kapatma abonelik silmez).
  await db.pg.query("insert into push_subscriptions (admin_id, endpoint, p256dh, auth) values ($1, 'https://fcm.googleapis.com/q', $2, $3)", [a, `B${'a'.repeat(86)}`, 'A'.repeat(22)]);
  await db.pg.query('update admin_notification_prefs set registrations = false, attendance = false, substitutes = false, roster = false, matches = false, cards = false where admin_id = $1', [a]);
  assert.equal(Number((await db.one<{ c: number }>('select count(*) as c from push_subscriptions')).c), 1);
  await db.pg.query('delete from admins where id = $1', [a]);
  assert.equal(Number((await db.one<{ c: number }>('select count(*) as c from admin_notification_prefs')).c), 0);
});

test('PLAYER_CARD_CREATED kalibrasyonla: calibrate_player_card dönüşüyle aynı bildirim; kalibrasyon ayrıntısı yok; tercihlere uyar', () => {
  // calibrate_player_card dönüşü (ek alanlar: changed, version) bildirime girmez.
  const r = { changed: 1, version: 3, created: true, name: 'Ali Veli', primary: 'DEF' as const, jersey: 4 };
  const d = cardCreatedPush(9, r);
  assert.equal(body(d), '⚽ Ali Veli oyuncu kartını oluşturdu.\nMevki: Defans\nForma No: 4');
  assert.ok(!/kalibr|admin|değer|puan|\b[1-9]\/10\b/i.test(JSON.stringify(d)), JSON.stringify(d));
  const plan = planDelivery(d, [row(1, 11, DEFAULT_PREFS), row(1, 12, DEFAULT_PREFS), row(2, 21, only('results'))]);
  assert.equal(plan.length, 1, 'kart kategorisi kapalı admin almaz');
  assert.deepEqual(plan[0].subs.map((s) => s.id), [11, 12], 'tek metin, adminin tüm cihazlarına');
  // Sonraki kalibrasyonlar (created = false) bildirim üretmez.
  assert.equal(cardCreatedPush(9, { ...r, created: false }), null);
});
