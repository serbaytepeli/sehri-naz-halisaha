// Veritabanı iş kuralları, gerçek migration dosyası gömülü PostgreSQL (PGlite) üzerinde test edilir.
import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { resultBlockReason, rosterChanged, type Roster } from '../lib/utils.ts';

// Tüm migration'lar sırayla uygulanır (canlı ortamdaki sırayla aynı).
const DIR = new URL('../supabase/migrations/', import.meta.url);
const MIGRATIONS = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort().map((f) => readFileSync(new URL(f, DIR), 'utf8'));

async function setup() {
  const pg = new PGlite();
  await pg.exec('create role anon; create role authenticated; create role service_role;'); // Supabase'deki roller
  for (const sql of MIGRATIONS) await pg.exec(sql);

  const one = async (sql: string, params: unknown[] = []) => (await pg.query<Record<string, unknown>>(sql, params)).rows[0];
  const login = async (first: string, last: string, phone: string) => Number((await one('select player_login($1, $2, $3) as id', [first, last, phone])).id);
  const players = async (n: number, offset = 0) =>
    Promise.all(Array.from({ length: n }, (_, i) => login('Oyuncu', `No${offset + i}`, `5320000${String(offset + i).padStart(3, '0')}`)));
  let day = 1;
  const match = async () => Number((await one('insert into matches (match_date) values ($1) returning id', [`2026-01-${String(day++).padStart(2, '0')}T22:00:00+03`])).id);
  const roster = (m: number, blue: number[], orange: number[], subs: number[] = [], correction = false) =>
    pg.query('select save_roster($1, $2, $3, $4, $5)', [m, blue, orange, subs, correction]);
  const result = (m: number, r: string) => pg.query('select set_result($1, $2)', [m, r]);
  const stats = async (id: number) => one('select played, wins, draws, losses from player_stats where id = $1', [id]);
  const team = async (m: number, p: number) => (await one('select team from match_players where match_id = $1 and player_id = $2', [m, p]))?.team;

  /** 14 oyuncu + 2 yedekli hazır maç. */
  const fullMatch = async () => {
    const ids = await players(16);
    const m = await match();
    await roster(m, ids.slice(0, 7), ids.slice(7, 14), ids.slice(14));
    return { m, blue: ids[0], orange: ids[7], sub: ids[14], ids };
  };
  return { pg, one, login, players, match, roster, result, stats, team, fullMatch };
}

const record = (played: number, wins: number, draws: number, losses: number) => ({ played, wins, draws, losses });

test('oyuncu kaydı ve mevcut oyuncunun girişi', async () => {
  const db = await setup();
  const id = await db.login('Ahmet', 'Yılmaz', '5321234567');
  assert.ok(id > 0);
  assert.equal(await db.login('Ahmet', 'Yılmaz', '5321234567'), id);
  assert.equal((await db.one('select count(*)::int as n from players')).n, 1);
});

test('aynı telefon numarasıyla mükerrer kayıt yapılamaz, mevcut kayıt değişmez', async () => {
  const db = await setup();
  await db.login('Ahmet', 'Yılmaz', '5321234567');
  await assert.rejects(db.login('Mehmet', 'Kaya', '5321234567'), /farklı bir ad soyad/);
  await assert.rejects(db.pg.query("insert into players (first_name, last_name, phone) values ('A', 'B', '5321234567')"));
  assert.deepEqual(await db.one('select count(*)::int as n, min(first_name) as f from players'), { n: 1, f: 'Ahmet' });
});

test('anonim istemciler tablolara ve fonksiyonlara erişemez', async () => {
  const db = await setup();
  await db.pg.exec('set role anon');
  await assert.rejects(db.pg.query('select * from players'), /permission denied/);
  await assert.rejects(db.pg.query('select * from player_stats'), /permission denied/);
  await assert.rejects(db.pg.query("select player_login('A', 'B', '5321234567')"), /permission denied/);
  await assert.rejects(db.pg.query("select set_result(1, 'BLUE')"), /permission denied/);
  await db.pg.exec('reset role; set role authenticated');
  await assert.rejects(db.pg.query('select save_roster(1, null, null, null, false)'), /permission denied/);
});

test('bir oyuncu iki takımda veya iki listede bulunamaz', async () => {
  const db = await setup();
  const [a, b] = await db.players(2);
  const m = await db.match();
  await assert.rejects(db.roster(m, [a], [a]), /yalnızca bir listede/);
  await assert.rejects(db.roster(m, [a, b], [], [b]), /yalnızca bir listede/);
});

test('takım başına en fazla 7 oyuncu', async () => {
  const db = await setup();
  const ids = await db.players(8);
  const m = await db.match();
  await assert.rejects(db.roster(m, ids, []), /en fazla 7/);
  await db.roster(m, ids.slice(0, 7), []);
  // Doğrudan eklemede de tetikleyici engeller.
  await assert.rejects(db.pg.query("insert into match_players (match_id, player_id, team) values ($1, $2, 'BLUE')", [m, ids[7]]), /en fazla 7/);
});

