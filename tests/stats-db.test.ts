// PR #10: 0008_player_match_stats.sql gerçek fonksiyonlarla (PGlite, tüm migration'lar). Oyuncu girişi, uygunluk,
// admin düzeltmeleri, eşzamanlılık, görünürlük, toplamlar, kadro/sonuç düzeltmeleri ve mevcut verinin korunması.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FILES, SQL, setup, type Db } from './pglite.ts';

type Saved = { changed: boolean; created: boolean; version: number };
type Corrected = { changed: boolean; version: number };
const save = (db: Db, m: number, p: number, g: number | string | null, a: number | string | null, v: number) =>
  db.one<{ r: Saved }>('select save_match_stats($1, $2, $3, $4, $5) as r', [m, p, g, a, v]).then((x) => x.r);
const correct = (db: Db, m: number, p: number, admin: number, g: number | null, a: number | null, v: number, reset = false) =>
  db.one<{ r: Corrected }>('select correct_match_stats($1, $2, $3, $4, $5, $6, $7) as r', [m, p, admin, g, a, reset, v]).then((x) => x.r);
type Own = { match_id: number; team: string; result: string; submitted: boolean; goals: number | null; assists: number | null; goals_locked: boolean; assists_locked: boolean; version: number };
const editor = (db: Db, p: number, m: number | null = null) => db.one<{ r: Own[] }>('select player_match_stats_editor($1, $2) as r', [p, m]).then((x) => x.r);
const pub = (db: Db, m: number) => db.rows<{ player_id: number; goals: number; assists: number }>('select player_id, goals, assists from match_stats_public where match_id = $1 order by player_id', [m]);
const totals = (db: Db, p: number) => db.one<{ played: number; goals: number; assists: number; submitted: number }>('select played, goals, assists, submitted from player_goal_stats where id = $1', [p]);
const raw = (db: Db, m: number, p: number) =>
  db.one<{ player_goals: number | null; player_assists: number | null; admin_goals: number | null; admin_assists: number | null; admin_by: number | null; admin_at: string | null; version: number }>(
    'select player_goals, player_assists, admin_goals, admin_assists, admin_by, admin_at, version from player_match_stats where match_id = $1 and player_id = $2',
    [m, p],
  );
const STALE = /başka bir işlemle güncellendi/;
const NOT_ELIGIBLE = /Bu maç için istatistik giremezsin/;

/** Tamamlanmış (geçmiş) maç: 7 Mavi + 7 Turuncu + yedek(ler), sonuç girilmiş. */
async function completed(db: Db, ids: number[], result = 'BLUE', daysAgo = 7, subs: number[] = []) {
  const m = await db.match(new Date(Date.now() - daysAgo * 86_400_000).toISOString());
  await db.pg.query('select save_roster($1, $2, $3, $4, $5, $6, $7)', [m, ids.slice(0, 7), ids.slice(7, 14), subs, [], false, 0]);
  await db.pg.query('select set_result($1, $2)', [m, result]);
  return m;
}

test('migration 0008 yalnızca ekler, tekrar çalıştırılabilir; mevcut veri, istatistikler, kartlar ve abonelikler değişmez; sıfır kayıt oluşturulmaz', async () => {
  const db = await setup(FILES.filter((f) => f < '0008'));
  const ids = await db.players(16);
  const m = await completed(db, ids, 'DRAW', 14, [ids[14]]);
  const a = await db.admin('admin');
  await db.pg.query("select save_player_card($1, 'Usta', 9, 'MID', null, 'RIGHT', $2::jsonb, 0)", [ids[0], JSON.stringify({ speed: 8, shooting: 7, passing: 9, defending: 6, attacking: 7, stamina: 8, technique: 9 })]);
  await db.pg.query("select calibrate_player_card($1, $2, '{\"speed\": 5}'::jsonb, false, 1)", [ids[0], a]);
  await db.pg.query("insert into push_subscriptions (admin_id, endpoint, p256dh, auth) values ($1, 'https://fcm.googleapis.com/x', $2, $3)", [a, `B${'a'.repeat(86)}`, 'A'.repeat(22)]);
  await db.pg.query('insert into admin_notification_prefs (admin_id, cards) values ($1, false)', [a]);
  const dump = async () =>
    (await db.pg.query(`select
      (select json_agg(t order by id) from players t) as p, (select json_agg(t order by id) from matches t) as m,
      (select json_agg(t order by id) from match_players t) as mp, (select json_agg(t order by id) from admins t) as a,
      (select json_agg(t order by id) from push_subscriptions t) as s, (select json_agg(t order by id) from player_stats t) as st,
      (select json_agg(t order by player_id) from player_cards t) as c, (select json_agg(t order by player_id, skill) from player_skills t) as sk,
      (select json_agg(t order by player_id) from player_cards_public t) as cp, (select json_agg(t) from admin_notification_prefs t) as np,
      (select json_agg(t order by match_id) from match_roster_marks t) as rm`)).rows[0];
  const before = await dump();
  for (let i = 0; i < 2; i++) await db.pg.exec(SQL['0008_player_match_stats.sql']);
  assert.deepEqual(await dump(), before);
  assert.equal(Number((await db.one<{ c: number }>('select count(*) as c from player_match_stats')).c), 0, 'otomatik (sıfır) kayıt yok');
  // Tarihsel maçta istatistik girilmemiş: toplam 0 ama "girilmedi" (submitted 0) — sıfır girilmiş kayıttan farklı.
  assert.deepEqual(await totals(db, ids[0]), { played: 1, goals: 0, assists: 0, submitted: 0 });
  assert.deepEqual((await editor(db, ids[0])).map((r) => [r.match_id, r.submitted, r.goals]), [[m, false, null]]);
});

