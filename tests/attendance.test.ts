// PR #4: önceki maçın kadrosunu kopyalama, oyuncu katılım bildirimi, admin kadro sürümü ve liderlik tablosu uyumu.
// Gerçek migration dosyaları gömülü PostgreSQL (PGlite) üzerinde çalıştırılır.
import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const DIR = new URL('../supabase/migrations/', import.meta.url);
const FILES = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
const SQL = FILES.map((f) => readFileSync(new URL(f, DIR), 'utf8'));
const STALE = /başka bir kullanıcı tarafından güncellendi/;

type Lists = { blue?: number[]; orange?: number[]; subs?: number[]; away?: number[] };

async function setup(migrations = SQL) {
  const pg = new PGlite();
  await pg.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  // Supabase'deki gibi: public şemada yeni tablo ve fonksiyonlara bu rollere otomatik yetki verilir; migration'lar bunu geri almalı.
  await pg.exec(`alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`);
  for (const sql of migrations) await pg.exec(sql);
  const one = async (sql: string, params: unknown[] = []) => (await pg.query<Record<string, unknown>>(sql, params)).rows[0];

  let n = 0;
  const players = (count: number) =>
    Promise.all(
      Array.from({ length: count }, () => {
        const i = n++;
        return one('select player_login($1, $2, $3) as id', ['Oyuncu', `No${i}`, `5330000${String(i).padStart(3, '0')}`]).then((r) => Number(r.id));
      }),
    );
  const days = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();
  const match = async (date: string) => Number((await one('insert into matches (match_date) values ($1) returning id', [date])).id);
  const version = async (m: number) => Number((await one('select roster_version from matches where id = $1', [m])).roster_version);
  /** Admin kadro kaydı (yeni 7 parametreli save_roster). Sürüm verilmezse güncel sürüm kullanılır. */
  const save = async (m: number, l: Lists, opts: { correction?: boolean; version?: number } = {}) =>
    pg.query('select save_roster($1, $2, $3, $4, $5, $6, $7)', [
      m, l.blue ?? [], l.orange ?? [], l.subs ?? [], l.away ?? [], opts.correction ?? false, opts.version ?? (await version(m)),
    ]);
  const attend = async (m: number, p: number, available: boolean) =>
    String((await one('select set_attendance($1, $2, $3) as team', [m, p, available])).team);
  /** Önizlemedeki kopyalanacak oyuncu listesi (lib/queries.ts getCopySource ile aynı kural). */
  const preview = async (src: number) =>
    (await pg.query<{ id: number }>(
      "select mp.player_id::int as id from match_players mp join players p on p.id = mp.player_id where mp.match_id = $1 and mp.team <> 'UNAVAILABLE' and p.is_active order by 1",
      [src],
    )).rows.map((r) => r.id);
  /** Maç oluşturma; kopyalamada oyuncu listesi verilmezse güncel önizleme kullanılır. */
  const create = async (date: string, copyFrom: number | null = null, sourceVersion: number | null = null, sourcePlayers?: number[] | null) =>
    Number(
      (await one('select create_match($1, $2, $3, $4) as id', [
        date, copyFrom, sourceVersion, sourcePlayers !== undefined ? sourcePlayers : copyFrom === null ? null : await preview(copyFrom),
      ])).id,
    );
  /** Eski uygulama sürümünün kadro kaydı (5 parametreli save_roster). */
  const legacySave = (m: number, blue: number[], orange: number[], subs: number[] = [], correction = false) =>
    pg.query('select save_roster($1, $2, $3, $4, $5)', [m, blue, orange, subs, correction]);
  const team = async (m: number, p: number) => (await one('select team from match_players where match_id = $1 and player_id = $2', [m, p]))?.team ?? null;
  /** Maçın kadrosu: liste -> sıralı oyuncu id'leri. */
  const roster = async (m: number) => {
    const rows = (await pg.query<{ team: string; player_id: number }>('select team, player_id::int from match_players where match_id = $1 order by player_id', [m])).rows;
    const out: Record<string, number[]> = {};
    for (const r of rows) (out[r.team] ??= []).push(r.player_id);
    return out;
  };
  const count = async (m: number, t: string) => Number((await one('select count(*)::int as c from match_players where match_id = $1 and team = $2', [m, t])).c);
  const stats = async () => JSON.stringify((await pg.query('select id, played, wins, draws, losses from player_stats order by id')).rows);
  const matchRow = async (m: number) => one('select status, result, match_date, roster_version from matches where id = $1', [m]);

  /** Geçmiş tarihli, 7/7 kadrolu (+ isteğe bağlı yedek/gelemeyecek) ve sonucu girilmiş maç. */
  const completed = async (date: string, l: Required<Pick<Lists, 'blue' | 'orange'>> & Lists, result = 'BLUE') => {
    const m = await match(date);
    await save(m, l);
    await pg.query('select set_result($1, $2)', [m, result]);
    return m;
  };
  return { pg, one, players, days, match, version, save, attend, create, preview, legacySave, team, roster, count, stats, matchRow, completed };
}

