// Çoklu admin: giriş ve oturum doğrulaması, gerçek migration'lar (PGlite) ve lib/crypto.ts ile test edilir.
// Sorgular uygulamadaki gibi service_role ile yapılır (adminLogin ve lib/session.ts ile aynı mantık).
import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  adminFingerprint,
  adminSessionValid,
  checkAdminLogin,
  hashPassword,
  SESSION_MAX_AGE,
  signToken,
  verifyToken,
  type AdminRow,
} from '../lib/crypto.ts';

const DIR = new URL('../supabase/migrations/', import.meta.url);
const MIGRATIONS = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort().map((f) => readFileSync(new URL(f, DIR), 'utf8'));
const SECRET = 'test-secret-test-secret-test-secret-123';
const PASS1 = 'birinci-sifre-123';
const PASS2 = 'ikinci-sifre-4567';

async function setup() {
  const pg = new PGlite();
  await pg.exec('create role anon; create role authenticated; create role service_role bypassrls;'); // Supabase'deki gibi
  for (const sql of MIGRATIONS) await pg.exec(sql);
  // SQL Editor (tablo sahibi) ile iki admin eklenir.
  await pg.query('insert into admins (username, password_hash) values ($1, $2), ($3, $4)', ['admin', hashPassword(PASS1), 'admin2', hashPassword(PASS2)]);

  /** Sunucunun yaptığı okuma: service_role ile. */
  const asServer = async <T>(fn: () => Promise<T>) => {
    await pg.exec('set role service_role');
    try {
      return await fn();
    } finally {
      await pg.exec('reset role');
    }
  };
  const byUsername = (u: string) =>
    asServer(async () => (await pg.query<AdminRow>('select id::int, password_hash, is_active from admins where username = $1', [u])).rows[0] ?? null);
  const byId = (id: number) =>
    asServer(async () => (await pg.query<AdminRow>('select id::int, password_hash, is_active from admins where id = $1', [id])).rows[0] ?? null);

  /** adminLogin: başarılıysa admin çerezi değeri döner. */
  const login = async (username: string, password: string) => {
    const row = await byUsername(username.trim());
    if (!checkAdminLogin(row, password)) return null;
    const exp = Date.now() + SESSION_MAX_AGE.admin * 1000;
    return signToken({ r: 'admin', id: row.id, f: adminFingerprint(row.password_hash, SECRET), exp }, SECRET);
  };
  /** getViewer().admin: her istekte veritabanından doğrulama. */
  const isAdmin = async (cookie: string | undefined) => {
    const p = verifyToken(cookie, 'admin', SECRET);
    if (!p || typeof p.id !== 'number') return false;
    return adminSessionValid(p, await byId(p.id), SECRET);
  };
  return { pg, login, isAdmin };
}

test('iki farklı admin kendi şifresiyle giriş yapar ve ikisi de admin yetkisine sahiptir', async () => {
  const db = await setup();
  const a = await db.login('admin', PASS1);
  const b = await db.login('admin2', PASS2);
  assert.ok(a && b);
  assert.equal(await db.isAdmin(a), true);
  assert.equal(await db.isAdmin(b), true);
  assert.equal(verifyToken(a, 'admin', SECRET)?.id === verifyToken(b, 'admin', SECRET)?.id, false);
});

test('yanlış şifre, başka adminin şifresi ve olmayan kullanıcı reddedilir', async () => {
  const db = await setup();
  assert.equal(await db.login('admin', 'yanlis-sifre-123'), null);
  assert.equal(await db.login('admin', PASS2), null);
  assert.equal(await db.login('yok', PASS1), null);
  assert.equal(await db.login('ADMIN', PASS1), null); // kullanıcı adı büyük/küçük harfe duyarlı
  assert.ok(await db.login('  admin ', PASS1)); // baştaki/sondaki boşluk kırpılır
});