test('yedek oyuncu asıl kadroya alınabilir', async () => {
  const db = await setup();
  const { m, ids, sub } = await db.fullMatch();
  assert.equal(await db.team(m, sub), 'SUBSTITUTE');
  // ids[0] yedeğe iner, yedek mavi takıma geçer.
  await db.roster(m, [sub, ...ids.slice(1, 7)], ids.slice(7, 14), [ids[0], ids[15]]);
  assert.equal(await db.team(m, sub), 'BLUE');
  assert.equal(await db.team(m, ids[0]), 'SUBSTITUTE');
});

test('mavi takım kazanır; yedekler istatistiğe dahil edilmez', async () => {
  const db = await setup();
  const { m, blue, orange, sub } = await db.fullMatch();
  await db.result(m, 'BLUE');
  assert.equal((await db.one('select status from matches where id = $1', [m])).status, 'COMPLETED');
  assert.deepEqual(await db.stats(blue), record(1, 1, 0, 0));
  assert.deepEqual(await db.stats(orange), record(1, 0, 0, 1));
  assert.deepEqual(await db.stats(sub), record(0, 0, 0, 0));
});

test('turuncu takım kazanır', async () => {
  const db = await setup();
  const { m, blue, orange } = await db.fullMatch();
  await db.result(m, 'ORANGE');
  assert.deepEqual(await db.stats(blue), record(1, 0, 0, 1));
  assert.deepEqual(await db.stats(orange), record(1, 1, 0, 0));
});

test('beraberlikte iki takım da beraberlik alır', async () => {
  const db = await setup();
  const { m, blue, orange } = await db.fullMatch();
  await db.result(m, 'DRAW');
  assert.deepEqual(await db.stats(blue), record(1, 0, 1, 0));
  assert.deepEqual(await db.stats(orange), record(1, 0, 1, 0));
});

test('tamamlanmamış ve iptal edilen maçlar istatistiğe dahil edilmez', async () => {
  const db = await setup();
  const { m, blue } = await db.fullMatch();
  assert.deepEqual(await db.stats(blue), record(0, 0, 0, 0));
  await db.pg.query("update matches set status = 'CANCELLED' where id = $1", [m]);
  await assert.rejects(db.result(m, 'BLUE'), /İptal edilmiş/);
  assert.deepEqual(await db.stats(blue), record(0, 0, 0, 0));
});

test('sonuç için her iki takımda 7 oyuncu gerekir', async () => {
  const db = await setup();
  const ids = await db.players(13);
  const m = await db.match();
  await db.roster(m, ids.slice(0, 7), ids.slice(7));
  await assert.rejects(db.result(m, 'BLUE'), /7 oyuncu/);
});

test('sonuç düzeltilebilir ve tekrar kaydedilmesi istatistiği bozmaz', async () => {
  const db = await setup();
  const { m, blue, orange } = await db.fullMatch();
  await db.result(m, 'BLUE');
  await db.result(m, 'BLUE');
  assert.deepEqual(await db.stats(blue), record(1, 1, 0, 0));
  await db.result(m, 'ORANGE');
  assert.deepEqual(await db.stats(blue), record(1, 0, 0, 1));
  assert.deepEqual(await db.stats(orange), record(1, 1, 0, 0));
});

test('tamamlanan maçın kadrosu yalnızca açık düzeltmeyle değişir ve istatistik yeniden hesaplanır', async () => {
  const db = await setup();
  const { m, ids, blue, sub } = await db.fullMatch();
  await db.result(m, 'BLUE');
  const corrected = [sub, ...ids.slice(1, 7)];
  await assert.rejects(db.roster(m, corrected, ids.slice(7, 14), [blue]), /düzeltme/);
  await assert.rejects(db.roster(m, ids.slice(1, 7), ids.slice(7, 14), [], true), /7 oyuncu/);
  await db.roster(m, corrected, ids.slice(7, 14), [blue], true);
  assert.deepEqual(await db.stats(blue), record(0, 0, 0, 0));
  assert.deepEqual(await db.stats(sub), record(1, 1, 0, 0));
});

test('aynı tarih ve saatte mükerrer maç oluşturulamaz', async () => {
  const db = await setup();
  await db.pg.query("insert into matches (match_date) values ('2026-01-07T22:00:00+03')");
  await assert.rejects(db.pg.query("insert into matches (match_date) values ('2026-01-07T19:00:00Z')"), /duplicate key/);
});

