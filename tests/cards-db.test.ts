// PR #9: 0006_player_cards.sql gerçek fonksiyonlarla (PGlite). Kart kaydı, kalibrasyon, görünürlük, yetkiler,
// eşzamanlılık ve mevcut verinin korunması.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OUTFIELD_SKILLS, GK_SKILLS, overallRating, type PublicCard } from '../lib/cards.ts';
import { FILES, SQL, setup, type Db } from './pglite.ts';

const eights = Object.fromEntries(OUTFIELD_SKILLS.map((s) => [s, 8]));
const gk7 = Object.fromEntries(GK_SKILLS.map((s) => [s, 7]));

type Saved = { created: boolean; name: string; primary: string; jersey: number | null; version: number };
const save = (db: Db, p: number, o: { nickname?: string | null; jersey?: number | null; primary?: string; secondary?: string | null; foot?: string; skills?: object; version?: number } = {}) =>
  db
    .one<{ r: Saved }>('select save_player_card($1, $2, $3, $4, $5, $6, $7::jsonb, $8) as r', [
      p,
      o.nickname ?? null,
      o.jersey ?? null,
      o.primary ?? 'MID',
      o.secondary ?? null,
      o.foot ?? 'RIGHT',
      JSON.stringify(o.skills ?? eights),
      o.version ?? 0,
    ])
    .then((x) => x.r);
const calibrate = (db: Db, p: number, admin: number, overrides: object, version: number, reset = false) =>
  db.one<{ r: { changed: number; version: number } }>('select calibrate_player_card($1, $2, $3::jsonb, $4, $5) as r', [p, admin, JSON.stringify(overrides), reset, version]).then((x) => x.r);
const card = (db: Db, p: number) => db.one<PublicCard>('select * from player_cards_public where player_id = $1', [p]);
const skills = (db: Db, p: number) =>
  db.rows<{ skill: string; self_value: number | null; admin_value: number | null; admin_by: number | null; admin_at: string | null }>(
    'select skill, self_value, admin_value, admin_by, admin_at from player_skills where player_id = $1 order by skill',
    [p],
  );

test('migration 0006/0007 yalnızca ekler ve tekrar çalıştırılabilir; mevcut oyuncu, maç, kadro, admin ve abonelik verisi değişmez', async () => {
  const old = FILES.filter((f) => f < '0006');
  const db = await setup(old);
  const ids = await db.players(15);
  const m = await db.match();
  await db.pg.query('select save_roster($1, $2, $3, $4, $5, $6, $7)', [m, ids.slice(0, 7), ids.slice(7, 14), [ids[14]], [], false, 0]);
  const done = await db.match(new Date(Date.now() - 86_400_000 * 7).toISOString());
  await db.pg.query('select save_roster($1, $2, $3, $4, $5, $6, $7)', [done, ids.slice(0, 7), ids.slice(7, 14), [], [], false, 0]);
  await db.pg.query("select set_result($1, 'DRAW')", [done]);
  const a = await db.admin('admin');
  await db.pg.query("insert into push_subscriptions (admin_id, endpoint, p256dh, auth) values ($1, 'https://fcm.googleapis.com/x', $2, $3)", [a, `B${'a'.repeat(86)}`, 'A'.repeat(22)]);
  const dump = async () =>
    (await db.pg.query(`select
      (select json_agg(t order by id) from players t) as p,
      (select json_agg(t order by id) from matches t) as m,
      (select json_agg(t order by id) from match_players t) as mp,
      (select json_agg(t order by id) from admins t) as a,
      (select json_agg(t order by id) from push_subscriptions t) as s,
      (select json_agg(t order by id) from player_stats t) as st`)).rows[0];
  const before = await dump();
  for (let i = 0; i < 2; i++) for (const f of FILES.filter((f) => f >= '0006')) await db.pg.exec(SQL[f]);
  assert.deepEqual(await dump(), before, 'veri ve istatistikler aynı');
  // Kartı olmayan oyuncu geçerli; mevcut 7+7 maç tamamlanmış olarak işaretlenir (yalnızca yeni tabloda).
  assert.equal(Number((await db.one<{ c: number }>('select count(*) as c from player_cards')).c), 0);
  assert.deepEqual((await db.rows<{ match_id: number }>('select match_id from match_roster_marks order by 1')).map((r) => Number(r.match_id)), [m, done]);
  assert.equal(Number((await db.one<{ c: number }>('select count(*) as c from admin_notification_prefs')).c), 0, 'satır yok = tüm kategoriler açık');
  // Yayındaki sürümün kullandığı fonksiyonlar çalışmaya devam eder.
  await db.pg.query('select save_roster_event($1, $2, $3, $4, $5, $6, $7)', [m, ids.slice(0, 7), ids.slice(7, 14), [], [ids[14]], false, 1]);
  await db.pg.query('select set_attendance_event($1, $2, true)', [m, ids[14]]);
  await db.pg.query('select player_login($1, $2, $3)', ['Yeni', 'Oyuncu', '5359999999']);
});