test('pasif admin giriş yapamaz; tekrar aktifleşince giriş yapabilir', async () => {
  const db = await setup();
  await db.pg.query("update admins set is_active = false where username = 'admin2'");
  assert.equal(await db.login('admin2', PASS2), null);
  assert.ok(await db.login('admin', PASS1)); // diğer admin etkilenmez
  await db.pg.query("update admins set is_active = true where username = 'admin2'");
  assert.ok(await db.login('admin2', PASS2));
});

test('pasifleştirilen adminin açık oturumu hemen geçersiz olur', async () => {
  const db = await setup();
  const b = await db.login('admin2', PASS2);
  assert.equal(await db.isAdmin(b!), true);
  await db.pg.query("update admins set is_active = false where username = 'admin2'");
  assert.equal(await db.isAdmin(b!), false);
  // Bilinen sınır (README §7): 12 saat dolmadan tekrar aktifleşirse eski oturum yeniden geçerli olur;
  // kalıcı iptal için şifre de değiştirilir.
  await db.pg.query("update admins set is_active = true, password_hash = $1 where username = 'admin2'", [hashPassword(PASS2)]);
  assert.equal(await db.isAdmin(b!), false);
  assert.ok(await db.login('admin2', PASS2));
});

test('şifresi değişen adminin açık oturumları geçersiz olur, yeni şifreyle giriş yapılır', async () => {
  const db = await setup();
  const a = await db.login('admin', PASS1);
  const b = await db.login('admin2', PASS2);
  await db.pg.query("update admins set password_hash = $1 where username = 'admin2'", [hashPassword('yeni-sifre-98765')]);
  assert.equal(await db.isAdmin(b!), false);
  assert.equal(await db.isAdmin(a!), true); // diğer adminin oturumu etkilenmez
  assert.equal(await db.login('admin2', PASS2), null);
  const b2 = await db.login('admin2', 'yeni-sifre-98765');
  assert.equal(await db.isAdmin(b2!), true);
  // Aynı şifre yeniden hash'lense bile (yeni salt) eski oturum geçersiz olur.
  await db.pg.query("update admins set password_hash = $1 where username = 'admin2'", [hashPassword('yeni-sifre-98765')]);
  assert.equal(await db.isAdmin(b2!), false);
});

test('admin id veya parmak izi olmayan, sahte ya da silinmiş hesaba ait oturumlar reddedilir', async () => {
  const db = await setup();
  const exp = Date.now() + 60_000;
  assert.equal(await db.isAdmin(signToken({ r: 'admin', exp }, SECRET)), false); // PR #3 öncesi eski oturum
  assert.equal(await db.isAdmin(signToken({ r: 'admin', id: 1, exp }, SECRET)), false); // parmak izi yok
  assert.equal(await db.isAdmin(signToken({ r: 'admin', id: 1, f: 'uydurma', exp }, SECRET)), false);
  // admin2'nin parmak iziyle admin (id 1) kimliğine bürünülemez
  const b = verifyToken((await db.login('admin2', PASS2)) ?? undefined, 'admin', SECRET)!;
  assert.equal(await db.isAdmin(signToken({ ...b, id: 1 }, SECRET)), false);
  // Başka secret ile imzalanmış geçerli görünen belirteç
  const a = verifyToken((await db.login('admin', PASS1)) ?? undefined, 'admin', SECRET)!;
  assert.equal(await db.isAdmin(signToken(a, 'baska-secret-baska-secret-baska-secret')), false);
  assert.equal(await db.isAdmin(signToken({ ...a, exp: Date.now() - 1 }, SECRET)), false); // süresi dolmuş
  await db.pg.query('delete from admins where id = 1');
  assert.equal(await db.isAdmin(signToken(a, SECRET)), false);
});

test('oyuncu oturumu admin yetkisi vermez', async () => {
  const db = await setup();
  const player = signToken({ r: 'player', id: 1, exp: Date.now() + 60_000 }, SECRET);
  assert.equal(await db.isAdmin(player), false);
  // Oyuncu belirtecine admin parmak izi eklense bile rol 'player' olduğu için reddedilir.
  const row = (await db.pg.query<AdminRow>('select id::int, password_hash, is_active from admins where id = 1')).rows[0];
  const forged = signToken({ r: 'player', id: 1, f: adminFingerprint(row.password_hash, SECRET), exp: Date.now() + 60_000 }, SECRET);
  assert.equal(await db.isAdmin(forged), false);
  assert.equal(await db.isAdmin(undefined), false);
});

