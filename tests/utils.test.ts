import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashPassword, SESSION_MAX_AGE, signToken, verifyPassword, verifyToken } from '../lib/crypto.ts';
import { parseFlag, parseIdList, parseNonNegInt } from '../lib/utils.ts';
import { fromLocalInput, nextWednesday, normalizeName, normalizePhone, rankPlayers, resultBlockReason, rosterChanged, splitMatches, winRateText, type StatRow, type Status } from '../lib/utils.ts';

test('farklı telefon formatları aynı numaraya normalize edilir', () => {
  for (const input of ['05321234567', '5321234567', '+905321234567', '905321234567', '0532 123 45 67', '(0532) 123-45-67', '00905321234567']) {
    assert.equal(normalizePhone(input), '5321234567', input);
  }
  for (const input of ['', '0212 123 45 67', '053212345', '05321234567890', 'abc']) {
    assert.equal(normalizePhone(input), null, input);
  }
});

test('ad ve soyad Türkçe kurallarıyla normalize edilir', () => {
  assert.equal(normalizeName('  ismail   ÇAĞLAR '), 'İsmail Çağlar');
  assert.equal(normalizeName('IŞIK'), 'Işık');
  assert.equal(normalizeName('<script>'), null);
  assert.equal(normalizeName('   '), null);
});

test('oyuncu oturumu admin yetkisine dönüşemez', () => {
  const secret = 'x'.repeat(32);
  const exp = Date.now() + 60_000;
  const player = signToken({ r: 'player', id: 1, exp }, secret);
  assert.equal(verifyToken(player, 'player', secret)?.id, 1);
  assert.equal(verifyToken(player, 'admin', secret), null);

  // Oyuncu belirtecinin içeriği admin olarak değiştirilirse imza geçersiz olur.
  const forged = Buffer.from(JSON.stringify({ r: 'admin', exp })).toString('base64url') + '.' + player.split('.')[1];
  assert.equal(verifyToken(forged, 'admin', secret), null);
  assert.equal(verifyToken(signToken({ r: 'admin', exp }, 'y'.repeat(32)), 'admin', secret), null);
  assert.equal(verifyToken(signToken({ r: 'admin', exp: Date.now() - 1 }, secret), 'admin', secret), null);
  assert.ok(verifyToken(signToken({ r: 'admin', exp }, secret), 'admin', secret));
});

test('admin şifresi hash ile doğrulanır', () => {
  const hash = hashPassword('çok-gizli-şifre');
  assert.ok(!hash.includes('çok-gizli-şifre'));
  assert.ok(verifyPassword('çok-gizli-şifre', hash));
  assert.ok(!verifyPassword('yanlis', hash));
  assert.ok(!verifyPassword('çok-gizli-şifre', 'bozuk'));
});

test('liderlik tablosu galibiyet, yüzde ve alfabeye göre sıralanır; maç oynamayanlar en sonda', () => {
  let id = 0;
  const row = (first_name: string, wins: number, played: number, draws = 0): StatRow => ({ id: ++id, first_name, last_name: 'X', played, wins, draws, losses: played - wins - draws });
  const ranked = rankPlayers([
    row('Ahmet', 0, 0), // hiç oynamadı: oynamış ve hiç kazanamamış oyuncuların da arkasında
    row('Zeki', 3, 6),
    row('Ali', 3, 4),
    row('Çetin', 3, 4),
    row('Mehmet', 5, 10),
    row('Burak', 0, 0),
    row('Can', 0, 2, 1),
    row('Deniz', 0, 3),
  ]);
  assert.deepEqual(
    ranked.map((r) => r.first_name),
    ['Mehmet', 'Ali', 'Çetin', 'Zeki', 'Can', 'Deniz', 'Ahmet', 'Burak'],
  );
  // Tam eşitlikte id ile belirleyici sıralama; giriş sırası sonucu değiştirmez.
  const twins = [{ ...row('Eşit', 1, 2), id: 9 }, { ...row('Eşit', 1, 2), id: 8 }];
  assert.deepEqual(rankPlayers(twins).map((r) => r.id), [8, 9]);
  assert.deepEqual(rankPlayers([...twins].reverse()).map((r) => r.id), [8, 9]);
});

test('galibiyet yüzdesi: maç oynamayan için uzun çizgi, oynayıp kazanamayan için %0', () => {
  const r = { id: 1, first_name: 'A', last_name: 'B', draws: 0 };
  assert.equal(winRateText({ ...r, played: 0, wins: 0, losses: 0 }), '—');
  assert.equal(winRateText({ ...r, played: 3, wins: 0, losses: 3 }), '%0');
  assert.equal(winRateText({ ...r, played: 3, wins: 2, losses: 1 }), '%67');
});

test('varsayılan maç tarihi sıradaki çarşamba 22.00 (İstanbul)', () => {
  assert.equal(nextWednesday(new Date('2026-12-14T10:00:00+03:00')), '2026-12-16T22:00'); // Pazartesi
  assert.equal(nextWednesday(new Date('2026-12-16T21:59:00+03:00')), '2026-12-16T22:00'); // Çarşamba, maçtan önce
  assert.equal(nextWednesday(new Date('2026-12-16T22:30:00+03:00')), '2026-12-23T22:00'); // Çarşamba, maçtan sonra
  assert.equal(nextWednesday(new Date('2026-12-31T23:00:00+03:00')), '2027-01-06T22:00'); // yıl geçişi
  assert.equal(fromLocalInput('2026-12-16T22:00')?.toISOString(), '2026-12-16T19:00:00.000Z');
  assert.equal(fromLocalInput('geçersiz'), null);
});