test('RLS ve yetkiler: anon/authenticated tabloya, görünümlere ve fonksiyonlara erişemez; yalnızca sunucu', async () => {
  const db = await setup();
  const ids = await db.players(14);
  const m = await completed(db, ids);
  const a = await db.admin('admin');
  await save(db, m, ids[0], 1, 1, 0);
  assert.equal((await db.one<{ r: boolean }>("select relrowsecurity as r from pg_class where relname = 'player_match_stats'")).r, true);
  for (const role of ['anon', 'authenticated']) {
    await db.pg.exec(`set role ${role}`);
    for (const q of [
      'select * from player_match_stats',
      'select * from match_stats_public',
      'select * from player_goal_stats',
      `update player_match_stats set admin_goals = 9`,
      `insert into player_match_stats (match_id, player_id, player_goals, player_assists) values (${m}, ${ids[1]}, 1, 1)`,
      `select save_match_stats(${m}, ${ids[1]}, 1, 1, 0)`,
      `select correct_match_stats(${m}, ${ids[0]}, ${a}, 1, 1, false, 1)`,
      `select player_match_stats_editor(${ids[0]}, null)`,
      `select match_stats_admin(${m})`,
      `select stats_eligible(${m}, ${ids[0]})`,
    ]) {
      await assert.rejects(db.pg.query(q), /permission denied/, `${role}: ${q}`);
    }
    await db.pg.exec('reset role');
  }
  await db.pg.exec('set role service_role');
  assert.equal((await db.rows('select * from match_stats_public')).length, 1);
  await db.pg.exec('reset role');
});

test('oyuncu girişi: geçerli değerler, açık 0/0, düzenleme, aynı değerlerin tekrarı kayıt çoğaltmaz, sınırlar', async () => {
  const db = await setup();
  const ids = await db.players(14);
  const m = await completed(db, ids);
  const [p, q] = ids;
  assert.deepEqual(await save(db, m, p, 3, 2, 0), { changed: true, created: true, version: 1 });
  // Açık sıfır: kayıt var, "girildi" sayılır.
  assert.deepEqual(await save(db, m, q, 0, 0, 0), { changed: true, created: true, version: 1 });
  assert.deepEqual(await pub(db, m), [{ player_id: p, goals: 3, assists: 2 }, { player_id: q, goals: 0, assists: 0 }]);
  assert.deepEqual(await totals(db, q), { played: 1, goals: 0, assists: 0, submitted: 1 });
  assert.deepEqual(await totals(db, ids[2]), { played: 1, goals: 0, assists: 0, submitted: 0 }, 'girmeyen oyuncu: submitted 0');
  // Aynı değerlerin tekrar kaydı (çift tıklama, eski sürümle bile): değişiklik yok, sürüm artmaz, tek kayıt.
  assert.deepEqual(await save(db, m, p, 3, 2, 1), { changed: false, created: false, version: 1 });
  assert.deepEqual(await save(db, m, p, 3, 2, 0), { changed: false, created: false, version: 1 });
  assert.equal(Number((await db.one<{ c: number }>('select count(*) as c from player_match_stats where player_id = $1', [p])).c), 1);
  // Düzenleme.
  assert.deepEqual(await save(db, m, p, 4, 1, 1), { changed: true, created: false, version: 2 });
  assert.deepEqual(await pub(db, m).then((r) => r[0]), { player_id: p, goals: 4, assists: 1 });
  // Sınırlar: 30 kabul; 31, negatif, null, ondalık, metin reddedilir (fonksiyon ve tablo kısıtı).
  assert.equal((await save(db, m, ids[3], 30, 30, 0)).created, true);
  for (const [g, a] of [[31, 0], [0, 31], [-1, 0], [0, -1], [null, 0], [0, null]] as const) {
    await assert.rejects(save(db, m, ids[4], g, a, 0), /0 ile 30 arasında tam sayı/, `${g}/${a}`);
  }
  for (const [g, a] of [['1.5', 0], ['abc', 0], ['NaN', 0]] as const) await assert.rejects(save(db, m, ids[4], g, a, 0), /invalid input syntax/, String(g));
  await assert.rejects(db.pg.query(`insert into player_match_stats (match_id, player_id, player_goals, player_assists) values (${m}, ${ids[5]}, 31, 0)`), /check constraint/);
  await assert.rejects(db.pg.query(`insert into player_match_stats (match_id, player_id, player_goals) values (${m}, ${ids[5]}, 1)`), /check constraint/, 'yarım kayıt yok');
  // Benzersizlik: maç + oyuncu başına tek kayıt.
  await assert.rejects(db.pg.query(`insert into player_match_stats (match_id, player_id, player_goals, player_assists) values (${m}, ${p}, 1, 1)`), /duplicate key/);
});

