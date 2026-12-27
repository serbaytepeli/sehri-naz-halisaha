// PR #8 (+ PR #9 olay fonksiyonları 0007): 0005_push_notifications.sql gömülü PostgreSQL (PGlite) üzerinde. Abonelik tablosunun yetkileri, mevcut veriye
// dokunulmaması ve bildirim olaylarının (A/B/C/D, birleşik, tekrar, başarısız işlem) gerçek fonksiyonlarla kararı.
import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  attendancePush,
  compose,
  DEFAULT_PREFS,
  matchCreatedPush,
  rosterSavePush,
  type AttendanceChange,
  type RosterSave,
  type Snapshot,
} from '../lib/push.ts';

// Uygulamanın kullandığı karar fonksiyonları, tüm kategorileri açık bir admin için.
const rosterPush = (m: number, c: RosterSave) => compose(rosterSavePush(m, c), DEFAULT_PREFS);
const unavailablePush = (m: number, c: AttendanceChange) => compose(attendancePush(m, c), DEFAULT_PREFS);

const DIR = new URL('../supabase/migrations/', import.meta.url);
const FILES = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
const SQL = FILES.map((f) => readFileSync(new URL(f, DIR), 'utf8'));
const PUSH = readFileSync(new URL('0005_push_notifications.sql', DIR), 'utf8');
const HASH = `scrypt:${'a'.repeat(22)}:${'b'.repeat(43)}`;

async function setup(migrations = SQL) {
  const pg = new PGlite();
  await pg.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  // Supabase'deki gibi yeni nesnelere otomatik yetki; migration bunu geri almalı.
  await pg.exec(`alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`);
  for (const sql of migrations) await pg.exec(sql);
  const one = async (sql: string, params: unknown[] = []) => (await pg.query<Record<string, unknown>>(sql, params)).rows[0];
  let n = 0;
  const players = (count: number) =>
    Promise.all(
      Array.from({ length: count }, () => {
        const i = n++;
        return one('select player_login($1, $2, $3) as id', ['Oyuncu', `No${i}`, `5340000${String(i).padStart(3, '0')}`]).then((r) => Number(r.id));
      }),
    );
  const future = new Date(Date.now() + 7 * 86_400_000).toISOString();
  const match = async (date = future) => Number((await one('insert into matches (match_date) values ($1) returning id', [date])).id);
  const version = async (m: number) => Number((await one('select roster_version from matches where id = $1', [m])).roster_version);
  const save = async (m: number, blue: number[], orange: number[], subs: number[] = [], away: number[] = [], opts: { correction?: boolean; version?: number } = {}) =>
    (await one('select save_roster_change($1, $2, $3, $4, $5, $6, $7) as r', [m, blue, orange, subs, away, opts.correction ?? false, opts.version ?? (await version(m))]))
      .r as RosterSave;
  const attend = async (m: number, p: number, available: boolean) =>
    (await one('select set_attendance_change($1, $2, $3) as r', [m, p, available])).r as AttendanceChange;
  const admin = async (username: string, active = true) =>
    Number((await one('insert into admins (username, password_hash, is_active) values ($1, $2, $3) returning id', [username, HASH, active])).id);
  /** 14 oyuncu + 2 yedekli tam kadro. */
  const full = async () => {
    const ids = await players(16);
    const m = await match();
    await save(m, ids.slice(0, 7), ids.slice(7, 14), ids.slice(14));
    return { m, ids, blue: ids.slice(0, 7), orange: ids.slice(7, 14), subs: ids.slice(14) };
  };
  return { pg, one, players, match, version, save, attend, admin, full };
}

const key = (c: string) => `B${c.repeat(86)}`; // 87 karakter base64url, 0x04 ile başlayan anahtar biçimi
const AUTH = 'A'.repeat(22);