test('tamamlanmış ve tamamlanmamış maçları olan oyuncuda yalnızca tamamlananlar sayılır', async () => {
  const db = await setup();
  const ids = await db.players(14);
  const [blue, orange] = [ids.slice(0, 7), ids.slice(7)];
  const done = await db.match();
  await db.roster(done, blue, orange);
  await db.result(done, 'BLUE');
  const scheduled = await db.match();
  await db.roster(scheduled, orange, blue); // takımlar ters: tamamlanmamış maç sayılsaydı sonuç değişirdi
  const cancelled = await db.match();
  await db.roster(cancelled, orange, blue);
  await db.pg.query("update matches set status = 'CANCELLED' where id = $1", [cancelled]);
  const draw = await db.match();
  await db.roster(draw, blue, orange);
  await db.result(draw, 'DRAW');

  assert.deepEqual(await db.stats(ids[0]), record(2, 1, 1, 0));
  assert.deepEqual(await db.stats(ids[7]), record(2, 0, 1, 1));
  assert.equal((await db.one('select sum(losses)::int as l from player_stats')).l, 7);
});

test('pasif oyuncu yeni kadroya eklenemez', async () => {
  const db = await setup();
  const [a, passive] = await db.players(2);
  await db.pg.query('update players set is_active = false where id = $1', [passive]);
  const m = await db.match();
  await assert.rejects(db.roster(m, [a], [passive]), /Pasif oyuncu/);
  await assert.rejects(db.roster(m, [a], [], [passive]), /Pasif oyuncu/);
  assert.equal(await db.team(m, passive), undefined);
});

test('pasife alınan oyuncunun geçmiş maç kaydı ve istatistiği korunur', async () => {
  const db = await setup();
  const { m, ids, blue } = await db.fullMatch();
  await db.result(m, 'BLUE');
  await db.pg.query('update players set is_active = false where id = $1', [blue]);
  assert.deepEqual(await db.stats(blue), record(1, 1, 0, 0));
  // Zaten kadroda olan pasif oyuncu, düzeltmede kadroda kalabilir.
  await db.roster(m, ids.slice(0, 7), ids.slice(7, 14), [], true);
  assert.equal(await db.team(m, blue), 'BLUE');
  // Ama pasif oyuncu başka bir maça eklenemez.
  const next = await db.match();
  await assert.rejects(db.roster(next, [blue], []), /Pasif oyuncu/);
});

test('maç başlamadan sonuç girilemez; başladıktan sonra girilebilir', async () => {
  const db = await setup();
  const ids = await db.players(14);
  const m = Number((await db.one("insert into matches (match_date) values (now() + interval '1 day') returning id")).id);
  await db.roster(m, ids.slice(0, 7), ids.slice(7));
  await assert.rejects(db.result(m, 'BLUE'), /başlamadan/);
  assert.deepEqual(await db.one('select status, result from matches where id = $1', [m]), { status: 'SCHEDULED', result: null });
  assert.deepEqual(await db.stats(ids[0]), record(0, 0, 0, 0));

  await db.pg.query("update matches set match_date = now() - interval '1 minute' where id = $1", [m]);
  await db.result(m, 'BLUE');
  assert.deepEqual(await db.stats(ids[0]), record(1, 1, 0, 0));
});

test('0002 migration sonrası yetkiler korunur', async () => {
  const db = await setup();
  for (const role of ['anon', 'authenticated']) {
    await db.pg.exec(`reset role; set role ${role}`);
    await assert.rejects(db.pg.query("select set_result(1, 'BLUE')"), /permission denied/);
  }
  await db.pg.exec('reset role; set role service_role');
  await assert.rejects(db.result(999, 'BLUE'), /Maç bulunamadı/);
});

// --- Kadro kaydı -> revalidation -> sonuç girişi akışı (MatchTools ile aynı kurallar) ---

/** Sunucudaki kayıtlı kadro: admin sayfasının revalidation sonrası MatchTools'a verdiği `initial`. */
async function persisted(db: Awaited<ReturnType<typeof setup>>, m: number): Promise<Roster> {
  const rows = (await db.pg.query<{ player_id: number; team: Roster[number] }>('select player_id, team from match_players where match_id = $1', [m])).rows;
  return Object.fromEntries(rows.map((r) => [Number(r.player_id), r.team]));
}

/** Ekrandaki kadroyu kaydeder (saveRoster action'ının çağırdığı fonksiyon). */
const submit = (db: Awaited<ReturnType<typeof setup>>, m: number, local: Roster, correction = false) => {
  const ids = (t: string) => Object.entries(local).filter(([, v]) => v === t).map(([id]) => Number(id));
  return db.roster(m, ids('BLUE'), ids('ORANGE'), ids('SUBSTITUTE'), correction);
};