test('uygunluk: yedek, gelemeyecek, kadroda olmayan, iptal, planlanmış ve sonuçsuz maç reddedilir; kartsız ve tarihsel maç kabul', async () => {
  const db = await setup();
  const ids = await db.players(18);
  // Çok eski (tarihsel) tamamlanmış maç, yedek: ids[14].
  const old = await completed(db, ids, 'ORANGE', 400, [ids[14]]);
  assert.equal((await save(db, old, ids[0], 1, 0, 0)).created, true, 'tarihsel maç; oyuncunun kartı yok');
  await assert.rejects(save(db, old, ids[14], 1, 0, 0), NOT_ELIGIBLE, 'yedek');
  await assert.rejects(save(db, old, ids[16], 1, 0, 0), NOT_ELIGIBLE, 'kadroda değil');
  await db.pg.query("insert into match_players (match_id, player_id, team) values ($1, $2, 'UNAVAILABLE')", [old, ids[15]]);
  await assert.rejects(save(db, old, ids[15], 1, 0, 0), NOT_ELIGIBLE, 'gelemeyecek');
  // Planlanmış (gelecek) maç ve başlamış ama sonucu girilmemiş maç.
  const future = await db.match();
  await db.pg.query('select save_roster($1, $2, $3, $4, $5, $6, $7)', [future, ids.slice(0, 7), ids.slice(7, 14), [], [], false, 0]);
  await assert.rejects(save(db, future, ids[0], 1, 0, 0), NOT_ELIGIBLE, 'gelecek maç');
  const noResult = await db.match(new Date(Date.now() - 3_600_000).toISOString());
  await db.pg.query('select save_roster($1, $2, $3, $4, $5, $6, $7)', [noResult, ids.slice(0, 7), ids.slice(7, 14), [], [], false, 0]);
  await assert.rejects(save(db, noResult, ids[0], 1, 0, 0), NOT_ELIGIBLE, 'sonuçsuz maç');
  // İptal edilmiş maç.
  await db.pg.query("select set_match_status_change($1, 'SCHEDULED', 'CANCELLED')", [noResult]);
  await assert.rejects(save(db, noResult, ids[0], 1, 0, 0), NOT_ELIGIBLE, 'iptal');
  // Olmayan maç.
  await assert.rejects(save(db, 99999, ids[0], 1, 0, 0), NOT_ELIGIBLE);
  // Oyuncunun ekranı yalnızca uygun maçları listeler (yedek olduğu ve gelecek maç yok).
  assert.deepEqual((await editor(db, ids[14])).length, 0);
  assert.deepEqual((await editor(db, ids[0])).map((r) => r.match_id), [old]);
});

