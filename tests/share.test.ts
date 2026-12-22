// PR #5: WhatsApp paylaşımı. Mesaj metinleri saf fonksiyonlarla, paylaşım kararları gerçek migration'larla (PGlite) test edilir.
// Hiçbir test WhatsApp'a mesaj göndermez: yalnızca üretilen metin ve wa.me bağlantısı doğrulanır.
import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  APP_NAME,
  attendanceMessage,
  attendanceShare,
  canShare,
  matchUrl,
  plainName,
  resultMessage,
  resultShare,
  rosterMessage,
  rosterShare,
  SITE_URL,
  whatsappUrl,
  type SavedMatch,
} from '../lib/share.ts';
import type { RosterRow, Team } from '../lib/utils.ts';

// 23 Aralık 2026 Çarşamba 22.00 (İstanbul) = 19.00 UTC.
const DATE = '2026-12-23T19:00:00+00:00';
const PREFIX = 'https://wa.me/?text=';
const decode = (url: string) => {
  assert.ok(url.startsWith(PREFIX));
  return decodeURIComponent(url.slice(PREFIX.length));
};

/* ---------------- Mesaj metinleri ---------------- */

test('uygulama adı ve kanonik maç bağlantısı canlı alan adını kullanır', () => {
  assert.equal(APP_NAME, 'Şehri Naz Halısaha Grubu');
  assert.equal(SITE_URL, 'https://sehri-naz-halisaha.vercel.app');
  assert.equal(matchUrl(1), 'https://sehri-naz-halisaha.vercel.app/mac/1');
  for (const text of [rosterMessage({ id: 5, date: DATE, blue: [], orange: [], subs: [] }), resultMessage({ id: 5, date: DATE, result: 'DRAW' })]) {
    assert.ok(text.endsWith('\nhttps://sehri-naz-halisaha.vercel.app/mac/5'));
    assert.ok(!/localhost|127\.0\.0\.1|vercel\.app\/(?!mac\/)|-git-|preview/.test(text));
  }
});