/* ---------------- Önceki maçın kadrosunu kopyalama ---------------- */

test('kopyalama: mavi, turuncu ve yedek atamaları korunur; yeni maç planlanmış ve sonuçsuzdur; kaynak değişmez', async () => {
  const db = await setup();
  const ids = await db.players(16);
  const src = await db.completed(db.days(-7), { blue: ids.slice(0, 7), orange: ids.slice(7, 14), subs: ids.slice(14) }, 'ORANGE');
  const before = { row: await db.matchRow(src), roster: await db.roster(src), stats: await db.stats() };

  const m = await db.create(db.days(1), src, await db.version(src));
  assert.deepEqual(await db.roster(m), { BLUE: ids.slice(0, 7), ORANGE: ids.slice(7, 14), SUBSTITUTE: ids.slice(14) });
  const row = await db.matchRow(m);
  assert.equal(row.status, 'SCHEDULED');
  assert.equal(row.result, null); // sonuç kopyalanmaz
  assert.equal(Number(row.roster_version), 0);
  // Kaynak maç, kadrosu ve istatistikler aynı kalır.
  assert.deepEqual(await db.matchRow(src), before.row);
  assert.deepEqual(await db.roster(src), before.roster);
  assert.equal(await db.stats(), before.stats);
});

test('kopyalama: gelemeyecekler ve pasif oyuncular kopyalanmaz', async () => {
  const db = await setup();
  const ids = await db.players(18);
  const src = await db.completed(db.days(-7), { blue: ids.slice(0, 7), orange: ids.slice(7, 14), subs: ids.slice(14, 16), away: ids.slice(16) });
  await db.pg.query('update players set is_active = false where id = any($1)', [[ids[0], ids[14]]]);

  const m = await db.create(db.days(1), src, await db.version(src));
  assert.deepEqual(await db.roster(m), { BLUE: ids.slice(1, 7), ORANGE: ids.slice(7, 14), SUBSTITUTE: [ids[15]] });
  // Pasifleştirme ve kopyalama oyuncunun genel durumunu veya kaynak kaydı değiştirmez.
  assert.equal(await db.team(src, ids[0]), 'BLUE');
  assert.equal(await db.team(src, ids[16]), 'UNAVAILABLE');
});

test('kopyalama kaynağı: yeni tarihten önceki en son TAMAMLANMIŞ maç; iptal, planlanmış ve sonraki maçlar kullanılmaz', async () => {
  const db = await setup();
  const ids = await db.players(15);
  const day = db.days(-5); // yeni maçın tarihi (geçmişe dönük oluşturma da desteklenir)
  const old = await db.completed(db.days(-21), { blue: ids.slice(0, 7), orange: ids.slice(7, 14), subs: [ids[14]] });
  const cancelled = await db.match(db.days(-14));
  await db.save(cancelled, { blue: [ids[0]] });
  await db.pg.query("update matches set status = 'CANCELLED' where id = $1", [cancelled]);
  const incomplete = await db.match(db.days(-10)); // tarihi geçmiş ama sonucu girilmemiş
  await db.save(incomplete, { orange: [ids[1]] });
  const later = await db.completed(db.days(-2), { blue: ids.slice(7, 14), orange: ids.slice(0, 7) }); // yeni maçtan sonra

  const pick = async (date: string) =>
    (await db.one("select id from matches where status = 'COMPLETED' and match_date < $1 order by match_date desc limit 1", [date]))?.id;
  assert.equal(Number(await pick(day)), old);
  // Önizleme ile aynı kaynak verilmezse (iptal/planlanmış/sonraki maç) reddedilir ve maç oluşmaz.
  for (const wrong of [cancelled, incomplete, later]) {
    await assert.rejects(db.create(day, wrong, 0), /Kopyalanacak önceki maç değişti/);
  }
  assert.equal(Number((await db.one('select count(*)::int as c from matches')).c), 4);
  const m = await db.create(day, old, await db.version(old));
  assert.deepEqual(await db.roster(m), { BLUE: ids.slice(0, 7), ORANGE: ids.slice(7, 14), SUBSTITUTE: [ids[14]] });
});