test('kayıt -> revalidation -> sonuç: kaydedilmemiş değişiklik sonucu kilitler, kayıttan sonra kilit kalkar', async () => {
  const db = await setup();
  const ids = await db.players(15);
  const m = await db.match(); // geçmiş tarih: maç başlamış
  const started = { cancelled: false, started: true };
  await db.roster(m, ids.slice(0, 6), ids.slice(7, 14)); // mavi 6/7

  let saved = await persisted(db, m);
  let local: Roster = { ...saved };
  assert.match(resultBlockReason(started, saved, local)!, /Mavi 6\/7/);
  await assert.rejects(db.result(m, 'BLUE'), /7 oyuncu/);

  // Ekranda 7. oyuncu eklendi ama kaydedilmedi: arayüz kilitli, veritabanı da hâlâ reddeder.
  local = { ...local, [ids[6]]: 'BLUE', [ids[14]]: 'SUBSTITUTE' };
  assert.ok(rosterChanged(saved, local));
  assert.match(resultBlockReason(started, saved, local)!, /Kaydedilmemiş/);
  await assert.rejects(db.result(m, 'BLUE'), /7 oyuncu/);

  // Kaydet -> revalidation: sunucu kadrosu ekrandakiyle aynı, değişiklik yok, sonuç açık.
  await submit(db, m, local);
  saved = await persisted(db, m);
  assert.equal(rosterChanged(saved, local), false);
  assert.equal(resultBlockReason(started, saved, local), null);
  await db.result(m, 'BLUE');
  assert.deepEqual(await db.stats(ids[6]), record(1, 1, 0, 0));
  assert.deepEqual(await db.stats(ids[14]), record(0, 0, 0, 0)); // yedek
});

test('sunucu kadrosu başka yoldan değişirse ekran ona eşitlenir (eski kadroyla sonuç açılmaz)', async () => {
  const db = await setup();
  const ids = await db.players(14);
  const m = await db.match();
  const started = { cancelled: false, started: true };
  await db.roster(m, ids.slice(0, 7), ids.slice(7));
  const shown = await persisted(db, m); // bu sekmede görünen kadro
  assert.equal(resultBlockReason(started, shown, shown), null);

  // Başka bir admin/sekme bir oyuncuyu çıkarır.
  await db.roster(m, ids.slice(0, 6), ids.slice(7));
  const fresh = await persisted(db, m);
  // MatchTools kuralı: kayıtlı kadro değiştiyse ekrandaki kadro sunucudakine eşitlenir.
  assert.ok(rosterChanged(shown, fresh));
  const local = fresh;
  assert.match(resultBlockReason(started, fresh, local)!, /Mavi 6\/7/);
  await assert.rejects(db.result(m, 'BLUE'), /7 oyuncu/);
});

test('sonuç kilidi: gelecek ve iptal edilmiş maçlarda arayüz ve veritabanı aynı kararı verir', async () => {
  const db = await setup();
  const ids = await db.players(14);
  const future = Number((await db.one("insert into matches (match_date) values (now() + interval '2 hours') returning id")).id);
  await db.roster(future, ids.slice(0, 7), ids.slice(7));
  const saved = await persisted(db, future);
  assert.match(resultBlockReason({ cancelled: false, started: false }, saved, saved)!, /başlamadan/);
  await assert.rejects(db.result(future, 'DRAW'), /başlamadan/);

  const cancelled = await db.match();
  await db.roster(cancelled, ids.slice(0, 7), ids.slice(7));
  await db.pg.query("update matches set status = 'CANCELLED' where id = $1", [cancelled]);
  const s2 = await persisted(db, cancelled);
  assert.match(resultBlockReason({ cancelled: true, started: true }, s2, s2)!, /İptal edilmiş/);
  await assert.rejects(db.result(cancelled, 'DRAW'), /İptal edilmiş/);
});

test('tamamlanan maçta kadro düzeltme -> revalidation -> sonuç düzeltme akışı korunur', async () => {
  const db = await setup();
  const { m, ids, blue, sub } = await db.fullMatch();
  await db.result(m, 'BLUE');
  const started = { cancelled: false, started: true };

  let saved = await persisted(db, m);
  const local: Roster = { ...saved, [blue]: 'SUBSTITUTE', [sub]: 'BLUE' };
  assert.match(resultBlockReason(started, saved, local)!, /Kaydedilmemiş/);
  await assert.rejects(submit(db, m, local), /düzeltme/); // açık düzeltme olmadan değişmez
  await submit(db, m, local, true);

  saved = await persisted(db, m);
  assert.equal(rosterChanged(saved, local), false);
  assert.equal(resultBlockReason(started, saved, local), null);
  assert.deepEqual(await db.stats(sub), record(1, 1, 0, 0)); // istatistik yeniden hesaplandı
  await db.result(m, 'ORANGE');
  assert.deepEqual(await db.stats(sub), record(1, 0, 0, 1));
  assert.deepEqual(await db.stats(ids[7]), record(1, 1, 0, 0));
});