test('admin düzeltmesi: eksik istatistik girme, tek alan düzeltme, kısmi düzeltme, kilit, kaldırma, sıfırlama; asıl değer korunur', async () => {
  const db = await setup();
  const ids = await db.players(14);
  const m = await completed(db, ids);
  const a = await db.admin('admin');
  const b = await db.admin('admin2');
  const [p, q] = ids;
  // Oyuncu 4 gol 2 asist girer; admin golü 3'e düzeltir (kısmi).
  await save(db, m, p, 4, 2, 0);
  assert.deepEqual(await correct(db, m, p, a, 3, null, 1), { changed: true, version: 2 });
  assert.deepEqual((await pub(db, m))[0], { player_id: p, goals: 3, assists: 2 });
  const r1 = await raw(db, m, p);
  assert.deepEqual([r1.player_goals, r1.player_assists, r1.admin_goals, r1.admin_assists, Number(r1.admin_by), !!r1.admin_at], [4, 2, 3, null, a, true]);
  // Oyuncu kilitli golü değiştiremez (doğrudan istek dahil); asisti değiştirebilir. Asıl gol (4) korunur.
  assert.deepEqual(await save(db, m, p, 9, 5, 2), { changed: true, created: false, version: 3 });
  const r2 = await raw(db, m, p);
  assert.deepEqual([r2.player_goals, r2.player_assists, r2.admin_goals], [4, 5, 3]);
  assert.deepEqual((await pub(db, m))[0], { player_id: p, goals: 3, assists: 5 });
  // Yalnızca kilitli alanı değiştirmeye çalışmak bir şey değiştirmez.
  assert.deepEqual(await save(db, m, p, 7, 5, 3), { changed: false, created: false, version: 3 });
  // Ekran: etkin değerler ve kilit bilgisi; asıl değer (4) ve admin bilgisi yok.
  const own = (await editor(db, p, m))[0];
  assert.deepEqual([own.goals, own.assists, own.goals_locked, own.assists_locked, own.version], [3, 5, true, false, 3]);
  assert.ok(!/player_goals|admin|"4"|: ?4[,}]/.test(JSON.stringify(own)), JSON.stringify(own));
  // İkinci admin asisti düzeltir (her iki admin de düzeltebilir).
  assert.deepEqual(await correct(db, m, p, b, 3, 1, 3), { changed: true, version: 4 });
  assert.equal(Number((await raw(db, m, p)).admin_by), b);
  // Düzeltmeyi kaldırma: oyuncunun değeri geri gelir ve tekrar düzenlenebilir.
  await correct(db, m, p, a, null, null, 4);
  assert.deepEqual((await pub(db, m))[0], { player_id: p, goals: 4, assists: 5 });
  const own2 = (await editor(db, p, m))[0];
  assert.deepEqual([own2.goals_locked, own2.assists_locked], [false, false]);
  // Aynı düzeltmenin tekrarı değişiklik yapmaz.
  assert.deepEqual(await correct(db, m, p, a, null, null, 5), { changed: false, version: 5 });
  // Eksik istatistik: admin oyuncu adına iki değeri birlikte girer (ikisi de kilitli); tek değer reddedilir.
  await assert.rejects(correct(db, m, q, a, 2, null, 0), /gol ve asist birlikte girilmelidir/);
  assert.deepEqual(await correct(db, m, q, a, 2, 0, 0), { changed: true, version: 1 });
  const oq = (await editor(db, q, m))[0];
  assert.deepEqual([oq.submitted, oq.goals, oq.assists, oq.goals_locked, oq.assists_locked], [true, 2, 0, true, true]);
  // Oyuncu değeri olmayan alanın düzeltmesi kaldırılamaz (kayıt yarım kalmaz); sıfırlama yapılabilir.
  await assert.rejects(correct(db, m, q, a, null, 0, 1), /düzeltme kaldırılamaz/);
  // Sıfırlama: değerler boşaltılır, sürüm artar (satır silinmez); oyuncu "girilmedi" görünür ve güncel sürümle yeniden girebilir.
  assert.deepEqual(await correct(db, m, q, a, null, null, 1, true), { changed: true, version: 2 });
  assert.deepEqual((await editor(db, q, m))[0].submitted, false);
  assert.deepEqual((await pub(db, m)).map((r) => r.player_id), [p]);
  assert.deepEqual(await save(db, m, q, 1, 1, 2), { changed: true, created: true, version: 3 });
  // Kadroda olmayan oyuncu düzeltilemez; geçersiz değer reddedilir.
  const [outsider] = await db.players(1);
  await assert.rejects(correct(db, m, outsider, a, 1, 1, 0), /Mavi veya Turuncu takımda oynamadı/);
  await assert.rejects(correct(db, m, p, a, 31, null, 5), /0 ile 30/);
  await assert.rejects(correct(db, m, p, a, -1, null, 5), /0 ile 30/);
});

test('eşzamanlı oyuncu + admin düzenlemesi: eski ekran reddedilir, hiçbir değer sessizce ezilmez; okuma tutarlı', async () => {
  const db = await setup();
  const ids = await db.players(14);
  const m = await completed(db, ids);
  const a = await db.admin('admin');
  const b = await db.admin('admin2');
  const p = ids[0];
  await save(db, m, p, 2, 1, 0); // v1
  // Oyuncu ekranı ve iki admin ekranı v1 ile açık.
  const playerView = (await editor(db, p, m))[0];
  const adminView = (await db.one<{ r: { player_id: number; version: number }[] }>('select match_stats_admin($1) as r', [m])).r.find((r) => r.player_id === p)!;
  assert.deepEqual([playerView.version, adminView.version], [1, 1]);
  // Admin 1 golü 5 yapar (v2). Oyuncunun eski ekranı (farklı değerlerle) ve admin 2'nin eski ekranı reddedilir.
  await correct(db, m, p, a, 5, null, adminView.version);
  await assert.rejects(save(db, m, p, 2, 3, playerView.version), STALE);
  await assert.rejects(correct(db, m, p, b, 1, null, adminView.version), STALE);
  assert.deepEqual((await pub(db, m))[0], { player_id: p, goals: 5, assists: 1 });
  // Admin ekranı açıkken oyuncu yeni okumayla kaydeder: admin'in eski ekranı oyuncunun değerini ezemez.
  const fresh = (await editor(db, p, m))[0];
  await save(db, m, p, 9, 3, fresh.version); // gol kilitli → yalnızca asist
  await assert.rejects(correct(db, m, p, a, 5, 0, fresh.version), STALE);
  assert.deepEqual((await pub(db, m))[0], { player_id: p, goals: 5, assists: 3 });
  // Yeni kayıt yarışı: ikinci "yeni kayıt" (sürüm 0) farklı değerlerle reddedilir.
  await save(db, m, ids[1], 1, 0, 0);
  await assert.rejects(save(db, m, ids[1], 2, 0, 0), STALE);
  // Sıfırlamadan sonra eski ekran (sürüm 1) kayıt yapamaz.
  await correct(db, m, ids[1], a, null, null, 1, true);
  await assert.rejects(save(db, m, ids[1], 3, 0, 1), STALE);
  // Okuma fonksiyonları tek SQL ifadesi (tek anlık görüntü).
  for (const f of ['player_match_stats_editor', 'match_stats_admin']) {
    const r = await db.one<{ lang: string; vol: string }>('select l.lanname as lang, p.provolatile as vol from pg_proc p join pg_language l on l.oid = p.prolang where p.proname = $1', [f]);
    assert.deepEqual([r.lang, r.vol], ['sql', 's'], f);
  }
});