test('kopyalama: uygun kaynak yoksa kopyalama reddedilir, kopyalamasız oluşturma çalışır; kopyalama kapalıysa kadro boştur', async () => {
  const db = await setup();
  await assert.rejects(db.create(db.days(1), 1, 0), /Kopyalanacak önceki maç değişti/);
  const empty = await db.create(db.days(1));
  assert.deepEqual(await db.roster(empty), {});
  const ids = await db.players(14);
  await db.completed(db.days(-7), { blue: ids.slice(0, 7), orange: ids.slice(7) });
  const noCopy = await db.create(db.days(8)); // kaynak var ama kopyalama seçilmedi
  assert.deepEqual(await db.roster(noCopy), {});
});

test('kopyalama: önizlemeden sonra kaynak kadro düzeltildiyse açık mesajla reddedilir', async () => {
  const db = await setup();
  const ids = await db.players(15);
  const src = await db.completed(db.days(-7), { blue: ids.slice(0, 7), orange: ids.slice(7, 14) });
  const seen = await db.version(src);
  await db.save(src, { blue: ids.slice(0, 7), orange: ids.slice(7, 14), subs: [ids[14]] }, { correction: true });
  await assert.rejects(db.create(db.days(1), src, seen), /Kopyalanacak önceki maç değişti/);
  assert.equal(Number((await db.one('select count(*)::int as c from matches')).c), 1);
  // Güncel önizleme ile başarılı; düzeltilmiş kadro kopyalanır.
  const m = await db.create(db.days(1), src, await db.version(src));
  assert.deepEqual((await db.roster(m)).SUBSTITUTE, [ids[14]]);
});

test('kopyalama atomiktir: kopyalama sırasında hata olursa maç da oluşmaz; aynı tarih iki kez oluşturulamaz', async () => {
  const db = await setup();
  const ids = await db.players(14);
  const src = await db.completed(db.days(-7), { blue: ids.slice(0, 7), orange: ids.slice(7) });
  const v = await db.version(src);
  const day = db.days(1);
  // Kopyalanan satırların eklenmesi sırasında hata oluşturulur.
  await db.pg.exec(`create function fail_copy() returns trigger language plpgsql as $$ begin raise exception 'test hatası'; end $$;
    create trigger fail_copy before insert on match_players for each row execute function fail_copy();`);
  await assert.rejects(db.create(day, src, v), /test hatası/);
  assert.equal(Number((await db.one('select count(*)::int as c from matches')).c), 1);
  await db.pg.exec('drop trigger fail_copy on match_players');

  const m = await db.create(day, src, v);
  await assert.rejects(db.create(day, src, v), /duplicate|unique/); // aynı tarih: mevcut maç ezilmez
  assert.equal(Number((await db.one('select count(*)::int as c from matches')).c), 2);
  assert.equal(Number((await db.one('select count(*)::int as c from match_players where match_id = $1', [m])).c), 14);
  assert.equal(Number((await db.one('select count(distinct player_id)::int as c from match_players where match_id = $1', [m])).c), 14);
});

/* ---------------- Oyuncu katılım bildirimi ---------------- */

test('katılım: mavi, turuncu ve yedek oyuncu gelemeyeceğini bildirir; takım sayıları düşer', async () => {
  const db = await setup();
  const ids = await db.players(16);
  const m = await db.match(db.days(3));
  await db.save(m, { blue: ids.slice(0, 7), orange: ids.slice(7, 14), subs: ids.slice(14) });
  assert.equal(await db.attend(m, ids[0], false), 'UNAVAILABLE');
  assert.equal(await db.attend(m, ids[7], false), 'UNAVAILABLE');
  assert.equal(await db.attend(m, ids[14], false), 'UNAVAILABLE');
  assert.deepEqual(
    [await db.count(m, 'BLUE'), await db.count(m, 'ORANGE'), await db.count(m, 'SUBSTITUTE'), await db.count(m, 'UNAVAILABLE')],
    [6, 6, 1, 3],
  );
  assert.equal(await db.version(m), 4); // kadro kaydı + 3 bildirim
});

test('katılım: gelemeyecek oyuncu tekrar katılınca eski takımına değil yedeğe geçer', async () => {
  const db = await setup();
  const ids = await db.players(8);
  const m = await db.match(db.days(3));
  await db.save(m, { blue: ids.slice(0, 7), orange: [ids[7]] });
  await db.attend(m, ids[0], false);
  assert.equal(await db.attend(m, ids[0], true), 'SUBSTITUTE');
  assert.deepEqual([await db.count(m, 'BLUE'), await db.count(m, 'SUBSTITUTE'), await db.count(m, 'UNAVAILABLE')], [6, 1, 0]);
});