test('wa.me bağlantısı: mesaj tek seferde kodlanır; Türkçe karakter, emoji ve satır sonları korunur', () => {
  const text = '⚽ ŞEHRİ NAZ çğıöşü ÇĞİÖŞÜ\n📅 23 Aralık\n100% & ?=#+ /';
  const url = whatsappUrl(text);
  assert.equal(decode(url), text);
  assert.ok(url.includes('%0A'), 'satır sonu %0A olarak kodlanır');
  assert.ok(!url.includes('%25F0') && !url.includes('%250A'), 'çift kodlama yok');
  assert.ok(url.includes('100%25'), 'metindeki % işareti bir kez kodlanır');
  assert.ok(!/[\s#&?=+]/.test(url.slice(PREFIX.length)), 'kodlanmamış boşluk/ayraç yok');
  assert.doesNotThrow(() => new URL(url));
  assert.equal(new URL(url).searchParams.get('text'), text);
  assert.equal(new URL(url).hostname, 'wa.me');
});

test('katılım mesajı: örnek biçim, İstanbul saati, güncel sayılar ve takımdaki boş yer', () => {
  const text = attendanceMessage({ id: 1, date: DATE, name: 'Ahmet Yılmaz', from: 'BLUE', blue: 6, orange: 7 });
  assert.equal(
    text,
    [
      '⚠️ ŞEHRİ NAZ HALISAHA GRUBU',
      'Katılım Güncellemesi',
      '👤 Ahmet Yılmaz, bu maça katılamayacağını bildirdi.',
      '📅 23 Aralık Çarşamba',
      '🕙 22.00',
      '🔵 Mavi Takım: 6/7',
      '🟠 Turuncu Takım: 7/7',
      'Mavi takımda 1 kişilik boş yer var.',
      '',
      'Güncel kadroları görüntüle:',
      'https://sehri-naz-halisaha.vercel.app/mac/1',
    ].join('\n'),
  );
  assert.match(attendanceMessage({ id: 1, date: DATE, name: 'A B', from: 'ORANGE', blue: 7, orange: 5 }), /\nTuruncu takımda 2 kişilik boş yer var\.\n/);
});

test('katılım mesajı: yedek oyuncu takımda boş yer yaratmaz; mevcut boşluklar ona yazılmaz', () => {
  const text = attendanceMessage({ id: 1, date: DATE, name: 'Yedek Oyuncu', from: 'SUBSTITUTE', blue: 6, orange: 5 });
  assert.ok(!/boş yer/.test(text));
  assert.match(text, /🔵 Mavi Takım: 6\/7\n🟠 Turuncu Takım: 5\/7\n/);
});

test('saat dilimi: tarih ve saat sunucu saatinden bağımsız olarak İstanbul saatine göre yazılır', () => {
  // 23 Aralık 21.30 UTC = 24 Aralık 00.30 İstanbul (Perşembe).
  const text = resultMessage({ id: 1, date: '2026-12-23T21:30:00Z', result: 'BLUE' });
  assert.match(text, /📅 24 Aralık Perşembe\n🕙 00\.30\n/);
});

test('kadro mesajı: iki takım numaralı, yedekler listelenir; yedek yoksa bölüm yazılmaz', () => {
  const blue = Array.from({ length: 7 }, (_, i) => `Mavi ${i + 1}`);
  const orange = Array.from({ length: 7 }, (_, i) => `Turuncu ${i + 1}`);
  const text = rosterMessage({ id: 3, date: DATE, blue, orange, subs: ['Yedek Bir', 'Yedek İki'] });
  assert.equal(
    text,
    [
      '⚽ ŞEHRİ NAZ HALISAHA GRUBU\nKADROLAR HAZIR!\n📅 23 Aralık Çarşamba\n🕙 22.00',
      `🔵 MAVİ TAKIM (7/7)\n${blue.map((n, i) => `${i + 1}. ${n}`).join('\n')}`,
      `🟠 TURUNCU TAKIM (7/7)\n${orange.map((n, i) => `${i + 1}. ${n}`).join('\n')}`,
      '👥 YEDEKLER\n- Yedek Bir\n- Yedek İki',
      'Güncel kadroları görüntüle:\nhttps://sehri-naz-halisaha.vercel.app/mac/3',
    ].join('\n\n'),
  );
  const noSubs = rosterMessage({ id: 3, date: DATE, blue, orange, subs: [] });
  assert.ok(!noSubs.includes('YEDEKLER'));
  assert.equal(decode(whatsappUrl(noSubs)), noSubs);
});

test('sonuç mesajı: mavi, turuncu ve beraberlik; skor yok', () => {
  assert.equal(
    resultMessage({ id: 2, date: DATE, result: 'BLUE' }),
    '🏆 ŞEHRİ NAZ HALISAHA GRUBU\nMAÇ SONUCU\n📅 23 Aralık Çarşamba\n🕙 22.00\n🔵 Mavi Takım kazandı!\nTebrikler Mavi Takım! 👏\n\nMaç detaylarını görüntüle:\nhttps://sehri-naz-halisaha.vercel.app/mac/2',
  );
  assert.equal(
    resultMessage({ id: 2, date: DATE, result: 'ORANGE' }),
    '🏆 ŞEHRİ NAZ HALISAHA GRUBU\nMAÇ SONUCU\n📅 23 Aralık Çarşamba\n🕙 22.00\n🟠 Turuncu Takım kazandı!\nTebrikler Turuncu Takım! 👏\n\nMaç detaylarını görüntüle:\nhttps://sehri-naz-halisaha.vercel.app/mac/2',
  );
  assert.equal(
    resultMessage({ id: 2, date: DATE, result: 'DRAW' }),
    '🤝 ŞEHRİ NAZ HALISAHA GRUBU\nMAÇ SONUCU\n📅 23 Aralık Çarşamba\n🕙 22.00\nMaç beraberlikle sonuçlandı.\nHer iki takımın da ayağına sağlık!\n\nMaç detaylarını görüntüle:\nhttps://sehri-naz-halisaha.vercel.app/mac/2',
  );
  for (const r of ['BLUE', 'ORANGE', 'DRAW'] as const) assert.ok(!/\d+\s*[-–:]\s*\d+/.test(resultMessage({ id: 2, date: DATE, result: r }).split('\n🕙')[1].split('\n').slice(1).join('\n')));
});

test('isimler düz metindir: biçimlendirme, satır ekleme ve görünmez karakterler mesajı bozamaz', () => {
  assert.equal(plainName('*Kalın* _İtalik_ ~Üstü~ `kod`'), 'Kalın İtalik Üstü kod');
  assert.equal(plainName('Ali\nVeli\r\n🔵 Mavi Takım: 7/7'), 'Ali Veli 🔵 Mavi Takım: 7/7');
  assert.equal(plainName('Ay\u202eşe\u200b Gül\u0000'), 'Ayşe Gül');
  assert.equal(plainName('  Çağrı   Öztürk  '), 'Çağrı Öztürk');
  const text = attendanceMessage({ id: 1, date: DATE, name: '*Ali*\nMavi takımda 7 kişilik boş yer var.', from: 'SUBSTITUTE', blue: 7, orange: 7 });
  assert.equal(text.split('\n').length, 10, 'isim yeni satır ekleyemez');
  assert.ok(!text.includes('*') && !/\nMavi takımda/.test(text));
  const roster = rosterMessage({ id: 1, date: DATE, blue: ['_x_\n8. Sahte'], orange: [], subs: ['~y~'] });
  assert.ok(roster.includes('1. x 8. Sahte') && roster.includes('- y') && !/[_~*`]/.test(roster));
});

/* ---------------- Paylaşım kararları (kayıtlı maç verisinden) ---------------- */

const row = (id: number, team: Team, first = 'Oyuncu', last = `No${id}`): RosterRow => ({ team, player_id: id, players: { first_name: first, last_name: last } });
const full = (extra: RosterRow[] = []): RosterRow[] => [
  ...Array.from({ length: 7 }, (_, i) => row(i + 1, 'BLUE')),
  ...Array.from({ length: 7 }, (_, i) => row(i + 8, 'ORANGE')),
  ...extra,
];
const FUTURE = '2999-01-06T19:00:00Z';
const snap = (o: Partial<SavedMatch> = {}): SavedMatch => ({ id: 9, match_date: FUTURE, status: 'SCHEDULED', result: null, roster_version: 4, match_players: full(), ...o });

test('kadro paylaşımı: yalnızca planlanmış, başlamamış ve 7/7 maçta; 6/7, iptal, başlamış veya tamamlanmışta yok', () => {
  const ok = rosterShare(snap({ match_players: full([row(20, 'SUBSTITUTE', 'Yedek', 'Biri'), row(21, 'UNAVAILABLE', 'Gelemez', 'Kişi')]) }));
  assert.ok(ok);
  assert.equal(ok.key, '4');
  assert.match(ok.text, /👥 YEDEKLER\n- Yedek Biri\n/);
  assert.ok(!ok.text.includes('Gelemez'), 'gelemeyecekler mesaja girmez');
  assert.equal(rosterShare(snap({ match_players: full().slice(1) })), null, '6/7');
  assert.equal(rosterShare(snap({ match_players: full().filter((r) => r.player_id !== 14) })), null, 'turuncu 6/7');
  assert.equal(rosterShare(snap({ status: 'CANCELLED' })), null);
  assert.equal(rosterShare(snap({ status: 'COMPLETED', result: 'BLUE' })), null);
  assert.equal(rosterShare(snap({ match_date: '2026-12-23T19:00:00Z' }), Date.parse('2026-12-23T19:00:00Z')), null, 'başlama anında');
  assert.ok(rosterShare(snap({ match_date: '2026-12-23T19:00:00Z' }), Date.parse('2026-12-23T18:59:00Z')));
  assert.ok(!rosterShare(snap({ match_players: full([row(20, 'UNAVAILABLE')]) }))!.text.includes('YEDEKLER'), 'yedek yoksa bölüm yok');
});

test('katılım paylaşımı: yalnızca gerçek değişiklikte; tekrar bildirim, kadroda olmama ve araya giren değişiklikte yok', () => {
  const after = snap({ roster_version: 7, match_players: [...full().filter((r) => r.player_id !== 3), row(3, 'UNAVAILABLE', 'Ahmet', 'Yılmaz')] });
  const share = attendanceShare(after, 3, 'BLUE');
  assert.ok(share);
  assert.equal(share.key, '7');
  assert.match(share.text, /👤 Ahmet Yılmaz, bu maça/);
  assert.match(share.text, /Mavi Takım: 6\/7\n🟠 Turuncu Takım: 7\/7\nMavi takımda 1 kişilik boş yer var\./);
  assert.equal(attendanceShare(after, 3, 'UNAVAILABLE'), null, 'zaten gelemeyecekti: yeni olay yok');
  assert.equal(attendanceShare(after, 3, null), null);
  assert.equal(attendanceShare(after, 99, 'BLUE'), null, 'kadroda olmayan');
  assert.equal(attendanceShare(snap(), 3, 'BLUE'), null, 'kayıtlı durum gelemeyecek değilse (ör. arada geri alındı)');
  const sub = attendanceShare(snap({ match_players: full([row(30, 'UNAVAILABLE', 'Yedek', 'Oyuncu')]) }), 30, 'SUBSTITUTE');
  assert.ok(sub && !/boş yer/.test(sub.text));
});

test('sonuç paylaşımı: kayıtlı sonuçtan; düzeltme yeni mesaj üretir; iptal veya sonuçsuz maçta yok', () => {
  const blue = resultShare(snap({ status: 'COMPLETED', result: 'BLUE' }));
  const draw = resultShare(snap({ status: 'COMPLETED', result: 'DRAW' }));
  assert.ok(blue && draw);
  assert.match(blue.text, /Mavi Takım kazandı/);
  assert.match(draw.text, /beraberlikle/);
  assert.notEqual(blue.key, draw.key);
  assert.equal(resultShare(snap({ status: 'CANCELLED' })), null);
  assert.equal(resultShare(snap({ status: 'CANCELLED', result: 'BLUE' })), null, 'iptal edilmiş maçın eski sonucu da paylaşılmaz');
  assert.equal(resultShare(snap({ status: 'SCHEDULED' })), null);
});

test('eski mesaj gösterilmez: sayfadaki güncel kayıt farklıysa veya kaydedilmemiş değişiklik varsa canShare false', () => {
  const s = { key: '4', text: 'x' };
  assert.equal(canShare(s, '4'), true);
  assert.equal(canShare(s, '5'), false, 'başka admin kadroyu değiştirdi');
  assert.equal(canShare(s, undefined), false, 'kaydedilmemiş değişiklik / iptal / başlamış');
  assert.equal(canShare(undefined, '4'), false, 'başarısız işlem: paylaşım yok');
});

test('mesajlar kişisel veri içermez (telefon, hash, oturum bilgisi)', () => {
  const players = full([row(20, 'SUBSTITUTE')]).map((r) => ({ ...r, players: { ...r.players, phone: '5329998877', password_hash: 'h', token: 't' } }));
  const m = snap({ match_players: players, status: 'SCHEDULED' });
  const texts = [rosterShare(m)!.text, resultShare({ ...m, status: 'COMPLETED', result: 'ORANGE' })!.text];
  const away = { ...m, match_players: players.map((r) => (r.player_id === 20 ? { ...r, team: 'UNAVAILABLE' as Team } : r)) };
  texts.push(attendanceShare(away, 20, 'SUBSTITUTE')!.text);
  for (const t of texts) assert.ok(!/5329998877|password|token|\b\d{10}\b/.test(t));
});

/* ---------------- Gerçek veritabanı akışı (PGlite + migration'lar) ---------------- */

const DIR = new URL('../supabase/migrations/', import.meta.url);
const SQL = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort().map((f) => readFileSync(new URL(f, DIR), 'utf8'));

async function setup() {
  const pg = new PGlite();
  await pg.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  for (const sql of SQL) await pg.exec(sql);
  const one = async (sql: string, params: unknown[] = []) => (await pg.query<Record<string, unknown>>(sql, params)).rows[0];
  const ids: number[] = [];
  for (let i = 0; i < 16; i++) ids.push(Number((await one('select player_login($1, $2, $3) as id', ['Oyuncu', `Ad${i}`, `5330001${String(i).padStart(3, '0')}`])).id));
  /** lib/queries.ts getMatch ile aynı alanlar. */
  const snapshot = async (m: number): Promise<SavedMatch> => {
    const match = await one('select id::int, match_date, status, result, roster_version::int from matches where id = $1', [m]);
    const rows = (
      await pg.query<{ team: Team; player_id: number; first_name: string; last_name: string }>(
        'select mp.team, mp.player_id::int, p.first_name, p.last_name from match_players mp join players p on p.id = mp.player_id where mp.match_id = $1',
        [m],
      )
    ).rows;
    return {
      ...(match as Omit<SavedMatch, 'match_players'>),
      match_date: new Date(match.match_date as string).toISOString(),
      match_players: rows.map((r) => ({ team: r.team, player_id: r.player_id, players: { first_name: r.first_name, last_name: r.last_name } })),
    };
  };
  const version = async (m: number) => (await snapshot(m)).roster_version;
  const save = (m: number, blue: number[], orange: number[], subs: number[], v: number, correction = false) =>
    pg.query('select save_roster($1, $2, $3, $4, $5, $6, $7)', [m, blue, orange, subs, [], correction, v]);
  /** setAttendance action'ının sırası: önceki liste -> set_attendance -> güncel kayıttan paylaşım. */
  const declare = async (m: number, p: number) => {
    const before = (await one('select team from match_players where match_id = $1 and player_id = $2', [m, p]))?.team as Team | undefined;
    await one('select set_attendance($1, $2, false)', [m, p]);
    return before && before !== 'UNAVAILABLE' ? attendanceShare(await snapshot(m), p, before) : null;
  };
  const match = async (date: string) => Number((await one('insert into matches (match_date) values ($1) returning id', [date])).id);
  return { pg, one, ids, snapshot, version, save, declare, match };
}

test('akış: 7/7 kayıt paylaşılır, oyuncu ayrılınca 6/7 olur ve kadro paylaşımı geçersizleşir; tekrar bildirim yeni olay üretmez', async () => {
  const { ids, snapshot, version, save, declare, match } = await setup();
  const m = await match(new Date(Date.now() + 3 * 86_400_000).toISOString());
  await save(m, ids.slice(0, 7), ids.slice(7, 14), ids.slice(14), await version(m));
  const roster = rosterShare(await snapshot(m));
  assert.ok(roster);
  assert.equal(canShare(roster, String(await version(m))), true);
  assert.match(roster.text, /👥 YEDEKLER\n- Oyuncu Ad14\n- Oyuncu Ad15/);

  const att = await declare(m, ids[2]);
  assert.ok(att);
  assert.match(att.text, /👤 Oyuncu Ad2, bu maça katılamayacağını bildirdi\.[\s\S]*Mavi Takım: 6\/7\n🟠 Turuncu Takım: 7\/7\nMavi takımda 1 kişilik boş yer var\./);
  assert.equal(canShare(roster, String(await version(m))), false, 'kadro değişti: eski kadro mesajı gösterilmez');
  assert.equal(rosterShare(await snapshot(m)), null, '6/7 kadro paylaşılmaz');
  assert.equal(await declare(m, ids[2]), null, 'tekrar bildirim: yeni paylaşım yok');

  const sub = await declare(m, ids[14]);
  assert.ok(sub && !/boş yer/.test(sub.text) && /Mavi Takım: 6\/7/.test(sub.text));
});

test('akış: iki admin; eski sürümle kayıt reddedilir ve paylaşım üretilmez; güncel kayıt yeni mesaj üretir', async () => {
  const { pg, ids, snapshot, version, save, match } = await setup();
  const m = await match(new Date(Date.now() + 3 * 86_400_000).toISOString());
  const v0 = await version(m);
  await save(m, ids.slice(0, 7), ids.slice(7, 14), [], v0); // admin A
  const a = rosterShare(await snapshot(m))!;
  await save(m, ids.slice(0, 7), [...ids.slice(8, 14), ids[15]], [ids[7]], await version(m)); // admin B
  assert.equal(canShare(a, String(await version(m))), false, "A'nın mesajı artık gösterilmez");
  const b = rosterShare(await snapshot(m))!;
  assert.match(b.text, /- Oyuncu Ad7/);
  await assert.rejects(save(m, ids.slice(0, 7), ids.slice(7, 14), [], v0), /başka bir kullanıcı tarafından güncellendi/);
  assert.equal(canShare(b, String(await version(m))), true);
  // Başlamış maç: kadro paylaşılmaz.
  await pg.query("update matches set match_date = now() - interval '1 hour' where id = $1", [m]);
  assert.equal(rosterShare(await snapshot(m)), null);
});

test('akış: sonuç girişi ve düzeltmesi kayıtlı sonuçtan mesaj üretir; liderlik tablosu kuralları aynı kalır', async () => {
  const { pg, one, ids, snapshot, version, save, match } = await setup();
  const m = await match(new Date(Date.now() - 86_400_000).toISOString());
  await save(m, ids.slice(0, 7), ids.slice(7, 14), [ids[14]], await version(m));
  await assert.rejects(pg.query('select set_result($1, $2)', [m, 'GOAL']));
  assert.equal(resultShare(await snapshot(m)), null, 'başarısız sonuç: paylaşım yok');
  await pg.query('select set_result($1, $2)', [m, 'BLUE']);
  const first = resultShare(await snapshot(m))!;
  assert.match(first.text, /Mavi Takım kazandı/);
  await pg.query('select set_result($1, $2)', [m, 'DRAW']);
  const fixed = resultShare(await snapshot(m))!;
  assert.match(fixed.text, /beraberlikle/);
  assert.equal(canShare(first, (await snapshot(m)).result!), false, 'düzeltmeden önceki mesaj gösterilmez');
  const stats = await one('select sum(played)::int as p, sum(draws)::int as d, sum(wins)::int as w from player_stats');
  assert.deepEqual(stats, { p: 14, d: 14, w: 0 }, 'yedek istatistik almaz; düzeltme yeniden hesaplanır');
  // İptal edilen maç sonuç alamaz ve paylaşılmaz.
  const c = await match(new Date(Date.now() - 2 * 86_400_000).toISOString());
  await pg.query("update matches set status = 'CANCELLED' where id = $1", [c]);
  await assert.rejects(pg.query('select set_result($1, $2)', [c, 'BLUE']));
  assert.equal(resultShare(await snapshot(c)), null);
});