test('görünürlük: herkese açık görünümlerde ve oyuncu ekranında düzeltme bilgisi yok; admin okumasında var; telefon yok', async () => {
  const db = await setup();
  const ids = await db.players(14);
  const m = await completed(db, ids);
  const a = await db.admin('admin');
  await save(db, m, ids[0], 4, 2, 0);
  await correct(db, m, ids[0], a, 3, null, 1);
  const cols = async (v: string) => (await db.rows<{ c: string }>('select column_name as c from information_schema.columns where table_name = $1 order by ordinal_position', [v])).map((r) => r.c);
  assert.deepEqual(await cols('match_stats_public'), ['match_id', 'player_id', 'goals', 'assists']);
  assert.deepEqual(await cols('player_goal_stats'), ['id', 'first_name', 'last_name', 'played', 'goals', 'assists', 'submitted']);
  const own = JSON.stringify(await editor(db, ids[0]));
  assert.ok(!/admin|player_goals|phone/.test(own), own);
  const adm = (await db.one<{ r: Record<string, unknown>[] }>('select match_stats_admin($1) as r', [m])).r;
  assert.equal(adm.length, 14, 'yalnızca Mavi/Turuncu oyuncular');
  const row = adm.find((r) => r.player_id === ids[0])!;
  assert.deepEqual([row.player_goals, row.admin_goals, !!row.admin_at], [4, 3, true]);
  assert.ok(!('admin_by' in row) && !/phone|5350/.test(JSON.stringify(adm)), 'admin kimliği ve telefon yok');
});

test('toplamlar: gol/asist/katkı, oynanan maç = player_stats, eksik istatistik, sonuç ve kadro düzeltmeleri, iptal/yeniden açma, kopyalama', async () => {
  const db = await setup();
  const ids = await db.players(16);
  const a = await db.admin('admin');
  const m1 = await completed(db, ids, 'BLUE', 21, [ids[14]]);
  const m2 = await completed(db, ids, 'ORANGE', 14, [ids[14]]);
  const m3 = await completed(db, ids, 'DRAW', 7, [ids[14]]);
  const p = ids[0];
  await save(db, m1, p, 3, 1, 0);
  await save(db, m2, p, 2, 2, 0);
  // m3: girilmedi. Toplamlar girilenlerden, oynanan maç tüm uygun maçlar (ortalama bölen).
  assert.deepEqual(await totals(db, p), { played: 3, goals: 5, assists: 3, submitted: 2 });
  const ps = await db.one<{ played: number }>('select played from player_stats where id = $1', [p]);
  assert.equal(ps.played, 3, 'Genel Klasman ile aynı maç sayısı');
  // Admin düzeltmesi toplamlara etkin değerle girer.
  await correct(db, m1, p, a, 1, null, 1);
  assert.deepEqual(await totals(db, p), { played: 3, goals: 3, assists: 3, submitted: 2 });
  // Sonuç düzeltmesi: gol/asist değişmez, mükerrer sayım yok; galibiyet/mağlubiyet player_stats'tan yeniden hesaplanır.
  const before = await db.one('select wins, draws, losses from player_stats where id = $1', [p]);
  await db.pg.query("select set_result_change($1, 'ORANGE')", [m1]);
  assert.deepEqual(await totals(db, p), { played: 3, goals: 3, assists: 3, submitted: 2 });
  assert.notDeepEqual(await db.one('select wins, draws, losses from player_stats where id = $1', [p]), before);
  // Kadro düzeltmesi: oyuncu m2'de yedeğe alınır → m2 istatistiği hiçbir toplama girmez ama silinmez; başka oyuncuya aktarılmaz.
  const v = await db.version(m2);
  const blue = [ids[14], ...ids.slice(1, 7)];
  await db.pg.query('select save_roster($1, $2, $3, $4, $5, $6, $7)', [m2, blue, ids.slice(7, 14), [p], [], true, v]);
  assert.deepEqual(await totals(db, p), { played: 2, goals: 1, assists: 1, submitted: 1 });
  assert.equal(Number((await db.one<{ c: number }>('select count(*) as c from player_match_stats where match_id = $1 and player_id = $2', [m2, p])).c), 1, 'kayıt korunur');
  assert.deepEqual(await totals(db, ids[14]), { played: 1, goals: 0, assists: 0, submitted: 0 }, 'yeni katılan oyuncuya aktarılmaz');
  await assert.rejects(save(db, m2, p, 1, 1, 1), NOT_ELIGIBLE, 'çıkarılan oyuncu artık giremez');
  assert.equal((await save(db, m2, ids[14], 1, 0, 0)).created, true, 'yeni uygun oyuncu girebilir');
  // Tekrar takıma alınınca eski kayıt yeniden sayılır.
  await db.pg.query('select save_roster($1, $2, $3, $4, $5, $6, $7)', [m2, ids.slice(0, 7), ids.slice(7, 14), [ids[14]], [], true, await db.version(m2)]);
  assert.deepEqual(await totals(db, p), { played: 3, goals: 3, assists: 3, submitted: 2 });
  // Maç tamamlanmış durumdan çıkarsa (uygulamada yok; veritabanında elle) toplamlardan hemen çıkar, geri gelince döner.
  await db.pg.query("update matches set status = 'CANCELLED', result = null where id = $1", [m1]);
  assert.deepEqual(await totals(db, p), { played: 2, goals: 2, assists: 2, submitted: 1 });
  assert.deepEqual(await pub(db, m1), []);
  await db.pg.query("update matches set status = 'COMPLETED', result = 'BLUE' where id = $1", [m1]);
  assert.deepEqual(await totals(db, p), { played: 3, goals: 3, assists: 3, submitted: 2 });
  // Önceki maçın kadrosunu kopyalayarak yeni maç: istatistik kopyalanmaz.
  const src = await db.one<{ v: number }>('select roster_version as v from matches where id = $1', [m3]);
  const players = (await db.rows<{ id: number }>("select player_id as id from match_players where match_id = $1 and team <> 'UNAVAILABLE' order by 1", [m3])).map((r) => Number(r.id));
  const created = (await db.one<{ r: { id: number } }>('select create_match_change($1, $2, $3, $4) as r', [db.future(3), m3, src.v, players])).r;
  assert.equal(Number((await db.one<{ c: number }>('select count(*) as c from player_match_stats where match_id = $1', [created.id])).c), 0);
  assert.deepEqual(await editor(db, p, created.id), [], 'yeni maç (planlanmış) istatistik ekranında yok');
});