test('RLS ve yetkiler: anon/authenticated kart tablolarına, görünüme ve fonksiyonlara erişemez; yalnızca sunucu', async () => {
  const db = await setup();
  const [p] = await db.players(1);
  const a = await db.admin('admin');
  await save(db, p);
  for (const t of ['player_cards', 'player_skills', 'admin_notification_prefs', 'match_roster_marks']) {
    assert.equal((await db.one<{ r: boolean }>('select relrowsecurity as r from pg_class where relname = $1', [t])).r, true, t);
  }
  for (const role of ['anon', 'authenticated']) {
    await db.pg.exec(`set role ${role}`);
    for (const q of [
      'select * from player_cards',
      'select * from player_skills',
      'select * from player_cards_public',
      'select * from admin_notification_prefs',
      'select * from match_roster_marks',
      `update player_skills set admin_value = 10`,
      `insert into admin_notification_prefs (admin_id) values (${a})`,
      `select save_player_card(${p}, null, null, 'MID', null, 'RIGHT', '{}'::jsonb, 1)`,
      `select calibrate_player_card(${p}, ${a}, '{}'::jsonb, true, 1)`,
      'select register_player($$A$$, $$B$$, $$5350001111$$)',
      'select set_result_change(1, $$BLUE$$)',
      'select set_match_status_change(1, $$SCHEDULED$$, $$CANCELLED$$)',
      'select roster_state(1)',
    ]) {
      await assert.rejects(db.pg.query(q), /permission denied/, `${role}: ${q}`);
    }
    await db.pg.exec('reset role');
  }
  await db.pg.exec('set role service_role');
  assert.equal((await db.rows('select * from player_cards_public')).length, 1);
  await db.pg.exec('reset role');
});

test('kart oluşturma: ilk TAM kayıtta created = true (bir kez); sonraki güncellemeler, lakap/numara değişikliği false', async () => {
  const db = await setup();
  const [p] = await db.players(1);
  // Eksik (taslak) kayıt: kart oluşur ama tamamlanmaz, bildirim yok.
  const draft = await save(db, p, { skills: { ...eights, technique: null } });
  assert.deepEqual([draft.created, draft.version], [false, 1]);
  assert.equal((await card(db, p)).completed, false);
  const first = await save(db, p, { jersey: 10, version: 1 });
  assert.deepEqual(first, { created: true, name: 'Oyuncu No0', primary: 'MID', jersey: 10, version: 2 });
  assert.equal((await card(db, p)).completed, true);
  for (const o of [{ nickname: 'Maestro' }, { jersey: 7 }, { primary: 'FWD' }, { skills: { ...eights, speed: 9 } }]) {
    const v = Number((await db.one<{ v: number }>('select version as v from player_cards where player_id = $1', [p])).v);
    assert.equal((await save(db, p, { ...o, version: v })).created, false, JSON.stringify(o));
  }
  // Tamamlanmış kart sonradan eksik bırakılsa ve yeniden tamamlansa da ikinci "oluşturuldu" yok.
  let v = Number((await db.one<{ v: number }>('select version as v from player_cards where player_id = $1', [p])).v);
  await save(db, p, { skills: { ...eights, speed: null }, version: v });
  assert.equal((await save(db, p, { version: v + 1 })).created, false);
  v = Number((await db.one<{ v: number }>('select version as v from player_cards where player_id = $1', [p])).v);
  assert.equal(v, 8);
});