test('katılım: tekrarlanan istekler mükerrer kayıt veya istenmeyen değişiklik oluşturmaz', async () => {
  const db = await setup();
  const ids = await db.players(2);
  const m = await db.match(db.days(3));
  await db.save(m, { blue: [ids[0]], orange: [ids[1]] });
  const v = await db.version(m);
  for (let i = 0; i < 3; i++) assert.equal(await db.attend(m, ids[0], false), 'UNAVAILABLE');
  assert.equal(await db.version(m), v + 1);
  for (let i = 0; i < 3; i++) assert.equal(await db.attend(m, ids[0], true), 'SUBSTITUTE');
  assert.equal(await db.version(m), v + 2);
  // Zaten takımdaki oyuncunun "tekrar katılabilirim" isteği onu yedeğe düşürmez.
  assert.equal(await db.attend(m, ids[1], true), 'ORANGE');
  assert.equal(await db.version(m), v + 2);
  assert.equal(Number((await db.one('select count(*)::int as c from match_players where match_id = $1', [m])).c), 2);
});

test('katılım: kadroda olmayan oyuncu bildirim yapamaz; yalnızca kendi kaydı ve yalnızca o maç değişir', async () => {
  const db = await setup();
  const [a, b, outsider] = await db.players(3);
  const m1 = await db.match(db.days(3));
  const m2 = await db.match(db.days(10));
  await db.save(m1, { blue: [a], orange: [b] });
  await db.save(m2, { blue: [a], orange: [b] });
  await assert.rejects(db.attend(m1, outsider, false), /kadrosunda değilsin/);
  assert.equal(await db.team(m1, outsider), null);
  await db.attend(m1, a, false);
  assert.equal(await db.team(m1, b), 'ORANGE'); // başka oyuncu etkilenmez
  assert.equal(await db.team(m2, a), 'BLUE'); // başka maç etkilenmez
  assert.equal((await db.one('select is_active from players where id = $1', [a])).is_active, true); // genel durum değişmez
});

test('katılım: başlamış, iptal edilmiş, tamamlanmış veya olmayan maçta değiştirilemez', async () => {
  const db = await setup();
  const ids = await db.players(14);
  const started = await db.match(new Date(Date.now() - 60_000).toISOString());
  await db.save(started, { blue: [ids[0]] });
  await assert.rejects(db.attend(started, ids[0], false), /Maç başladığı için/);
  const cancelled = await db.match(db.days(3));
  await db.save(cancelled, { blue: [ids[0]] });
  await db.pg.query("update matches set status = 'CANCELLED' where id = $1", [cancelled]);
  await assert.rejects(db.attend(cancelled, ids[0], false), /İptal edilmiş maç/);
  const done = await db.completed(db.days(-3), { blue: ids.slice(0, 7), orange: ids.slice(7) });
  await assert.rejects(db.attend(done, ids[0], false), /Tamamlanmış maç/);
  await assert.rejects(db.attend(999, ids[0], false), /Maç bulunamadı/);
  for (const m of [started, cancelled, done]) assert.equal(await db.team(m, ids[0]), 'BLUE');
});

/* ---------------- Admin kadro yönetimi ve eşzamanlılık ---------------- */

test('admin: gelemeyecek oyuncunun yerine yedeği alır, gelemeyeceği geri alır ve elle gelemeyecek işaretler', async () => {
  const db = await setup();
  const ids = await db.players(16);
  const m = await db.match(db.days(3));
  await db.save(m, { blue: ids.slice(0, 7), orange: ids.slice(7, 14), subs: ids.slice(14) });
  await db.attend(m, ids[0], false);
  // Yedek (ids[14]) maviye, gelemeyecek listede kalır.
  await db.save(m, { blue: [...ids.slice(1, 7), ids[14]], orange: ids.slice(7, 14), subs: [ids[15]], away: [ids[0]] });
  assert.deepEqual([await db.team(m, ids[14]), await db.team(m, ids[0])], ['BLUE', 'UNAVAILABLE']);
  // Gelemeyecek oyuncu yedeğe geri alınır; bir takım oyuncusu elle gelemeyecek işaretlenir.
  await db.save(m, { blue: [...ids.slice(1, 7), ids[14]], orange: ids.slice(8, 14), subs: [ids[15], ids[0]], away: [ids[7]] });
  assert.deepEqual([await db.team(m, ids[0]), await db.team(m, ids[7])], ['SUBSTITUTE', 'UNAVAILABLE']);
  // Gelemeyecek oyuncu doğrudan takıma da alınabilir.
  await db.save(m, { blue: [...ids.slice(1, 7), ids[14]], orange: [...ids.slice(8, 14), ids[7]], subs: [ids[15], ids[0]] });
  assert.equal(await db.team(m, ids[7]), 'ORANGE');
});