test('oturum süreleri sınırlıdır (oyuncu en fazla 30 gün, admin en fazla 12 saat)', () => {
  assert.ok(SESSION_MAX_AGE.player <= 60 * 60 * 24 * 30);
  assert.ok(SESSION_MAX_AGE.admin <= 60 * 60 * 12);
});

test('maç listesinde hiçbir maç kaybolmaz; en yakın gelecek maç önce gelir', () => {
  const now = new Date('2026-12-14T12:00:00Z').getTime();
  const m = (id: number, date: string, status: Status) => ({ id, match_date: date, status });
  const all = [
    m(1, '2026-12-02T19:00:00Z', 'COMPLETED'),
    m(2, '2026-12-09T19:00:00Z', 'CANCELLED'),
    m(3, '2026-12-30T19:00:00Z', 'SCHEDULED'),
    m(4, '2026-12-16T19:00:00Z', 'CANCELLED'),
    m(5, '2026-12-23T19:00:00Z', 'SCHEDULED'),
    m(6, '2026-12-14T10:00:00Z', 'SCHEDULED'), // 2 saat önce başladı, sonuç girilmedi: hâlâ gelecek
    m(7, '2026-12-13T19:00:00Z', 'SCHEDULED'), // sonuç girilmemiş eski maç: geçmişte
  ];
  const { next, later, past } = splitMatches(all, now);
  assert.equal(next?.id, 6);
  assert.deepEqual(later.map((x) => x.id), [4, 5, 3]);
  assert.equal(later[0].status, 'CANCELLED');
  assert.deepEqual(past.map((x) => x.id), [7, 2, 1]);
  assert.equal(1 + later.length + past.length, all.length);

  // En yakın gelecek maç iptal edildiyse durumu korunur.
  assert.equal(splitMatches([m(1, '2026-12-16T19:00:00Z', 'CANCELLED'), m(2, '2026-12-23T19:00:00Z', 'SCHEDULED')], now).next?.status, 'CANCELLED');
  assert.equal(splitMatches([], now).next, undefined);
});

test('kadro karşılaştırması ve sonuç kilidi sırası', () => {
  assert.equal(rosterChanged({ 1: 'BLUE', 2: '' }, { 1: 'BLUE' }), false); // '' ile eksik anahtar aynı
  assert.equal(rosterChanged({ 1: 'BLUE' }, { 1: 'ORANGE' }), true);
  assert.equal(rosterChanged({}, { 3: 'SUBSTITUTE' }), true);

  const full = Object.fromEntries(Array.from({ length: 14 }, (_, i) => [i + 1, i < 7 ? 'BLUE' : 'ORANGE'])) as Record<number, 'BLUE' | 'ORANGE'>;
  const open = { cancelled: false, started: true };
  assert.equal(resultBlockReason(open, full, full), null);
  // Öncelik: iptal > başlamadı > kaydedilmemiş değişiklik > eksik kadro
  assert.match(resultBlockReason({ cancelled: true, started: false }, {}, { 1: 'BLUE' })!, /İptal/);
  assert.match(resultBlockReason({ cancelled: false, started: false }, {}, { 1: 'BLUE' })!, /başlamadan/);
  assert.match(resultBlockReason(open, {}, { 1: 'BLUE' })!, /Kaydedilmemiş/);
  assert.match(resultBlockReason(open, { 1: 'BLUE' }, { 1: 'BLUE' })!, /Mavi 1\/7, Turuncu 0\/7/);
});

test('form girdisi: eksik, boş veya hatalı sürüm/sayı değerleri 0\'a dönüşmez, reddedilir', () => {
  assert.equal(parseNonNegInt('0'), 0);
  assert.equal(parseNonNegInt('42'), 42);
  for (const bad of [null, undefined, '', ' ', ' 1', '1 ', '01', '-1', '+1', '1.0', '1e3', '0x10', 'abc', '9007199254740993', '99999999999999999']) {
    assert.equal(parseNonNegInt(bad), null, String(bad));
  }
});

test('form girdisi: katılım yönü yalnızca "1" veya "0"; diğer değerler false sayılmaz, reddedilir', () => {
  assert.equal(parseFlag('1'), true);
  assert.equal(parseFlag('0'), false);
  for (const bad of [null, undefined, '', 'true', 'false', 'on', '2', ' 1', 1, 0]) assert.equal(parseFlag(bad), null, String(bad));
});

test('form girdisi: kopyalanacak oyuncu listesi', () => {
  assert.deepEqual(parseIdList(''), []);
  assert.deepEqual(parseIdList('3,7,12'), [3, 7, 12]);
  for (const bad of [null, undefined, ',', '1,', '1,,2', '0', '1,1', '1, 2', '-1', 'a,b']) assert.equal(parseIdList(bad), null, String(bad));
});