test('veritabanı kısıtları: lakap (25, HTML/kontrol karakteri), forma 1-99, mevki/ayak, alternatif ≠ ana, beceri 1-10', async () => {
  const db = await setup();
  const [p, q] = await db.players(2);
  await assert.rejects(save(db, p, { nickname: 'ş'.repeat(26) }), /check/);
  await assert.rejects(save(db, p, { nickname: '<script>' }), /check/);
  await assert.rejects(save(db, p, { nickname: ' bosluk' }), /check/);
  await assert.rejects(save(db, p, { nickname: 'a\nb' }), /check/);
  await assert.rejects(save(db, p, { jersey: 0 }), /check/);
  await assert.rejects(save(db, p, { jersey: 100 }), /check/);
  await assert.rejects(save(db, p, { primary: 'XX' }), /check/);
  await assert.rejects(save(db, p, { foot: 'SAG' }), /check/);
  await assert.rejects(save(db, p, { secondary: 'MID' }), /check/);
  await assert.rejects(db.pg.query(`select save_player_card($1, null, null, null, null, 'RIGHT', '{}'::jsonb, 0)`, [p]), /Mevki ve tercih edilen ayak/);
  await assert.rejects(save(db, p, { skills: { ...eights, speed: 11 } }), /1 ile 10/);
  await assert.rejects(save(db, p, { skills: { ...eights, speed: 7.5 } }), /1 ile 10/);
  await assert.rejects(save(db, p, { skills: { ...eights, speed: '7' } }), /1 ile 10/);
  await assert.rejects(save(db, p, { skills: { overall: 99 } }), /Geçersiz beceri/);
  await assert.rejects(save(db, p, { skills: [] }), /Geçersiz beceri puanları/);
  await assert.rejects(save(db, 99999), /Oyuncu bulunamadı/);
  // Hata sonrası hiçbir şey kaydedilmez.
  assert.equal(Number((await db.one<{ c: number }>('select count(*) as c from player_cards')).c), 0);
  // Aynı forma numarası iki oyuncuda olabilir; Türkçe lakap.
  await save(db, p, { jersey: 10, nickname: 'Çılgın Şövalye' });
  await save(db, q, { jersey: 10 });
  assert.equal((await card(db, p)).nickname, 'Çılgın Şövalye');
});

test('mevki değişikliği puan kaybettirmez: kaleci ↔ saha geçişinde diğer gruptaki puanlar korunur', async () => {
  const db = await setup();
  const [p] = await db.players(1);
  await save(db, p, { primary: 'DEF', skills: { ...eights, ...gk7 } }); // kaleci puanları gönderilse de yazılmaz
  assert.equal((await skills(db, p)).length, 7);
  await save(db, p, { primary: 'GK', skills: { ...gk7, speed: 1 }, version: 1 });
  const s = await skills(db, p);
  assert.equal(s.length, 12);
  assert.equal(s.find((x) => x.skill === 'speed')?.self_value, 8, 'saha puanı korunur (GK kaydında yazılmaz)');
  const c = await card(db, p);
  assert.equal(c.completed, true);
  assert.equal(overallRating('GK', c.skills), 70);
  await save(db, p, { primary: 'FWD', skills: {}, version: 2 });
  assert.equal(overallRating('FWD', (await card(db, p)).skills), 80, 'geri dönünce saha puanları aynen');
});