test('eski ekrandan yapılan kadro kaydı, oyuncunun yeni bildirimini sessizce ezemez', async () => {
  const db = await setup();
  const ids = await db.players(15);
  const m = await db.match(db.days(3));
  await db.save(m, { blue: ids.slice(0, 7), orange: ids.slice(7, 14) });
  const opened = await db.version(m); // admin ekranı açar
  await db.attend(m, ids[0], false); // oyuncu bildirir
  // Admin, eski ekranla bir yedek ekleyip kaydetmeye çalışır (ids[0] hâlâ mavide görünüyor).
  await assert.rejects(db.save(m, { blue: ids.slice(0, 7), orange: ids.slice(7, 14), subs: [ids[14]] }, { version: opened }), STALE);
  assert.equal(await db.team(m, ids[0]), 'UNAVAILABLE');
  assert.equal(await db.team(m, ids[14]), null);
  // Güncel sürümle kayıt başarılı.
  await db.save(m, { blue: ids.slice(1, 7), orange: ids.slice(7, 14), subs: [ids[14]], away: [ids[0]] });
  assert.equal(await db.team(m, ids[14]), 'SUBSTITUTE');
});

test('iki admin aynı sürümle kaydederse ikincisi reddedilir; sürüm olmadan kayıt yapılamaz', async () => {
  const db = await setup();
  const ids = await db.players(3);
  const m = await db.match(db.days(3));
  const v = await db.version(m);
  await db.save(m, { blue: [ids[0]] }, { version: v });
  await assert.rejects(db.save(m, { orange: [ids[1]] }, { version: v }), STALE);
  await assert.rejects(db.pg.query('select save_roster($1, $2, $3, $4, $5, $6, $7)', [m, [ids[2]], [], [], [], false, null]), STALE);
  assert.deepEqual(await db.roster(m), { BLUE: [ids[0]] });
});

test('eşzamanlı katılım ve kadro işlemleri: maç satırı kilidiyle sıraya girer, tutarlılık korunur', async () => {
  // PGlite tek bağlantılıdır; gerçek eşzamanlılık PR'daki yerel PostgreSQL testinde iki oturumla doğrulandı.
  // Burada her iki işlemin de maç satırını FOR UPDATE ile kilitlediği ve sürümü artırdığı doğrulanır.
  const db = await setup();
  for (const fn of ['save_roster', 'set_attendance', 'create_match']) {
    const all = (await db.pg.query<{ s: string; n: number }>('select prosrc as s, pronargs::int as n from pg_proc where proname = $1', [fn])).rows;
    assert.ok(all.length > 0);
    // Eski (5 parametreli) save_roster dahil her sürüm maç satırını kilitler.
    for (const { s, n } of all) assert.match(s, /for (update|share)/, `${fn}/${n} kilit kullanmalı`);
  }
  const ids = await db.players(16);
  const m = await db.match(db.days(3));
  await db.save(m, { blue: ids.slice(0, 7), orange: ids.slice(7, 14), subs: ids.slice(14) });
  // Aynı oyuncu için art arda (yarış benzeri) karşıt istekler: son durum tek ve geçerli bir liste.
  await Promise.all([db.attend(m, ids[0], false), db.attend(m, ids[0], true), db.attend(m, ids[0], false)]);
  assert.equal(Number((await db.one('select count(*)::int as c from match_players where match_id = $1 and player_id = $2', [m, ids[0]])).c), 1);
  assert.ok((await db.count(m, 'BLUE')) <= 7 && (await db.count(m, 'ORANGE')) <= 7);
});

test('7 oyuncu sınırı korunur: gelemeyecekler sınıra sayılmaz, dolu takıma 8. oyuncu eklenemez', async () => {
  const db = await setup();
  const ids = await db.players(16);
  const m = await db.match(db.days(3));
  // 7 + 7 + 2 gelemeyecek: geçerli.
  await db.save(m, { blue: ids.slice(0, 7), orange: ids.slice(7, 14), away: ids.slice(14) });
  await assert.rejects(db.save(m, { blue: [...ids.slice(0, 7), ids[14]], orange: ids.slice(7, 14), away: [ids[15]] }), /en fazla 7/);
  await assert.rejects(db.pg.query("update match_players set team = 'BLUE' where match_id = $1 and player_id = $2", [m, ids[14]]), /en fazla 7/);
  // Aynı oyuncu iki listede olamaz (gelemeyecek dahil).
  await assert.rejects(db.save(m, { blue: [ids[0]], away: [ids[0]] }), /yalnızca bir listede/);
  // Pasif oyuncu yeni olarak gelemeyecek listesine de eklenemez.
  const [inactive] = await db.players(1);
  await db.pg.query('update players set is_active = false where id = $1', [inactive]);
  await assert.rejects(db.save(m, { blue: ids.slice(0, 7), orange: ids.slice(7, 14), away: [inactive] }), /Pasif oyuncu/);
  await assert.rejects(db.pg.query("insert into match_players (match_id, player_id, team) values ($1, $2, 'GELMEZ')", [m, inactive]), /check/);
});