test('admins tablosu: düz şifre ve mükerrer kullanıcı adı kaydedilemez', async () => {
  const db = await setup();
  await assert.rejects(db.pg.query("insert into admins (username, password_hash) values ('admin3', 'duz-sifre-12345')"), /check/);
  await assert.rejects(db.pg.query("insert into admins (username, password_hash) values ('admin3', 'scrypt:abc:def')"), /check/);
  await assert.rejects(db.pg.query('insert into admins (username, password_hash) values ($1, $2)', ['admin2', hashPassword(PASS1)]), /unique|duplicate/);
  await assert.rejects(db.pg.query('insert into admins (username, password_hash) values ($1, $2)', [' admin3', hashPassword(PASS1)]), /check/);
  const r = (await db.pg.query<{ is_active: boolean }>('insert into admins (username, password_hash) values ($1, $2) returning is_active', ['admin3', hashPassword(PASS1)])).rows[0];
  assert.equal(r.is_active, true); // varsayılan aktif
});

test('admins tablosuna istemci rolleri erişemez; sunucu yalnızca okuyabilir', async () => {
  const db = await setup();
  for (const role of ['anon', 'authenticated']) {
    await db.pg.exec(`set role ${role}`);
    await assert.rejects(db.pg.query('select username from admins'), /permission denied/);
    await assert.rejects(db.pg.query("insert into admins (username, password_hash) values ('x', 'y')"), /permission denied/);
    await assert.rejects(db.pg.query('update admins set is_active = true'), /permission denied/);
    await db.pg.exec('reset role');
  }
  await db.pg.exec('set role service_role');
  assert.equal((await db.pg.query('select id from admins')).rows.length, 2);
  await assert.rejects(db.pg.query('update admins set is_active = false'), /permission denied/);
  await assert.rejects(db.pg.query('delete from admins'), /permission denied/);
  await db.pg.exec('reset role');
  const rls = (await db.pg.query<{ r: boolean }>("select relrowsecurity as r from pg_class where relname = 'admins'")).rows[0];
  assert.equal(rls.r, true);
});

test('0003 mevcut oyuncu, maç ve kadro verisine dokunmaz', async () => {
  // 0001+0002 ile veri oluşturulur, sonra 0003 uygulanır.
  const pg = new PGlite();
  await pg.exec('create role anon; create role authenticated; create role service_role bypassrls;'); // Supabase'deki gibi
  for (const sql of MIGRATIONS.slice(0, 2)) await pg.exec(sql);
  await pg.query("select player_login('Ahmet', 'Yılmaz', '5321234567')");
  await pg.query("insert into matches (match_date) values ('2026-01-07T22:00:00+03')");
  await pg.query('select save_roster(1, array[1]::bigint[], null, null, false)');
  const snapshot = async () =>
    JSON.stringify((await pg.query('select (select json_agg(p) from players p) a, (select json_agg(m) from matches m) b, (select json_agg(x) from match_players x) c')).rows);
  const before = await snapshot();
  await pg.exec(MIGRATIONS[2]);
  assert.equal(await snapshot(), before);
  assert.equal((await pg.query('select * from admins')).rows.length, 0);
});

test('adminSessionValid: oturumdaki id ile kayıt id\'si eşleşmeli', () => {
  const hash = hashPassword(PASS1);
  const p = { r: 'admin' as const, id: 1, f: adminFingerprint(hash, SECRET), exp: Date.now() + 60_000 };
  assert.equal(adminSessionValid(p, { id: 1, password_hash: hash, is_active: true }, SECRET), true);
  assert.equal(adminSessionValid(p, { id: 2, password_hash: hash, is_active: true }, SECRET), false);
  assert.equal(adminSessionValid(p, null, SECRET), false);
  assert.equal(adminSessionValid(null, { id: 1, password_hash: hash, is_active: true }, SECRET), false);
});