test('migration yalnızca ekler, tekrar çalıştırılabilir; mevcut veriler ve fonksiyonlar değişmez', async () => {
  const db = await setup(SQL.filter((_, i) => FILES[i] !== '0005_push_notifications.sql'));
  const ids = await db.players(15);
  const m = await db.match();
  await db.pg.query('select save_roster($1, $2, $3, $4, $5, $6, $7)', [m, ids.slice(0, 7), ids.slice(7, 13), [ids[13]], [ids[14]], false, 0]);
  await db.admin('admin');
  const dump = async () =>
    (await db.pg.query(`select
      (select json_agg(t order by id) from players t) as p,
      (select json_agg(t order by id) from matches t) as m,
      (select json_agg(t order by id) from match_players t) as mp,
      (select json_agg(t order by id) from admins t) as a`)).rows[0];
  const before = await dump();
  await db.pg.exec(PUSH);
  await db.pg.exec(PUSH); // ikinci kez: hata yok
  assert.deepEqual(await dump(), before);
  // Şu an yayındaki sürümün kullandığı fonksiyonlar aynı imza ve dönüş tipiyle çalışır.
  assert.equal((await db.one('select set_attendance($1, $2, false) as t', [m, ids[13]])).t, 'UNAVAILABLE');
  await db.pg.query('select save_roster($1, $2, $3, $4, $5, $6, $7)', [m, ids.slice(0, 7), ids.slice(7, 13), [], [ids[13], ids[14]], false, 2]);
  await db.pg.query('select save_roster($1, $2, $3, $4, $5)', [m, ids.slice(0, 7), ids.slice(7, 13), [], false]);
  assert.equal(Number((await db.one('select count(*) from push_subscriptions')).count), 0);
});

test('abonelik tablosu: RLS açık; oyuncu/anonim (anon, authenticated) erişemez, yalnızca sunucu', async () => {
  const db = await setup();
  const a = await db.admin('admin');
  await db.pg.query('insert into push_subscriptions (admin_id, endpoint, p256dh, auth) values ($1, $2, $3, $4)', [a, 'https://fcm.googleapis.com/x', key('a'), AUTH]);
  assert.equal((await db.one("select relrowsecurity from pg_class where relname = 'push_subscriptions'")).relrowsecurity, true);
  for (const role of ['anon', 'authenticated']) {
    await db.pg.exec(`set role ${role}`);
    await assert.rejects(db.pg.query('select * from push_subscriptions'), /permission denied/);
    await assert.rejects(db.pg.query("insert into push_subscriptions (admin_id, endpoint, p256dh, auth) values (1, 'https://fcm.googleapis.com/y', 'x', 'y')"), /permission denied/);
    await assert.rejects(db.pg.query('delete from push_subscriptions'), /permission denied/);
    await assert.rejects(db.pg.query('select roster_snapshot(1)'), /permission denied/);
    await assert.rejects(db.pg.query('select set_attendance_event(1, 1, false)'), /permission denied/);
    await assert.rejects(db.pg.query("select save_roster_event(1, '{}', '{}', '{}', '{}', false, 0)"), /permission denied/);
    await assert.rejects(db.pg.query('select set_attendance_change(1, 1, false)'), /permission denied/);
    await assert.rejects(db.pg.query("select save_roster_change(1, '{}', '{}', '{}', '{}', false, 0)"), /permission denied/);
    await db.pg.exec('reset role');
  }
  await db.pg.exec('set role service_role');
  assert.equal((await db.pg.query('select endpoint from push_subscriptions')).rows.length, 1);
  await db.pg.exec('reset role');
});