/* ---------------- Liderlik tablosu ve sonuç uyumu ---------------- */

test('sonuç: 7/7 takım + gelemeyecekler ile girilir; gelemeyecek ve yedekler istatistik almaz', async () => {
  const db = await setup();
  const ids = await db.players(18);
  const m = await db.match(db.days(3));
  await db.save(m, { blue: ids.slice(0, 7), orange: ids.slice(7, 14), subs: ids.slice(14, 16) });
  await db.attend(m, ids[16 - 1], false); // bir yedek gelemeyecek
  await db.save(m, { blue: ids.slice(0, 7), orange: ids.slice(7, 14), subs: [ids[14]], away: [ids[15], ids[16], ids[17]] });
  await db.pg.query("update matches set match_date = now() - interval '2 hours' where id = $1", [m]);
  await db.pg.query("select set_result($1, 'ORANGE')", [m]);
  const s = async (p: number) => db.one('select played, wins, draws, losses from player_stats where id = $1', [p]);
  assert.deepEqual(await s(ids[0]), { played: 1, wins: 0, draws: 0, losses: 1 });
  assert.deepEqual(await s(ids[7]), { played: 1, wins: 1, draws: 0, losses: 0 });
  for (const p of [ids[14], ids[15], ids[16], ids[17]]) assert.deepEqual(await s(p), { played: 0, wins: 0, draws: 0, losses: 0 });
  // Mavi takımdan biri gelemeyecek olursa sonuç girilemez (6/7).
  const m2 = await db.match(db.days(4));
  await db.save(m2, { blue: ids.slice(0, 7), orange: ids.slice(7, 14) });
  await db.attend(m2, ids[0], false);
  await db.pg.query("update matches set match_date = now() - interval '1 hour' where id = $1", [m2]);
  await assert.rejects(db.pg.query("select set_result($1, 'BLUE')", [m2]), /7 oyuncu/);
});

test('0004 migration: mevcut oyuncu, maç, kadro ve istatistikler değişmez; eski kadro fonksiyonu çalışmaya devam eder', async () => {
  const idx = FILES.indexOf('0004_match_attendance.sql');
  assert.ok(idx > 0);
  const db = await setup(SQL.slice(0, idx)); // 0001-0003: canlı ortamdaki mevcut durum
  const ids = await db.players(16);
  const m = await db.match(db.days(-7));
  await db.pg.query('select save_roster($1, $2, $3, $4, false)', [m, ids.slice(0, 7), ids.slice(7, 14), ids.slice(14)]);
  await db.pg.query("select set_result($1, 'DRAW')", [m]);
  const later = await db.match(db.days(3));
  await db.pg.query('select save_roster($1, $2, $3, $4, false)', [later, ids.slice(0, 7), ids.slice(7, 14), []]);
  const snapshot = async () =>
    JSON.stringify(
      (await db.pg.query(
        `select (select json_agg(p order by id) from players p) pl,
                (select json_agg(json_build_object('id', id, 'date', match_date, 'status', status, 'result', result, 'updated', updated_at) order by id) from matches) ma,
                (select json_agg(x order by id) from match_players x) mp`,
      )).rows,
    );
  const before = { data: await snapshot(), stats: await db.stats() };
  await db.pg.exec(SQL[idx]);
  await db.pg.exec(SQL[idx]); // tekrar çalıştırmak güvenli
  assert.equal(await snapshot(), before.data);
  assert.equal(await db.stats(), before.stats);
  assert.equal(await db.version(m), 0);
  // Eski uygulama sürümü (5 parametreli save_roster) yeni sürüm yayınlanana kadar çalışır.
  await db.pg.query('select save_roster($1, $2, $3, $4, false)', [later, ids.slice(0, 7), ids.slice(7, 14), [ids[15]]]);
  assert.equal(await db.team(later, ids[15]), 'SUBSTITUTE');
  // Kopyalanmış planlanmış kadro istatistikleri değiştirmez.
  await db.create(db.days(10), m, await db.version(m));
  assert.equal(await db.stats(), before.stats);
  // Önceki uygulama sürümünün tüm akışı migration sonrası çalışır: giriş, maç oluşturma (doğrudan insert),
  // kadro kaydı (5 parametre), sonuç ve liderlik tablosu.
  await db.pg.query("select player_login('Yeni', 'Oyuncu', '5339999999')");
  const old = await db.match(new Date(Date.now() - 3_600_000).toISOString());
  await db.pg.query('select save_roster($1, $2, $3, $4, false)', [old, ids.slice(0, 7), ids.slice(7, 14), []]);
  await db.pg.query("select set_result($1, 'BLUE')", [old]);
  assert.deepEqual(await db.one('select played, wins from player_stats where id = $1', [ids[0]]), { played: 2, wins: 1 });
  assert.equal(await db.version(old), 1);
});