test('kalibrasyon: admin değeri etkin değer olur; oyuncu değeri korunur; oyuncu kalibre beceriyi değiştiremez (doğrudan istek dahil)', async () => {
  const db = await setup();
  const [p] = await db.players(1);
  const a = await db.admin('admin');
  await save(db, p);
  const r = await calibrate(db, p, a, { shooting: 5, passing: 9 }, 1);
  assert.deepEqual(r, { changed: 2, version: 2 });
  const s = await skills(db, p);
  const shooting = s.find((x) => x.skill === 'shooting')!;
  assert.deepEqual([shooting.self_value, shooting.admin_value, Number(shooting.admin_by)], [8, 5, a]);
  assert.ok(shooting.admin_at, 'zaman kaydı');
  const c = await card(db, p);
  assert.equal(c.skills.shooting, 5);
  assert.equal(c.skills.passing, 9);
  // Herkese açık görünümde yalnızca etkin değer: asıl değer, admin değeri, kim/ne zaman sütunu yok.
  assert.deepEqual(Object.keys(c).sort(), ['completed', 'jersey_number', 'nickname', 'player_id', 'preferred_foot', 'primary_position', 'secondary_position', 'skills']);
  assert.ok(!JSON.stringify(c).includes('"self') && !JSON.stringify(c).includes('admin'));
  // Oyuncu kaydı (doğrudan istekle 10 gönderse de) kalibre becerileri değiştiremez; diğerleri değişir.
  await save(db, p, { skills: { ...eights, shooting: 10, passing: 1, speed: 3 }, version: 2 });
  const after = await skills(db, p);
  assert.deepEqual(
    ['shooting', 'passing', 'speed'].map((k) => after.find((x) => x.skill === k)).map((x) => [x?.self_value, x?.admin_value]),
    [[8, 5], [8, 9], [3, null]],
  );
  // Mevki değiştirip geri dönmek de kalibrasyonu aşmaz.
  await save(db, p, { primary: 'GK', skills: gk7, version: 3 });
  await save(db, p, { primary: 'MID', skills: { ...eights, shooting: 10 }, version: 4 });
  assert.equal((await card(db, p)).skills.shooting, 5);
  // Kalibrasyon kart oluşturma bildirimi üretmez (completed_at değişmez).
  const at = (await db.one<{ c: string }>('select completed_at as c from player_cards where player_id = $1', [p])).c;
  await calibrate(db, p, a, { speed: 6 }, 5);
  assert.deepEqual((await db.one<{ c: string }>('select completed_at as c from player_cards where player_id = $1', [p])).c, at);
});

test('kalibrasyon kaldırma ve sıfırlama: oyuncunun asıl değeri geri gelir ve tekrar düzenlenebilir', async () => {
  const db = await setup();
  const [p] = await db.players(1);
  const a = await db.admin('admin');
  const b = await db.admin('admin2');
  await save(db, p);
  await calibrate(db, p, a, { shooting: 5, passing: 9, speed: 2 }, 1);
  // Tek beceri kaldırılır.
  assert.equal((await calibrate(db, p, b, { shooting: null }, 2)).changed, 1);
  assert.equal((await card(db, p)).skills.shooting, 8);
  assert.equal(Number((await skills(db, p)).find((x) => x.skill === 'shooting')?.admin_by), b, 'son işlem yapan admin kaydedilir');
  await save(db, p, { skills: { ...eights, shooting: 6 }, version: 3 });
  assert.equal((await card(db, p)).skills.shooting, 6, 'kaldırıldıktan sonra oyuncu düzenleyebilir');
  // Değişmeyen değer tekrar kaydedilirse değişiklik sayılmaz; hiç kaydı olmayan beceride "kaldır" satır oluşturmaz.
  assert.equal((await calibrate(db, p, a, { passing: 9, reflexes: null }, 4)).changed, 0);
  assert.equal((await skills(db, p)).some((x) => x.skill === 'reflexes'), false);
  // Tümünü sıfırla.
  assert.equal((await calibrate(db, p, a, {}, 5, true)).changed, 2);
  assert.deepEqual((await skills(db, p)).filter((x) => x.admin_value !== null), []);
  assert.equal(overallRating('MID', (await card(db, p)).skills), overallRating('MID', { ...eights, shooting: 6 }));
  // Kartı olmayan oyuncu kalibre edilemez; geçersiz değer reddedilir, hiçbir şey yazılmaz.
  const [q] = await db.players(1);
  await assert.rejects(calibrate(db, q, a, { speed: 5 }, 0), /henüz oluşturulmadı/);
  await assert.rejects(calibrate(db, p, a, { speed: 0 }, 6), /1 ile 10/);
  await assert.rejects(calibrate(db, p, a, { speed: 5, bogus: 3 }, 6), /Geçersiz beceri/);
  assert.equal((await card(db, p)).skills.speed, 8);
});