test('abonelik: bir adminin birden fazla cihazı; aynı cihaz tek kayıt; cihaz başka admine geçer; admin silinince abonelik de silinir', async () => {
  const db = await setup();
  const a1 = await db.admin('admin');
  const a2 = await db.admin('admin2');
  const a3 = await db.admin('eski', false);
  // Sunucunun upsert'i (PostgREST onConflict: endpoint) ile aynı SQL.
  const upsert = (admin: number, endpoint: string, c = 'a') =>
    db.one(
      `insert into push_subscriptions (admin_id, endpoint, p256dh, auth) values ($1, $2, $3, $4)
       on conflict (endpoint) do update set admin_id = excluded.admin_id, p256dh = excluded.p256dh, auth = excluded.auth, updated_at = now()
       returning id`,
      [admin, endpoint, key(c), AUTH],
    );
  const iphone = await upsert(a1, 'https://web.push.apple.com/iphone');
  await upsert(a1, 'https://fcm.googleapis.com/fcm/send/android');
  await upsert(a2, 'https://web.push.apple.com/admin2');
  await upsert(a3, 'https://fcm.googleapis.com/fcm/send/pasif');
  assert.deepEqual(await upsert(a1, 'https://web.push.apple.com/iphone', 'b'), iphone, 'tekrar kayıt: aynı satır güncellenir');
  const count = async (admin: number) => Number((await db.one('select count(*) from push_subscriptions where admin_id = $1', [admin])).count);
  assert.deepEqual([await count(a1), await count(a2)], [2, 1]);
  // Bildirim alıcıları: yalnızca aktif adminlerin cihazları (lib/notify.ts: admins!inner(is_active) = true).
  const recipients = async () =>
    (await db.pg.query<{ endpoint: string }>('select s.endpoint from push_subscriptions s join admins a on a.id = s.admin_id where a.is_active order by 1')).rows.map((r) => r.endpoint);
  assert.deepEqual(await recipients(), ['https://fcm.googleapis.com/fcm/send/android', 'https://web.push.apple.com/admin2', 'https://web.push.apple.com/iphone']);
  // Paylaşılan cihaz: admin2 aynı cihazda etkinleştirirse cihaz ona geçer; admin1 o cihazdan bildirim almaz.
  await upsert(a2, 'https://web.push.apple.com/iphone');
  assert.deepEqual([await count(a1), await count(a2)], [1, 2]);
  assert.equal(Number((await db.one('select count(*) from push_subscriptions')).count), 4, 'endpoint tekrarı yok');
  // Hatalı kayıtlar veritabanında da reddedilir.
  await assert.rejects(upsert(a1, 'http://fcm.googleapis.com/x'));
  await assert.rejects(db.pg.query('insert into push_subscriptions (admin_id, endpoint, p256dh, auth) values ($1, $2, $3, $4)', [a1, 'https://fcm.googleapis.com/z', 'kisa', AUTH]));
  await assert.rejects(db.pg.query('insert into push_subscriptions (admin_id, endpoint, p256dh, auth) values ($1, $2, $3, $4)', [999, 'https://fcm.googleapis.com/z', key('a'), AUTH]), /foreign key/);
  await db.pg.query('delete from admins where id = $1', [a2]);
  assert.equal(await count(a2), 0);
});

test('B ve D: eksik → 7+7 kaydı "Kadrolar tamamlandı!"; C: 7+7 → eksik; takım değişimi bildirim üretmez', async () => {
  const db = await setup();
  const ids = await db.players(15);
  const m = await db.match();
  const blue = ids.slice(0, 7);
  const orange = ids.slice(7, 14);
  assert.equal(rosterPush(m, await db.save(m, blue.slice(0, 6), orange)), null, '6+7: henüz eksik');
  const b = rosterPush(m, await db.save(m, blue, orange));
  assert.match(b!.body, /^✅ Kadrolar tamamlandı!\n🔵 Mavi 7\/7 · 🟠 Turuncu 7\/7\n👥 Yedek sayısı: 0\n📅 \d+ \S+ \S+, \d\d\.\d\d$/);
  assert.equal(b!.tag, `mac-${m}-v2`);
  // Takım değişimi (iki takım tam kalıyor): bildirim yok. Yedek ekleme ise yedek listesi hareketidir.
  const swapped = [...orange.slice(0, 1), ...blue.slice(1)];
  assert.equal(rosterPush(m, await db.save(m, swapped, [blue[0], ...orange.slice(1)])), null);
  assert.equal(rosterPush(m, await db.save(m, swapped, [blue[0], ...orange.slice(1)], [ids[14]]))?.body, '🪑 Oyuncu No14 yedek listeye katıldı.\n👥 Toplam yedek sayısı: 1');
  // C: bir oyuncu yedeğe alındı.
  const c = rosterPush(m, await db.save(m, swapped.slice(1), [blue[0], ...orange.slice(1)], [ids[14], swapped[0]]));
  // Tek değişiklik: yedek listesi olayı + kadro eksildi, TEK bildirimde.
  assert.equal(c!.body, '🔄 Oyuncu No7 yedek listeye geçti.\n🔵 Mavi 6/7 · 🟠 Turuncu 7/7\n⚠️ 1 oyuncuya ihtiyaç var.');
  // D: yedekten takıma geçiş kadroyu yeniden tamamladı → TEK bildirim (yedek hareketi + "yeniden tamamlandı").
  const d = rosterPush(m, await db.save(m, [...swapped.slice(1), ids[14]], [blue[0], ...orange.slice(1)], [swapped[0]]));
  assert.equal(d!.body, "✅ Oyuncu No14 yedekten Mavi Takım'a geçti.\n🔵 Mavi 7/7 · 🟠 Turuncu 7/7\n✅ Kadrolar yeniden tamamlandı!\n👥 Yedek sayısı: 1");
  assert.notEqual(d!.tag, b!.tag);
});

