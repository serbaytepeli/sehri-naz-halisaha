import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashPassword, signToken, verifyPassword, verifyToken } from '../lib/crypto.ts';
import { fromLocalInput, nextWednesday, normalizeName, normalizePhone, rankPlayers, type StatRow } from '../lib/utils.ts';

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

test('liderlik tablosu galibiyet, yüzde ve alfabeye göre sıralanır', () => {
  const row = (first_name: string, wins: number, played: number): StatRow => ({ id: 0, first_name, last_name: 'X', played, wins, draws: 0, losses: played - wins });
  const ranked = rankPlayers([row('Zeki', 3, 6), row('Ali', 3, 4), row('Çetin', 3, 4), row('Mehmet', 5, 10), row('Burak', 0, 0), row('Can', 0, 2)]);
  assert.deepEqual(
    ranked.map((r) => r.first_name),
    ['Mehmet', 'Ali', 'Çetin', 'Zeki', 'Burak', 'Can'],
  );
});

test('varsayılan maç tarihi sıradaki çarşamba 22.00 (İstanbul)', () => {
  assert.equal(nextWednesday(new Date('2026-12-14T10:00:00+03:00')), '2026-12-16T22:00'); // Pazartesi
  assert.equal(nextWednesday(new Date('2026-12-16T21:59:00+03:00')), '2026-12-16T22:00'); // Çarşamba, maçtan önce
  assert.equal(nextWednesday(new Date('2026-12-16T22:30:00+03:00')), '2026-12-23T22:00'); // Çarşamba, maçtan sonra
  assert.equal(nextWednesday(new Date('2026-12-31T23:00:00+03:00')), '2027-01-06T22:00'); // yıl geçişi
  assert.equal(fromLocalInput('2026-12-16T22:00')?.toISOString(), '2026-12-16T19:00:00.000Z');
  assert.equal(fromLocalInput('geçersiz'), null);
});