test('yeni fonksiyonlar istemci rollerine kapalı, yalnızca sunucuya açık', async () => {
  const db = await setup();
  const fns = ['save_roster(bigint, bigint[], bigint[], bigint[], bigint[], boolean, bigint)', 'set_attendance(bigint, bigint, boolean)', 'create_match(timestamptz, bigint, bigint, bigint[])', 'save_roster(bigint, bigint[], bigint[], bigint[], boolean)'];
  for (const fn of fns) {
    for (const role of ['anon', 'authenticated', 'public']) {
      const r = await db.one(`select has_function_privilege($1, $2, 'execute') as ok`, [role === 'public' ? 'anon' : role, fn]);
      assert.equal(r.ok, false, `${role} ${fn}`);
    }
    assert.equal((await db.one(`select has_function_privilege('service_role', $1, 'execute') as ok`, [fn])).ok, true);
  }
  await db.pg.exec('set role anon');
  await assert.rejects(db.pg.query('select set_attendance(1, 1, false)'), /permission denied/);
  await assert.rejects(db.pg.query('select create_match(now(), null, null, null)'), /permission denied/);
  await assert.rejects(db.pg.query('select roster_version from matches'), /permission denied/);
  await db.pg.exec('reset role; set role authenticated');
  await assert.rejects(db.pg.query('select save_roster(1, null, null, null, null, false, 0)'), /permission denied/);
  await db.pg.exec('reset role');
});

/* ---------------- Eski sürüm (5 parametreli save_roster) ve geri dönüş güvenliği ---------------- */

test('eski kadro kaydı gelemeyecekleri korur, kadro değişince sürümü artırır, değişmeyince artırmaz', async () => {
  const db = await setup();
  const ids = await db.players(16);
  const m = await db.match(db.days(3));
  await db.save(m, { blue: ids.slice(0, 7), orange: ids.slice(7, 14), subs: ids.slice(14) });
  await db.attend(m, ids[0], false);
  const stats = await db.stats();
  const v = await db.version(m);
  // Eski arayüz gelemeyecek oyuncuyu göstermez/göndermez: yedeği maviye alan kayıt.
  await db.legacySave(m, [...ids.slice(1, 7), ids[14]], ids.slice(7, 14), [ids[15]]);
  assert.equal(await db.team(m, ids[0]), 'UNAVAILABLE');
  assert.equal(await db.team(m, ids[14]), 'BLUE');
  assert.equal(await db.version(m), v + 1);
  // Aynı kadroyu tekrar kaydetmek sürümü değiştirmez (açık ekranlar boşuna eskimez).
  await db.legacySave(m, [...ids.slice(1, 7), ids[14]], ids.slice(7, 14), [ids[15]]);
  assert.equal(await db.version(m), v + 1);
  // Yeni sürümde eski sürümle açılmış ekran artık eskidir.
  await assert.rejects(db.save(m, { blue: ids.slice(0, 7), orange: ids.slice(7, 14) }, { version: v }), STALE);
  assert.equal(await db.stats(), stats);
});

test('eski kadro kaydı oyuncunun gelemeyecek bildirimini sessizce ezemez: açık Türkçe hatayla reddedilir', async () => {
  const db = await setup();
  const ids = await db.players(15);
  const m = await db.match(db.days(3));
  await db.save(m, { blue: ids.slice(0, 7), orange: ids.slice(7, 14) });
  // Eski ekran açıldı (ids[0] mavide görünüyor), sonra oyuncu gelemeyeceğini bildirdi.
  await db.attend(m, ids[0], false);
  const v = await db.version(m);
  const before = await db.roster(m);
  for (const lists of [
    [ids.slice(0, 7), ids.slice(7, 14), [ids[14]]], // mavide bırakma
    [ids.slice(1, 7), ids.slice(7, 14), [ids[0]]], // yedeğe alma
  ] as const) {
    await assert.rejects(db.legacySave(m, [...lists[0]], [...lists[1]], [...lists[2]]), /gelemeyeceğini bildiren bir oyuncuyu takıma veya yedeğe alıyor/);
  }
  assert.deepEqual(await db.roster(m), before);
  assert.equal(await db.version(m), v);
});