test('regresyon: istatistikler genel klasmanı, maç sonuçlarını ve kart puanlarını değiştirmez', async () => {
  const db = await setup();
  const ids = await db.players(14);
  const a = await db.admin('admin');
  const m = await completed(db, ids, 'BLUE');
  await db.pg.query("select save_player_card($1, null, 10, 'FWD', null, 'LEFT', $2::jsonb, 0)", [ids[0], JSON.stringify({ speed: 6, shooting: 6, passing: 6, defending: 6, attacking: 6, stamina: 6, technique: 6 })]);
  const snap = async () => (await db.pg.query(`select
    (select json_agg(t order by id) from player_stats t) as st, (select json_agg(t order by id) from matches t) as m,
    (select json_agg(t order by player_id) from player_cards_public t) as c, (select json_agg(t order by player_id, skill) from player_skills t) as s`)).rows[0];
  const before = await snap();
  await save(db, m, ids[0], 30, 30, 0);
  await correct(db, m, ids[1], a, 5, 5, 0);
  assert.deepEqual(await snap(), before);
});

// ---------- Sıfırlama + yeniden oluşturma: sürüm asla yeniden kullanılmaz (ABA koruması) ----------

const effective = (db: Db, m: number, p: number) =>
  db.one<{ r: string | null }>(
    "select (select goals || '/' || assists from match_stats_public where match_id = $1 and player_id = $2) as r",
    [m, p],
  ).then((x) => x.r);

test('ABA 1: oluştur → sıfırla → yeniden oluştur; sıfırlamadan önce açılmış oyuncu ekranı yeni değerleri ezemez', async () => {
  const db = await setup();
  const ids = await db.players(14);
  const m = await completed(db, ids);
  const a = await db.admin('admin');
  const p = ids[0];
  assert.deepEqual(await save(db, m, p, 3, 2, 0), { changed: true, created: true, version: 1 }); // eski ekran: sürüm 1
  assert.deepEqual(await correct(db, m, p, a, null, null, 1, true), { changed: true, version: 2 }); // sıfırla
  const r = await raw(db, m, p);
  assert.deepEqual([r.player_goals, r.player_assists, r.admin_goals, r.admin_assists, r.version], [null, null, null, null, 2]);
  // Sıfırlanmış kayıt eski sürümle (1) veya "hiç kayıt yok" sürümüyle (0) yazılamaz.
  await assert.rejects(save(db, m, p, 3, 2, 1), STALE);
  await assert.rejects(save(db, m, p, 7, 7, 0), STALE);
  // Başka cihaz güncel ekranla yeniden oluşturur: sürüm 3 (1'e dönmez).
  const fresh = (await editor(db, p, m))[0];
  assert.deepEqual([fresh.submitted, fresh.version], [false, 2]);
  assert.deepEqual(await save(db, m, p, 5, 4, fresh.version), { changed: true, created: true, version: 3 });
  // Sıfırlamadan önce açılmış ekran (sürüm 1) farklı değerlerle: reddedilir, yeni değerler korunur.
  await assert.rejects(save(db, m, p, 3, 2, 1), STALE);
  await assert.rejects(save(db, m, p, 0, 0, 0), STALE);
  assert.equal(await effective(db, m, p), '5/4');
  assert.equal((await raw(db, m, p)).version, 3);
});