test('A: gelemeyecek bildirimi; eksiklik yaratınca tek birleşik bildirim; tekrar gönderim ve tekrar katılım bildirimsiz', async () => {
  const db = await setup();
  const { m, blue, subs } = await db.full();
  const first = await db.attend(m, blue[0], false);
  assert.deepEqual([first.from, first.team, first.name], ['BLUE', 'UNAVAILABLE', 'Oyuncu No0']);
  const a = unavailablePush(m, first);
  assert.equal(a!.body, '❌ Oyuncu No0 gelemeyeceğini bildirdi.\n🔵 Mavi 6/7 · 🟠 Turuncu 7/7\n⚠️ 1 oyuncuya ihtiyaç var.');
  // Eksiklik aynı bildirimin içindedir: ayrı bir "eksiklik" bildirimi üretilmez (setAttendance tek notifyAdmins çağırır).
  // Tekrar gönderim: liste değişmez, ad dönmez, sürüm artmaz → bildirim yok.
  const again = await db.attend(m, blue[0], false);
  assert.deepEqual([again.from, again.team, again.name], ['UNAVAILABLE', 'UNAVAILABLE', null]);
  assert.equal(again.after!.version, first.after!.version);
  assert.equal(unavailablePush(m, again), null);
  // Yedekten ayrılan oyuncu: takım sayıları değişmez; yedek sayısı ve eksiklik satırı.
  assert.equal(
    unavailablePush(m, await db.attend(m, subs[0], false))!.body,
    '❌ Oyuncu No14 gelemeyeceğini bildirdi.\n🔵 Mavi 6/7 · 🟠 Turuncu 7/7\n👥 Toplam yedek sayısı: 1\n⚠️ 1 oyuncuya ihtiyaç var.',
  );
  // Tekrar katılım (Gelemeyecek → Yedek): kayıtlı sonuca göre TEK bildirim (katılım + yedek listesi).
  const back = await db.attend(m, blue[0], true);
  assert.equal(back.team, 'SUBSTITUTE');
  assert.equal(unavailablePush(m, back)!.body, '✅ Oyuncu No0 tekrar gelebileceğini bildirdi.\nYedek listesine eklendi.\n👥 Toplam yedek sayısı: 2');
  assert.equal(unavailablePush(m, await db.attend(m, blue[0], true)), null, 'tekrar: değişiklik yok');
});

test('A: tam kadroda yedek gelemeyecek olursa uyarı satırı olmadan bildirim', async () => {
  const db = await setup();
  const { m, subs } = await db.full();
  assert.equal(
    unavailablePush(m, await db.attend(m, subs[0], false))!.body,
    '❌ Oyuncu No14 gelemeyeceğini bildirdi.\n🔵 Mavi 7/7 · 🟠 Turuncu 7/7\n👥 Toplam yedek sayısı: 1',
  );
});

test('başarısız işlem bildirim üretmez: eski sürüm, iptal/başlamış maçta katılım, kadroda olmayan oyuncu', async () => {
  const db = await setup();
  const { m, ids, blue, orange } = await db.full();
  const v = await db.version(m);
  // İki admin aynı ekranla (aynı sürüm) kaydeder: ilki başarılı, ikincisi reddedilir ve hiçbir şey döndürmez.
  assert.ok(rosterPush(m, await db.save(m, blue.slice(1), orange, [], [], { version: v })));
  await assert.rejects(db.save(m, blue, orange, [], [], { version: v }), /başka bir kullanıcı tarafından güncellendi/);
  await assert.rejects(db.attend(m, 9999, false), /kadrosunda değilsin/);
  const outsider = (await db.players(1))[0];
  await assert.rejects(db.attend(m, outsider, false), /kadrosunda değilsin/);
  await db.pg.query("update matches set status = 'CANCELLED' where id = $1", [m]);
  await assert.rejects(db.attend(m, orange[0], false), /İptal edilmiş/);
  const started = await db.match(new Date(Date.now() - 3_600_000).toISOString());
  await db.save(started, ids.slice(0, 7), ids.slice(7, 14));
  await assert.rejects(db.attend(started, ids[0], false), /başladığı için/);
});