test('eski kadro kaydı: tamamlanmış maç düzeltmesinde gelemeyecekler korunur, istatistik almaz; diğer kurallar aynı', async () => {
  const db = await setup();
  const ids = await db.players(17);
  const m = await db.completed(db.days(-3), { blue: ids.slice(0, 7), orange: ids.slice(7, 14), away: [ids[16]] }, 'BLUE');
  await db.legacySave(m, ids.slice(0, 7), ids.slice(7, 14), [ids[14]], true);
  assert.equal(await db.team(m, ids[16]), 'UNAVAILABLE');
  assert.deepEqual(await db.one('select played, wins from player_stats where id = $1', [ids[16]]), { played: 0, wins: 0 });
  assert.deepEqual(await db.one('select played, wins from player_stats where id = $1', [ids[0]]), { played: 1, wins: 1 });
  await assert.rejects(db.legacySave(m, ids.slice(0, 7), ids.slice(7, 14)), /yalnızca düzeltme/);
  await assert.rejects(db.legacySave(m, ids.slice(0, 6), ids.slice(7, 14), [], true), /7 oyuncu/);
  await assert.rejects(db.legacySave(m, [...ids.slice(0, 7), ids[15]], ids.slice(7, 14), [], true), /en fazla 7/);
  await assert.rejects(db.legacySave(m, ids.slice(0, 7), ids.slice(7, 14), [ids[0]], true), /yalnızca bir listede/);
});

/* ---------------- Kopyalama önizlemesi: uygun oyuncular değişirse ---------------- */

test('kopyalama: önizlemeden sonra bir oyuncu pasif veya aktif yapılırsa (sürüm değişmeden) reddedilir', async () => {
  const db = await setup();
  const ids = await db.players(15);
  const src = await db.completed(db.days(-7), { blue: ids.slice(0, 7), orange: ids.slice(7, 14), subs: [ids[14]] });
  const v = await db.version(src);
  const shown = await db.preview(src);
  assert.equal(shown.length, 15);

  await db.pg.query('update players set is_active = false where id = $1', [ids[3]]);
  assert.equal(await db.version(src), v); // sürüm değişmez: bu yüzden oyuncu listesi de karşılaştırılır
  await assert.rejects(db.create(db.days(1), src, v, shown), /Kopyalanacak oyuncu listesi değişti/);
  assert.equal(Number((await db.one('select count(*)::int as c from matches')).c), 1);
  // Yenilenen önizleme ile pasif oyuncu kopyalanmadan oluşur; kopyalanan liste önizlemeyle birebir aynıdır.
  const fresh = await db.preview(src);
  const m = await db.create(db.days(1), src, v, fresh);
  assert.deepEqual(Object.values(await db.roster(m)).flat().sort((a, b) => a - b), fresh);
  assert.equal(await db.team(m, ids[3]), null);

  // Tersi: önizlemede pasif görünen oyuncu sonradan aktif yapılırsa da reddedilir.
  await db.pg.query('update players set is_active = true where id = $1', [ids[3]]);
  await assert.rejects(db.create(db.days(8), src, v, fresh), /Kopyalanacak oyuncu listesi değişti/);
  // Liste eksik/boş gönderilirse de reddedilir.
  await assert.rejects(db.create(db.days(8), src, v, null), /Kopyalanacak oyuncu listesi değişti/);
  await assert.rejects(db.create(db.days(8), src, v, []), /Kopyalanacak oyuncu listesi değişti/);
  // Sıra önemsizdir; aynı küme kabul edilir.
  await db.create(db.days(8), src, v, [...(await db.preview(src))].reverse());
});

test('eksik veya hatalı girdiler veritabanında da reddedilir (sürüm, katılım yönü)', async () => {
  const db = await setup();
  const [a] = await db.players(1);
  const m = await db.match(db.days(3));
  await db.save(m, { blue: [a] });
  await assert.rejects(db.pg.query('select set_attendance($1, $2, null)', [m, a]), /Geçersiz işlem/);
  await assert.rejects(db.pg.query('select save_roster($1, $2, $3, $4, $5, $6, $7)', [m, [a], [], [], [], false, null]), STALE);
  assert.equal(await db.team(m, a), 'BLUE');
});