test('ABA 2: oluştur → sıfırla → yeniden oluştur; eski admin ekranı (düzeltme veya sıfırlama) yeni değerleri ezemez', async () => {
  const db = await setup();
  const ids = await db.players(14);
  const m = await completed(db, ids);
  const a = await db.admin('admin');
  const b = await db.admin('admin2');
  const p = ids[0];
  await save(db, m, p, 3, 2, 0); // v1 — iki admin ekranı da v1 ile açık
  await correct(db, m, p, a, null, null, 1, true); // admin A sıfırlar → v2
  await save(db, m, p, 6, 1, 2); // oyuncu yeniden girer → v3
  await assert.rejects(correct(db, m, p, b, 1, null, 1), STALE, 'eski düzeltme');
  await assert.rejects(correct(db, m, p, b, null, null, 1, true), STALE, 'eski sıfırlama yeniden girilen kaydı silemez');
  await assert.rejects(correct(db, m, p, b, 2, 2, 0), STALE, '"kayıt yok" ekranı');
  assert.equal(await effective(db, m, p), '6/1');
  // Admin, sıfırlanmış kayda (kayıt yokmuş gibi) iki değeri birlikte girer; eski ekran bunu da ezemez.
  await correct(db, m, ids[1], a, null, null, 0, true); // kayıt yok: değişiklik yok
  await save(db, m, ids[1], 1, 1, 0); // v1
  await correct(db, m, ids[1], a, null, null, 1, true); // v2
  await assert.rejects(correct(db, m, ids[1], b, 4, null, 2), /gol ve asist birlikte girilmelidir/);
  assert.deepEqual(await correct(db, m, ids[1], b, 4, 0, 2), { changed: true, version: 3 });
  await assert.rejects(correct(db, m, ids[1], a, 9, 9, 1), STALE);
  // Oyuncunun eski ekranı: iki alan da kilitli olduğundan değiştirebileceği bir şey yok → değişiklik yapılmaz.
  assert.deepEqual(await save(db, m, ids[1], 9, 9, 1), { changed: false, created: false, version: 3 });
  assert.equal(await effective(db, m, ids[1]), '4/0');
  const own = (await editor(db, ids[1], m))[0];
  assert.deepEqual([own.submitted, own.goals_locked, own.assists_locked, own.version], [true, true, true, 3]);
});