test('eşzamanlı düzenleme sessizce ezilmez: eski sürümle oyuncu veya admin kaydı reddedilir', async () => {
  const db = await setup();
  const [p] = await db.players(1);
  const a = await db.admin('admin');
  const b = await db.admin('admin2');
  await save(db, p); // v1
  // Oyuncu ekranı v1 ile açık; admin kalibre eder (v2). Oyuncunun eski ekranı reddedilir.
  await calibrate(db, p, a, { speed: 4 }, 1);
  await assert.rejects(save(db, p, { skills: { ...eights, technique: 2 }, version: 1 }), /başka bir işlemle güncellendi/);
  // İki admin aynı ekranla: ilki başarılı, ikincisi reddedilir.
  await calibrate(db, p, a, { speed: 5 }, 2);
  await assert.rejects(calibrate(db, p, b, { speed: 9 }, 2), /başka bir işlemle güncellendi/);
  // Admin ekranı açıkken oyuncu kaydeder: admin reddedilir.
  await save(db, p, { version: 3 });
  await assert.rejects(calibrate(db, p, a, { speed: 6 }, 3), /başka bir işlemle güncellendi/);
  assert.equal((await card(db, p)).skills.speed, 5);
  // Yeni kart: istemci 0 dışında sürüm gönderirse reddedilir.
  const [q] = await db.players(1);
  await assert.rejects(save(db, q, { version: 5 }), /başka bir işlemle güncellendi/);
});

test('istatistik kuralları: player_stats (liderlik tablosu) yalnızca tamamlanmış maçlarda Mavi/Turuncu; düzeltme otomatik yansır', async () => {
  const db = await setup();
  const ids = await db.players(17);
  const past = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
  const m1 = await db.match(past(14));
  const m2 = await db.match(past(7));
  const cancelled = await db.match(past(3));
  const upcoming = await db.match();
  for (const m of [m1, m2, cancelled, upcoming]) {
    await db.pg.query('select save_roster($1, $2, $3, $4, $5, $6, $7)', [m, ids.slice(0, 7), ids.slice(7, 14), [ids[14]], [ids[15]], false, 0]);
  }
  await db.pg.query("select set_result($1, 'BLUE')", [m1]);
  await db.pg.query("select set_result($1, 'DRAW')", [m2]);
  await db.pg.query("update matches set status = 'CANCELLED' where id = $1", [cancelled]);
  const st = async (p: number) => db.one<{ played: number; wins: number; draws: number; losses: number }>('select played, wins, draws, losses from player_stats where id = $1', [p]);
  assert.deepEqual(await st(ids[0]), { played: 2, wins: 1, draws: 1, losses: 0 });
  assert.deepEqual(await st(ids[7]), { played: 2, wins: 0, draws: 1, losses: 1 });
  assert.deepEqual(await st(ids[14]), { played: 0, wins: 0, draws: 0, losses: 0 }, 'yedek sayılmaz');
  assert.deepEqual(await st(ids[15]), { played: 0, wins: 0, draws: 0, losses: 0 }, 'gelemeyecek sayılmaz');
  assert.deepEqual(await st(ids[16]), { played: 0, wins: 0, draws: 0, losses: 0 }, 'hiç oynamamış');
  // Sonuç düzeltmesi (set_result_change ile) istatistiğe otomatik yansır.
  await db.pg.query("select set_result_change($1, 'ORANGE')", [m1]);
  assert.deepEqual(await st(ids[0]), { played: 2, wins: 0, draws: 1, losses: 1 });
  // getPlayerProfile ile aynı form sorgusu (tamamlanmış maç, Mavi/Turuncu).
  const form = await db.rows<{ team: string; result: string }>(
    "select mp.team, m.result from match_players mp join matches m on m.id = mp.match_id where mp.player_id = $1 and mp.team in ('BLUE','ORANGE') and m.status = 'COMPLETED'",
    [ids[14]],
  );
  assert.deepEqual(form, []);
});