test('iptal, tamamlanmış ve başlamış maçta kadro kaydı bildirim üretmez', async () => {
  const db = await setup();
  const ids = await db.players(14);
  const cancelled = await db.match();
  await db.pg.query("update matches set status = 'CANCELLED' where id = $1", [cancelled]);
  assert.equal(rosterPush(cancelled, await db.save(cancelled, ids.slice(0, 7), ids.slice(7, 14))), null);
  const started = await db.match(new Date(Date.now() - 3_600_000).toISOString());
  assert.equal(rosterPush(started, await db.save(started, ids.slice(0, 7), ids.slice(7, 14))), null);
  // Tamamlanmış maçta düzeltme (7+7 kalmak zorunda) ve sonuç: bildirim yok.
  await db.pg.query("select set_result($1, 'BLUE')", [started]);
  assert.equal(rosterPush(started, await db.save(started, ids.slice(7, 14), ids.slice(0, 7), [], [], { correction: true })), null);
});

test('kadro özeti kayıtlı veriden: yedekler ve gelemeyecekler kapasiteye sayılmaz, sürüm ve durum doğru', async () => {
  const db = await setup();
  const { m, blue } = await db.full();
  const r = await db.attend(m, blue[3], false);
  assert.deepEqual(
    { ...r.after, date: undefined },
    { blue: 6, orange: 7, subs: 2, version: Number(r.before!.version) + 1, status: 'SCHEDULED', upcoming: true, date: undefined },
  );
  assert.equal(new Date(r.after!.date).getTime() > Date.now(), true);
  assert.equal(Number((await db.one("select count(*) from match_players where match_id = $1 and team = 'SUBSTITUTE'", [m])).count), 2);
});

/* ---------- Kopyalamalı maç oluşturma (create_match_change) ---------- */

test('kopyalama: 7+7 kadro kopyalanırsa "Yeni maç" + "Kadrolar tamamlandı" TEK bildirimde; eksik kopya ve kopyasız yalnızca "Yeni maç"', async () => {
  const db = await setup();
  const { m, ids } = await db.full();
  await db.pg.query("update matches set status = 'COMPLETED', result = 'DRAW' where id = $1", [m]);
  const src = Number((await db.one('select roster_version from matches where id = $1', [m])).roster_version);
  const at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
  const create = async (date: string, copy: boolean, players = ids) =>
    (await db.one('select create_match_change($1, $2, $3, $4) as r', [date, copy ? m : null, copy ? src : null, copy ? players : null])).r as {
      id: number;
      after: Snapshot | null;
    };
  /** createMatch ile aynı karar. */
  const decide = (c: Awaited<ReturnType<typeof create>>) => compose(matchCreatedPush(c.id, c.after), DEFAULT_PREFS);

  const copied = await create(at(14), true);
  assert.deepEqual([copied.after?.blue, copied.after?.orange], [7, 7]);
  assert.equal(Number((await db.one("select count(*) from match_players where match_id = $1 and team = 'SUBSTITUTE'", [copied.id])).count), 2);
  assert.match(decide(copied)?.body ?? '', /^⚽ Yeni maç oluşturuldu!\n📅 [^\n]+\n✅ Kadrolar tamamlandı!\n🔵 Mavi 7\/7 · 🟠 Turuncu 7\/7\n👥 Yedek sayısı: 2\nKadroları görüntülemek için dokun\.$/);
  assert.equal(decide(copied)?.url, `/mac/${copied.id}`);

  assert.match(decide(await create(at(21), false))?.body ?? '', /^⚽ Yeni maç oluşturuldu!\n📅 [^\n]+\nKadroları görüntülemek için dokun\.$/, 'kopyasız (boş) maç');
  // Bir oyuncu pasif: kopya 6+7 eksik başlar, bildirim yok.
  await db.pg.query('update players set is_active = false where id = $1', [ids[0]]);
  const partial = await create(at(28), true, ids.slice(1));
  assert.deepEqual([partial.after?.blue, partial.after?.orange], [6, 7]);
  assert.ok(!decide(partial)?.body.includes('Kadrolar tamamlandı'), 'eksik kopya: tamamlanma yok');
  await db.pg.query('update players set is_active = true where id = $1', [ids[0]]);
  // Kural ihlali: create_match ile aynı hata, maç oluşmaz (bildirim satırına gelinmez).
  const before = Number((await db.one('select count(*) from matches')).count);
  await assert.rejects(create(at(35), true, ids.slice(2)), /oyuncu listesi değişti/);
  assert.equal(Number((await db.one('select count(*) from matches')).count), before);
  // Yetki: yalnızca sunucu.
  for (const role of ['anon', 'authenticated']) {
    await db.pg.exec(`set role ${role}`);
    await assert.rejects(db.pg.query('select create_match_event(now(), null, null, null)'), /permission denied/);
    await assert.rejects(db.pg.query('select create_match_change(now(), null, null, null)'), /permission denied/);
    await db.pg.exec('reset role');
  }
});