test('ABA 3: tekrarlanan sıfırlama: zaten sıfırlanmış kayıt değişmez (eski sürümle bile); sürüm yalnızca gerçek değişiklikte artar', async () => {
  const db = await setup();
  const ids = await db.players(14);
  const m = await completed(db, ids);
  const a = await db.admin('admin');
  const b = await db.admin('admin2');
  const p = ids[0];
  await save(db, m, p, 2, 2, 0); // v1
  assert.deepEqual(await correct(db, m, p, a, null, null, 1, true), { changed: true, version: 2 });
  // İki admin aynı anda (ikisi de v1 ekranıyla) sıfırlar; ikincisi ve tekrarlar değişiklik yapmaz, hata da vermez.
  assert.deepEqual(await correct(db, m, p, b, null, null, 1, true), { changed: false, version: 2 });
  assert.deepEqual(await correct(db, m, p, a, null, null, 2, true), { changed: false, version: 2 });
  assert.deepEqual(await correct(db, m, p, a, null, null, 0, true), { changed: false, version: 2 });
  assert.equal((await raw(db, m, p)).version, 2);
  assert.equal(Number((await raw(db, m, p)).admin_by), a, 'son gerçek sıfırlamayı yapan admin (özel)');
  // Sıfırla → gir → sıfırla döngüsünde sürüm hep artar (1, 2, 3, 4, ...): hiçbir sürüm yeniden kullanılmaz.
  const seen = [1, 2];
  for (let i = 0; i < 3; i++) {
    const v = (await editor(db, p, m))[0].version;
    seen.push((await save(db, m, p, i, i, v)).version);
    seen.push((await correct(db, m, p, a, null, null, seen.at(-1)!, true)).version);
  }
  assert.deepEqual(seen, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(Number((await db.one<{ c: number }>('select count(*) as c from player_match_stats')).c), 1, 'tek satır');
  // Yarım sıfırlama mümkün değil (tablo kısıtı).
  await assert.rejects(db.pg.query('update player_match_stats set player_assists = 1 where match_id = $1 and player_id = $2', [m, p]), /check constraint/);
});

test('ABA 4: aynı anda sıfırlama ve oyuncu kaydı (aynı sürümü okumuş): hangisi önce kilitlerse o geçer, diğeri reddedilir', async () => {
  const db = await setup();
  const ids = await db.players(14);
  const m = await completed(db, ids);
  const a = await db.admin('admin');
  const [p, q] = ids;
  // Sıra 1: sıfırlama önce, oyuncunun kaydı (v1) sonra → oyuncu reddedilir, kayıt sıfırlanmış kalır.
  await save(db, m, p, 3, 3, 0);
  await correct(db, m, p, a, null, null, 1, true);
  await assert.rejects(save(db, m, p, 4, 3, 1), STALE);
  assert.equal(await effective(db, m, p), null);
  assert.equal((await editor(db, p, m))[0].submitted, false);
  // Sıra 2: oyuncu önce (v1 → v2), sıfırlama (v1) sonra → sıfırlama reddedilir, oyuncunun yeni değeri korunur.
  await save(db, m, q, 3, 3, 0);
  await save(db, m, q, 4, 3, 1);
  await assert.rejects(correct(db, m, q, a, null, null, 1, true), STALE);
  assert.equal(await effective(db, m, q), '4/3');
  // İlk kayıt yarışı (kayıt yokken iki cihaz, sürüm 0): ilki oluşturur, farklı değerli ikincisi reddedilir.
  await save(db, m, ids[2], 1, 0, 0);
  await assert.rejects(save(db, m, ids[2], 2, 0, 0), STALE);
  assert.equal(await effective(db, m, ids[2]), '1/0');
});

test('ABA 5: sıfırlamadan sonra açıkça 0/0 girilir: "girildi" sayılır (girilmedi ile karışmaz)', async () => {
  const db = await setup();
  const ids = await db.players(14);
  const m = await completed(db, ids);
  const a = await db.admin('admin');
  const p = ids[0];
  await save(db, m, p, 4, 1, 0);
  await correct(db, m, p, a, 2, null, 1); // gol düzeltmesi (v2)
  await correct(db, m, p, a, null, null, 2, true); // sıfırla (v3): düzeltme de kalkar
  assert.deepEqual(await totals(db, p), { played: 1, goals: 0, assists: 0, submitted: 0 });
  let own = (await editor(db, p, m))[0];
  assert.deepEqual([own.submitted, own.goals, own.assists, own.goals_locked, own.version], [false, null, null, false, 3]);
  assert.deepEqual(await save(db, m, p, 0, 0, 3), { changed: true, created: true, version: 4 });
  own = (await editor(db, p, m))[0];
  assert.deepEqual([own.submitted, own.goals, own.assists, own.goals_locked], [true, 0, 0, false]);
  assert.deepEqual(await totals(db, p), { played: 1, goals: 0, assists: 0, submitted: 1 });
  assert.deepEqual(await pub(db, m), [{ player_id: p, goals: 0, assists: 0 }]);
  // Aynı 0/0'ın tekrarı değişiklik yapmaz.
  assert.deepEqual(await save(db, m, p, 0, 0, 4), { changed: false, created: false, version: 4 });
});

test('ABA 6: sıfırlama ve yeniden oluşturmadan sonra krallık, kart ve giriş sayıları doğru', async () => {
  const db = await setup();
  const ids = await db.players(14);
  const a = await db.admin('admin');
  const m1 = await completed(db, ids, 'BLUE', 14);
  const m2 = await completed(db, ids, 'ORANGE', 7);
  const p = ids[0];
  await save(db, m1, p, 3, 1, 0);
  await save(db, m2, p, 2, 2, 0);
  await save(db, m2, ids[1], 1, 0, 0);
  assert.deepEqual(await totals(db, p), { played: 2, goals: 5, assists: 3, submitted: 2 });
  // m2 sıfırlanır: toplamlardan ve giriş sayısından düşer (satır kalsa da).
  await correct(db, m2, p, a, null, null, 1, true);
  assert.deepEqual(await totals(db, p), { played: 2, goals: 3, assists: 1, submitted: 1 });
  assert.deepEqual((await pub(db, m2)).map((r) => r.player_id), [ids[1]], 'maç sayfası: sıfırlanan oyuncu yok');
  const adm = (await db.one<{ r: { player_id: number; player_goals: number | null; admin_goals: number | null; version: number }[] }>('select match_stats_admin($1) as r', [m2])).r;
  const row = adm.find((r) => r.player_id === p)!;
  assert.deepEqual([row.player_goals, row.admin_goals, row.version], [null, null, 2], 'admin ekranı: girilmedi, güncel sürüm');
  assert.equal(adm.filter((r) => r.player_goals !== null || r.admin_goals !== null).length, 1, 'admin: giren oyuncu sayısı 1');
  // Yeniden oluşturma: yalnızca yeni değerler sayılır (eski değer geri gelmez, mükerrer sayım yok).
  await save(db, m2, p, 1, 0, 2);
  assert.deepEqual(await totals(db, p), { played: 2, goals: 4, assists: 1, submitted: 2 });
  // Sıfırlanmış ve kayıtsız oyuncular krallıkta yer almaz: toplamı > 0 olanlar.
  await correct(db, m2, ids[1], a, null, null, 1, true);
  const scorers = await db.rows<{ id: number; goals: number }>('select id, goals from player_goal_stats where goals > 0 order by goals desc');
  assert.deepEqual(scorers.map((r) => [Number(r.id), r.goals]), [[p, 4]]);
  assert.deepEqual(await totals(db, ids[1]), { played: 2, goals: 0, assists: 0, submitted: 0 });
  // Genel Klasman etkilenmez.
  assert.equal((await db.one<{ played: number }>('select played from player_stats where id = $1', [p])).played, 2);
});