/* ---------- Çıkış / hesap değişimi: app/actions.ts deviceIO.remove ile aynı SQL ---------- */

test('cihaz kaydı silme: yalnızca bu cihaz (imzalı id veya sahibiyle endpoint); yetkisiz adres silmez; diğer cihazlar ve adminler korunur', async () => {
  const db = await setup();
  const a1 = await db.admin('admin');
  const a2 = await db.admin('admin2');
  const add = async (admin: number, endpoint: string) =>
    Number((await db.one('insert into push_subscriptions (admin_id, endpoint, p256dh, auth) values ($1, $2, $3, $4) returning id', [admin, endpoint, key('a'), AUTH])).id);
  const phone = await add(a1, 'https://web.push.apple.com/a1-telefon');
  await add(a1, 'https://fcm.googleapis.com/fcm/send/a1-tablet');
  const other = await add(a2, 'https://fcm.googleapis.com/fcm/send/a2-telefon');
  const left = async () => (await db.pg.query<{ endpoint: string }>('select endpoint from push_subscriptions order by 1')).rows.map((r) => r.endpoint);
  // deviceIO.remove ile aynı SQL: id (imzalı cihaz çerezi) [and admin_id <> keep];
  // endpoint YALNIZCA sahibiyle: where endpoint = $1 and admin_id = owner [and admin_id <> keep].
  type Ref = { id: number | null; endpoint: string | null; owner: number | null; keep: number | null };
  const remove = async (ref: Ref) => {
    const keep = ref.keep === null ? '' : ` and admin_id <> ${ref.keep}`;
    if (ref.id !== null) await db.pg.query(`delete from push_subscriptions where id = $1${keep}`, [ref.id]);
    if (ref.endpoint !== null && ref.owner !== null)
      await db.pg.query(`delete from push_subscriptions where endpoint = $1 and admin_id = $2${keep}`, [ref.endpoint, ref.owner]);
  };
  const A2 = 'https://fcm.googleapis.com/fcm/send/a2-telefon';
  // Yetkisiz: admin 1 oturumuyla admin 2'nin adresi; oturumsuz (owner yok) adres — hiçbiri silinmez.
  await remove({ id: null, endpoint: A2, owner: a1, keep: null });
  await remove({ id: null, endpoint: A2, owner: null, keep: null });
  await remove({ id: null, endpoint: 'https://web.push.apple.com/a1-telefon', owner: a2, keep: null });
  assert.equal((await left()).length, 3, 'başka adminin kaydı adresiyle silinemez');
  // Aynı admin tekrar giriş yapar: korunur.
  await remove({ id: phone, endpoint: null, owner: null, keep: a1 });
  assert.equal((await left()).length, 3);
  // Admin 2 aynı telefonda giriş yapar: admin 1'in o telefondaki kaydı silinir, tableti ve admin 2 korunur.
  await remove({ id: phone, endpoint: null, owner: null, keep: a2 });
  assert.deepEqual(await left(), ['https://fcm.googleapis.com/fcm/send/a1-tablet', A2]);
  // Admin 2 çıkış yapar (cihaz çerezi kayıp, doğrulanmış oturum + kendi adresi): yalnızca o kayıt.
  await remove({ id: null, endpoint: A2, owner: a2, keep: null });
  assert.deepEqual(await left(), ['https://fcm.googleapis.com/fcm/send/a1-tablet']);
  // Bekleyen temizlik tekrar denenir: zaten silinmiş kayıt hata vermez (idempotent).
  await remove({ id: other, endpoint: A2, owner: a2, keep: null });
  assert.deepEqual(await left(), ['https://fcm.googleapis.com/fcm/send/a1-tablet']);
});
