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
  isStaleRoster,
  matchUrl,
  missingMessage,
  plainName,
  resultMessage,
  resultShare,
  rosterMessage,
  rosterShare,
  SITE_URL,
  whatsappAppUrl,
  whatsappUrl,
  isMobileDevice,
  isRosterExpired,
  ROSTER_TTL_MS,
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

/* ---------------- PR #7: mobil WhatsApp uygulama bağlantısı ---------------- */

const APP_PREFIX = 'whatsapp://send?text=';
const decodeApp = (url: string) => {
  assert.ok(url.startsWith(APP_PREFIX), url.slice(0, 40));
  return decodeURIComponent(url.slice(APP_PREFIX.length));
};

test('mobil bağlantı: whatsapp://send?text=…, alıcı/telefon yok; tek kodlama; Türkçe, emoji, satır sonu, *kalın*, % korunur', () => {
  const text = '⚽ *ŞEHRİ NAZ* çğıöşü ÇĞİÖŞÜ\n📅 23 Aralık\n7. ❌ BOŞ\n100% & ?=#+ /';
  const url = whatsappAppUrl(text);
  assert.equal(decodeApp(url), text);
  assert.ok(!/phone=|[?&](to|recipient)=/.test(url), 'alıcı belirtilmez');
  assert.ok(url.includes('%0A') && url.includes('100%25') && !url.includes('%250A') && !url.includes('%25F0'), 'çift kodlama yok');
  assert.ok(!/[\s#&?=+]/.test(url.slice(APP_PREFIX.length)), 'kodlanmamış ayraç yok');
  const u = new URL(url);
  assert.equal(u.protocol, 'whatsapp:');
  assert.equal(u.searchParams.get('text'), text);
  // Masaüstü ve mobil aynı kodlanmış metni taşır.
  assert.equal(url.slice(APP_PREFIX.length), whatsappUrl(text).slice(PREFIX.length));
});

test('mobil ve masaüstü bağlantı: dört mesaj türü (tam ve eksik kadro dahil) birebir aktarılır', () => {
  const blue = ['Ahmet Yılmaz', 'Ali Demir', 'Şükrü Öz', 'Murat Çelik', 'Emre Aydın', 'Can Özkan', 'Kemal Er'];
  const orange = ['Mustafa Yıldız', 'Burak Koç', 'Hakan Şahin', 'Onur Arslan', 'Fatih Kurt', 'Oğuz Akın', 'İlker Ün'];
  const messages = [
    attendanceMessage({ id: 3, date: DATE, name: 'Çağrı Öztürk', from: 'BLUE', blue: 6, orange: 7 }),
    rosterMessage({ id: 3, date: DATE, blue, orange, subs: ['Ümit İğde'] }),
    missingMessage({ id: 3, date: DATE, blue: blue.slice(0, 5), orange, subs: ['Ümit İğde'] }),
    resultMessage({ id: 3, date: DATE, result: 'ORANGE' }),
  ];
  for (const text of messages) {
    assert.equal(decodeApp(whatsappAppUrl(text)), text);
    assert.equal(decode(whatsappUrl(text)), text);
    assert.ok(decodeApp(whatsappAppUrl(text)).includes('https://sehri-naz-halisaha.vercel.app/mac/3'));
  }
  assert.match(decodeApp(whatsappAppUrl(messages[2])), /\*MAVİ TAKIM \(5\/7\)\*\n\n1\. Ahmet Yılmaz[\s\S]*6\. ❌ BOŞ\n7\. ❌ BOŞ[\s\S]*- Ümit İğde[\s\S]*\*Toplam 2 oyuncuya/);
});

test('cihaz tespiti: iPhone, iPad (iPadOS dahil), Android mobil; masaüstü tarayıcılar değil', () => {
  const ua = {
    iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
    ipad: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
    android: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
    linux: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  };
  assert.equal(isMobileDevice({ userAgent: ua.iphone, maxTouchPoints: 5 }), true);
  assert.equal(isMobileDevice({ userAgent: ua.ipad, maxTouchPoints: 5 }), true);
  assert.equal(isMobileDevice({ userAgent: ua.mac, maxTouchPoints: 5 }), true, 'iPadOS Safari Mac olarak tanıtır');
  assert.equal(isMobileDevice({ userAgent: ua.android, maxTouchPoints: 5 }), true);
  assert.equal(isMobileDevice({ userAgent: ua.mac, maxTouchPoints: 0 }), false, 'gerçek Mac: masaüstü (wa.me)');
  assert.equal(isMobileDevice({ userAgent: ua.windows, maxTouchPoints: 10 }), false, 'dokunmatik Windows: masaüstü');
  assert.equal(isMobileDevice({ userAgent: ua.linux }), false);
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

const NAMES = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix} ${i + 1}`);
/** Eksik duyurusundaki bir takımın 7 yeri (numaralı satırlar). */
const slots = (text: string, title: 'MAVİ TAKIM' | 'TURUNCU TAKIM') => {
  const part = text.split(`*${title} (`)[1].split('\n\n')[1];
  return part.split('\n');
};

test('eksik kadro duyurusu: örnek biçim birebir (Mavi 6/7, Turuncu 7/7, yedek)', () => {
  const text = missingMessage({
    id: 1,
    date: DATE,
    blue: ['Ahmet Yılmaz', 'Ali Demir', 'Serkan Kaya', 'Murat Çelik', 'Emre Aydın', 'Can Özkan'],
    orange: ['Mustafa Yıldız', 'Burak Koç', 'Hakan Şahin', 'Onur Arslan', 'Fatih Kurt', 'Oğuz Akın', 'Tolga Doğan'],
    subs: ['Example Substitute'],
  });
  assert.equal(
    text,
    [
      '⚽ *ŞEHRİ NAZ HALISAHA GRUBU*',
      '',
      '📢 *EKSİK OYUNCU DUYURUSU*',
      '',
      '📅 23 Aralık Çarşamba',
      '🕙 22.00',
      '',
      '🔵 *MAVİ TAKIM (6/7)*',
      '',
      '1. Ahmet Yılmaz',
      '2. Ali Demir',
      '3. Serkan Kaya',
      '4. Murat Çelik',
      '5. Emre Aydın',
      '6. Can Özkan',
      '7. ❌ BOŞ',
      '',
      '⚠️ 1 kişilik boş yer var.',
      '',
      '🟠 *TURUNCU TAKIM (7/7)*',
      '',
      '1. Mustafa Yıldız',
      '2. Burak Koç',
      '3. Hakan Şahin',
      '4. Onur Arslan',
      '5. Fatih Kurt',
      '6. Oğuz Akın',
      '7. Tolga Doğan',
      '',
      '✅ Kadro tamamlandı.',
      '',
      '👥 *YEDEKLER*',
      '',
      '- Example Substitute',
      '',
      '⚠️ *Toplam 1 oyuncuya daha ihtiyacımız var.*',
      '',
      'Katılmak isteyenler gruptan iletişime geçebilir.',
      '',
      'Güncel kadroları görüntüle:',
      'https://sehri-naz-halisaha.vercel.app/mac/1',
    ].join('\n'),
  );
  assert.equal(decode(whatsappUrl(text)), text, 'wa.me bağlantısı birebir geri çözülür');
});

test('eksik kadro duyurusu: tablo (6/7, 7/6, 5/6, 4/4, 0/0) — her takımda tam 7 numaralı yer, önce oyuncular sonra ❌ BOŞ', () => {
  for (const [b, o, total] of [[6, 7, 1], [7, 6, 1], [5, 6, 3], [4, 4, 6], [0, 0, 14]]) {
    const blue = NAMES('Mavi', b), orange = NAMES('Turuncu', o);
    const text = missingMessage({ id: 1, date: DATE, blue, orange, subs: [] });
    for (const [title, names] of [['MAVİ TAKIM', blue], ['TURUNCU TAKIM', orange]] as const) {
      const lines = slots(text, title);
      assert.equal(lines.length, 7, `${title} ${b}/${o}: 7 yer`);
      lines.forEach((l, i) => assert.equal(l, `${i + 1}. ${i < names.length ? names[i] : '❌ BOŞ'}`));
      const status = names.length === 7 ? '✅ Kadro tamamlandı.' : `⚠️ ${7 - names.length} kişilik boş yer var.`;
      assert.ok(text.includes(`*${title} (${names.length}/7)*\n\n${lines.join('\n')}\n\n${status}\n\n`), `${title} durum satırı`);
    }
    assert.equal((text.match(/❌ BOŞ/g) ?? []).length, total, `${b}/${o}: ${total} boş yer`);
    assert.ok(text.includes(`⚠️ *Toplam ${total} oyuncuya daha ihtiyacımız var.*`));
    assert.ok(!text.includes('YEDEKLER'), 'yedek yoksa bölüm yok');
  }
  // Türkçede sayıdan sonra isim tekil kalır ("1 kişilik", "3 oyuncuya"); "kişiler/oyunculara" kullanılmaz.
  assert.ok(!/kişiler|oyunculara/.test(missingMessage({ id: 1, date: DATE, blue: [], orange: NAMES('T', 6), subs: [] })));
});

test('eksik kadro duyurusu: isimler düz metin; biçimlendirme yalnızca başlıklarda', () => {
  const text = missingMessage({ id: 1, date: DATE, blue: ['*Kalın* Ali', '_Veli_\n8. Sahte'], orange: ['~Çizik~ `kod`'], subs: ['*Yedek*'] });
  assert.ok(text.includes('1. Kalın Ali\n2. Veli 8. Sahte\n3. ❌ BOŞ'));
  assert.ok(text.includes('1. Çizik kod\n2. ❌ BOŞ') && text.includes('- Yedek'));
  const names = slots(text, 'MAVİ TAKIM').concat(slots(text, 'TURUNCU TAKIM'));
  assert.ok(names.every((l) => !/[*_~`]/.test(l)), 'isim satırlarında biçimlendirme karakteri yok');
  assert.equal(slots(text, 'MAVİ TAKIM').length, 7, 'isimdeki satır sonu yeni satır eklemez');
  // Başlıklar WhatsApp kalın biçiminde.
  for (const h of ['*ŞEHRİ NAZ HALISAHA GRUBU*', '*EKSİK OYUNCU DUYURUSU*', '*MAVİ TAKIM (2/7)*', '*TURUNCU TAKIM (1/7)*', '*YEDEKLER*', '*Toplam 11 oyuncuya daha ihtiyacımız var.*'])
    assert.ok(text.includes(h), h);
});

test('kadro paylaşımı: 7/7 → mevcut KADROLAR HAZIR (değişmedi); eksik → isimli eksik duyurusu; boş kadro da paylaşılır', () => {
  const ok = rosterShare(snap({ match_players: full([row(20, 'SUBSTITUTE', 'Yedek', 'Biri'), row(21, 'UNAVAILABLE', 'Gelemez', 'Kişi')]) }));
  assert.ok(ok);
  assert.equal(ok.key, '4');
  assert.ok(ok.text.startsWith('⚽ ŞEHRİ NAZ HALISAHA GRUBU\nKADROLAR HAZIR!\n📅 '), 'tam kadro şablonu değişmedi (kalın yok)');
  assert.match(ok.text, /👥 YEDEKLER\n- Yedek Biri\n/);
  assert.ok(!ok.text.includes('Gelemez') && !ok.text.includes('❌'), 'gelemeyecekler mesaja girmez');
  const missing = rosterShare(snap({ match_players: [...full().filter((r) => ![1, 2, 8].includes(r.player_id)), row(20, 'SUBSTITUTE', 'Yedek', 'Biri'), row(21, 'UNAVAILABLE', 'Gelemez', 'Kişi')] }))!;
  assert.match(missing.text, /\*EKSİK OYUNCU DUYURUSU\*[\s\S]*\*MAVİ TAKIM \(5\/7\)\*[\s\S]*\*TURUNCU TAKIM \(6\/7\)\*[\s\S]*\*Toplam 3 oyuncuya/);
  assert.deepEqual(slots(missing.text, 'MAVİ TAKIM'), ['1. Oyuncu No3', '2. Oyuncu No4', '3. Oyuncu No5', '4. Oyuncu No6', '5. Oyuncu No7', '6. ❌ BOŞ', '7. ❌ BOŞ']);
  assert.ok(missing.text.includes('👥 *YEDEKLER*\n\n- Yedek Biri') && !missing.text.includes('Gelemez'), 'yedek var, gelemeyecek yok');
  assert.match(rosterShare(snap({ match_players: full().filter((r) => r.player_id !== 14) }))!.text, /\*MAVİ TAKIM \(7\/7\)\*[\s\S]*✅ Kadro tamamlandı\.[\s\S]*\*TURUNCU TAKIM \(6\/7\)\*[\s\S]*7\. ❌ BOŞ\n\n⚠️ 1 kişilik boş yer var\.[\s\S]*Toplam 1 oyuncuya/);
  assert.match(rosterShare(snap({ match_players: full().filter((r) => ![1, 2, 3, 8, 9, 10].includes(r.player_id)) }))!.text, /Toplam 6 oyuncuya/);
  const empty = rosterShare(snap({ match_players: [] }))!.text;
  assert.equal((empty.match(/❌ BOŞ/g) ?? []).length, 14, 'boş kadro: 14 boş yer');
  assert.match(empty, /Toplam 14 oyuncuya/);
});

test('kadro paylaşımı: yedekler ve gelemeyecekler takım kapasitesine sayılmaz; yedek otomatik takıma alınmaz', () => {
  const extra = Array.from({ length: 5 }, (_, i) => row(30 + i, 'SUBSTITUTE'));
  const away = Array.from({ length: 5 }, (_, i) => row(40 + i, 'UNAVAILABLE'));
  const players = [...full().filter((r) => ![1, 2, 8].includes(r.player_id)), ...extra, ...away];
  const text = rosterShare(snap({ match_players: players }))!.text;
  assert.match(text, /MAVİ TAKIM \(5\/7\)[\s\S]*⚠️ 2 kişilik[\s\S]*TURUNCU TAKIM \(6\/7\)[\s\S]*⚠️ 1 kişilik[\s\S]*Toplam 3 oyuncuya/);
  assert.equal((text.match(/❌ BOŞ/g) ?? []).length, 3, 'yedekler boş yerleri doldurmaz');
  assert.ok(!/No4[0-4]/.test(text), 'gelemeyecekler yazılmaz');
  assert.match(text, /- Oyuncu No30\n- Oyuncu No31/);
  assert.match(rosterShare(snap({ match_players: [...extra, ...away] }))!.text, /Toplam 14 oyuncuya/);
});

test('kadro paylaşımı: iptal, başlamış ve tamamlanmış maçta yok', () => {
  for (const players of [full(), []]) {
    assert.equal(rosterShare(snap({ status: 'CANCELLED', match_players: players })), null);
    assert.equal(rosterShare(snap({ status: 'COMPLETED', result: 'BLUE', match_players: players })), null);
    assert.equal(rosterShare(snap({ match_date: '2026-12-23T19:00:00Z', match_players: players }), Date.parse('2026-12-23T19:00:00Z')), null, 'başlama anında');
  }
  assert.ok(rosterShare(snap({ match_date: '2026-12-23T19:00:00Z' }), Date.parse('2026-12-23T18:59:00Z')));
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

test('eski katılım/sonuç mesajı gösterilmez: sayfadaki güncel kayıt farklıysa canShare false', () => {
  const s = { key: '4', text: 'x' };
  assert.equal(canShare(s, '4'), true);
  assert.equal(canShare(s, '5'), false, 'kayıt bu arada değişti');
  assert.equal(canShare(s, undefined), false, 'paylaşım bu formda kapalı (ör. tekrar katılım)');
  assert.equal(canShare(undefined, '4'), false, 'başarısız işlem: paylaşım yok');
});

test('mesajlar kişisel veri içermez (telefon, hash, oturum bilgisi)', () => {
  const players = full([row(20, 'SUBSTITUTE')]).map((r) => ({ ...r, players: { ...r.players, phone: '5329998877', password_hash: 'h', token: 't' } }));
  const m = snap({ match_players: players, status: 'SCHEDULED' });
  const texts = [rosterShare(m)!.text, rosterShare({ ...m, match_players: players.slice(3) })!.text, resultShare({ ...m, status: 'COMPLETED', result: 'ORANGE' })!.text];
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

test('akış: kadro mesajı her zaman en son kayıtlı kadrodan; araya giren katılım bildirimi mesajı günceller', async () => {
  const { ids, snapshot, version, save, declare, match } = await setup();
  const m = await match(new Date(Date.now() + 3 * 86_400_000).toISOString());
  assert.match(rosterShare(await snapshot(m))!.text, /Toplam 14 oyuncuya/, 'yeni maçın boş kadrosu');
  await save(m, ids.slice(0, 7), ids.slice(7, 14), ids.slice(14), await version(m));
  const roster = rosterShare(await snapshot(m))!;
  assert.match(roster.text, /KADROLAR HAZIR![\s\S]*👥 YEDEKLER\n- Oyuncu Ad14\n- Oyuncu Ad15/);

  // Admin paylaşmadan önce bir oyuncu gelemeyeceğini bildirir: mesaj güncel kadrodan yeniden üretilir.
  const att = await declare(m, ids[2]);
  assert.ok(att);
  assert.match(att.text, /👤 Oyuncu Ad2, bu maça katılamayacağını bildirdi\.[\s\S]*Mavi Takım: 6\/7\n🟠 Turuncu Takım: 7\/7\nMavi takımda 1 kişilik boş yer var\./);
  const now = rosterShare(await snapshot(m))!;
  assert.match(now.text, /EKSİK OYUNCU DUYURUSU[\s\S]*MAVİ TAKIM \(6\/7\)[\s\S]*7\. ❌ BOŞ\n\n⚠️ 1 kişilik boş yer var\.\n\n🟠 \*TURUNCU TAKIM \(7\/7\)\*[\s\S]*✅ Kadro tamamlandı\.[\s\S]*Toplam 1 oyuncuya/);
  assert.notEqual(now.key, roster.key);
  assert.ok(!now.text.includes('Ad2'), 'gelemeyecek oyuncu yazılmaz');
  assert.equal(await declare(m, ids[2]), null, 'tekrar bildirim: yeni paylaşım yok');

  // Yedeğin ayrılması takım kapasitesini değiştirmez; yedek otomatik takıma alınmaz.
  const sub = await declare(m, ids[14]);
  assert.ok(sub && !/boş yer/.test(sub.text) && /Mavi Takım: 6\/7/.test(sub.text));
  assert.match(rosterShare(await snapshot(m))!.text, /MAVİ TAKIM \(6\/7\)[\s\S]*Toplam 1 oyuncuya/);
  assert.equal((await snapshot(m)).match_players.find((r) => r.player_id === ids[15])?.team, 'SUBSTITUTE');
});

test('akış: iki admin; eski sürümle kayıt reddedilir; her kayıttan sonra mesaj en son kadroyu yansıtır', async () => {
  const { pg, ids, snapshot, version, save, match } = await setup();
  const m = await match(new Date(Date.now() + 3 * 86_400_000).toISOString());
  const v0 = await version(m);
  await save(m, ids.slice(0, 5), ids.slice(7, 13), [], v0); // admin A: 5/7 ve 6/7
  assert.match(rosterShare(await snapshot(m))!.text, /Toplam 3 oyuncuya/);
  await save(m, ids.slice(0, 7), [...ids.slice(8, 14), ids[15]], [ids[7]], await version(m)); // admin B: 7/7
  const b = rosterShare(await snapshot(m))!;
  assert.match(b.text, /KADROLAR HAZIR![\s\S]*- Oyuncu Ad7/);
  await assert.rejects(save(m, ids.slice(0, 7), ids.slice(7, 14), [], v0), /başka bir kullanıcı tarafından güncellendi/);
  assert.equal(rosterShare(await snapshot(m))!.text, b.text, 'başarısız kayıt kadroyu ve mesajı değiştirmez');
  // Başlamış, iptal edilmiş maç: kadro paylaşılmaz.
  await pg.query("update matches set match_date = now() - interval '1 hour' where id = $1", [m]);
  assert.equal(rosterShare(await snapshot(m)), null);
  const c = await match(new Date(Date.now() + 5 * 86_400_000).toISOString());
  await pg.query("update matches set status = 'CANCELLED' where id = $1", [c]);
  assert.equal(rosterShare(await snapshot(c)), null);
});

test('kadro mesajı süresi: 60 sn sonra (ve arka plandan dönüşte, ts=0) geçersiz; hazır mesajlar süresiz', () => {
  assert.equal(ROSTER_TTL_MS, 60_000);
  const t = 1_000_000;
  assert.equal(isRosterExpired(t, t), false);
  assert.equal(isRosterExpired(t, t + 59_999), false);
  assert.equal(isRosterExpired(t, t + 60_000), true, 'tam 60 sn: geçersiz');
  assert.equal(isRosterExpired(t, t + 3_600_000), true, 'zamanlayıcı arka planda durmuş olsa da dokunma anında yakalanır');
  assert.equal(isRosterExpired(0, t), true, 'arka plandan dönüş: hemen geçersiz');
  assert.equal(isRosterExpired(undefined, t + 10 ** 12), false, 'katılım/gelemeyecek/sonuç mesajı süresi dolmaz');
});

test('akış: iki admin; A kadro mesajını hazırlar, B değiştirir (A sayfası aynı sürümde) → 60 sn sonra A yeniden hazırlar ve güncel kadroyu alır', async () => {
  const { ids, snapshot, version, save, match } = await setup();
  const m = await match(new Date(Date.now() + 3 * 86_400_000).toISOString());
  await save(m, ids.slice(0, 7), ids.slice(7, 14), [], await version(m));
  const pageA = String(await version(m));
  const t0 = 5_000_000;
  const preparedA = { ...rosterShare(await snapshot(m))!, ts: t0 }; // A: 1. adım (7/7)
  assert.match(preparedA.text, /KADROLAR HAZIR!/);
  await save(m, ids.slice(0, 6), ids.slice(7, 14), [ids[6]], await version(m)); // B: Mavi 6/7 (A sayfası yenilenmedi)
  // A sayfasındaki sürüm değişmedi: sürüm koruması bunu göremez; süre koruması görür.
  assert.equal(isStaleRoster(preparedA.key, pageA), false);
  assert.equal(isRosterExpired(preparedA.ts, t0 + 30_000), false, '60 sn içinde aynı hazırlanan mesaj (bilinen kısa pencere)');
  assert.equal(isRosterExpired(preparedA.ts, t0 + 60_000), true, '60 sn sonra eski mesaj kullanılmaz');
  const fresh = rosterShare(await snapshot(m))!; // düğme geri geldi, A tekrar dokunur
  assert.match(fresh.text, /\*MAVİ TAKIM \(6\/7\)\*[\s\S]*7\. ❌ BOŞ/);
  assert.notEqual(fresh.text, preparedA.text);
});

test('eski kadro mesajı: yalnızca sayfadaki sürüm mesajınkinden yeniyse eski sayılır', () => {
  assert.equal(isStaleRoster('11', '10'), false, 'sunucudan gelen daha yeni mesaj, sayfa eski sürümdeyken gizlenmez');
  assert.equal(isStaleRoster('10', '10'), false);
  assert.equal(isStaleRoster('10', '11'), true, 'sayfada daha yeni kadro varsa hazırlanan mesaj eskidir');
  assert.equal(isStaleRoster('9', '10'), true);
  assert.equal(isStaleRoster(undefined, '10'), false, 'hazır metin (katılım/sonuç) sürüm taşımaz');
  assert.equal(isStaleRoster('10', undefined), false);
});

test('akış: iki admin; A eski sayfadayken B kaydeder, A kopyalar → yeni mesaj geçerli; A yeni sürümü görünce eski mesaj eskir', async () => {
  const { ids, snapshot, version, save, match } = await setup();
  const m = await match(new Date(Date.now() + 3 * 86_400_000).toISOString());
  await save(m, ids.slice(0, 7), ids.slice(7, 14), [], await version(m)); // 7/7
  const pageA = String(await version(m)); // 1. Admin A sayfayı açar (ör. sürüm 10)
  await save(m, ids.slice(0, 6), ids.slice(7, 14), [ids[6]], await version(m)); // 2. Admin B kaydeder (sürüm 11): Mavi 6/7
  const fetched = rosterShare(await snapshot(m))!; // 3-4. A yenilemeden kopyalar; sunucu en son kadroyu döner
  assert.ok(Number(fetched.key) > Number(pageA), 'sunucu mesajı daha yeni sürümden');
  assert.match(fetched.text, /\*MAVİ TAKIM \(6\/7\)\*[\s\S]*7\. ❌ BOŞ[\s\S]*Toplam 1 oyuncuya/, 'mesaj B\'nin kaydını yansıtır');
  assert.equal(isStaleRoster(fetched.key, pageA), false, '5-6. sayfa hâlâ eski sürümde: yeni mesaj eski sayılmaz (önizleme, başarı, tekrar dene görünür)');
  assert.equal(isStaleRoster(fetched.key, fetched.key), false, 'sayfa yenilenip aynı sürüme gelince de geçerli');
  // Sonra kadro gerçekten tekrar değişir (sürüm 12) ve sayfa onu gösterir: hazırlanan mesaj artık eskidir.
  await save(m, ids.slice(0, 7), ids.slice(7, 14), [], await version(m));
  const pageNow = String(await version(m));
  assert.equal(isStaleRoster(fetched.key, pageNow), true, 'gerçekten daha yeni kadro: eski mesaj gizlenir');
  assert.match(rosterShare(await snapshot(m))!.text, /KADROLAR HAZIR!/, 'yeni kopyalama yine en son kadrodan');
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

/* ---------- PR #9: kaleci simgesi ---------- */

test('WhatsApp: kartında ana mevkisi Kaleci olan oyuncunun yanında 🧤; puan, numara ve diğer biçim değişmez', () => {
  const gk = (r: RosterRow, position: string | null, jersey: number | null = null): RosterRow => ({
    ...r,
    players: { ...r.players, player_cards: position || jersey ? { primary_position: position, jersey_number: jersey } : null },
  });
  const rows = full([row(20, 'SUBSTITUTE')]).map((r) =>
    r.player_id === 1 ? gk(r, 'GK', 1) : r.player_id === 8 ? gk(r, 'GK') : r.player_id === 2 ? gk(r, 'FWD', 9) : r.player_id === 20 ? gk(r, 'GK') : r,
  );
  const text = rosterShare(snap({ match_players: rows }))!.text;
  assert.match(text, /^1\. Oyuncu No1 🧤$/m);
  assert.match(text, /^\d\. Oyuncu No8 🧤$/m);
  assert.match(text, /^- Oyuncu No20 🧤$/m, 'yedekte de');
  assert.match(text, /^\d\. Oyuncu No2$/m, 'diğer mevkilerde simge yok');
  assert.ok(!/#\d|Forvet|Kaleci|\b9\b/.test(text.replace(/https?:\S+/g, '')), 'numara, mevki adı veya puan yazılmaz');
  // Kartsız kadro: mesaj PR #8 ile birebir aynı.
  assert.equal(rosterShare(snap())!.text, rosterShare(snap({ match_players: full() }))!.text);
  assert.ok(!rosterShare(snap())!.text.includes('🧤'));
  // Eksik kadro mesajında da (dizi biçiminde gelen kart ilişkisi dahil).
  const missingRows = rows.filter((r) => r.player_id !== 3).map((r) => (r.player_id === 1 ? { ...r, players: { ...r.players, player_cards: [{ primary_position: 'GK', jersey_number: 1 }] } } : r));
  const missing = rosterShare(snap({ match_players: missingRows }))!.text;
  assert.match(missing, /❌ BOŞ/);
  assert.match(missing, /^1\. Oyuncu No1 🧤$/m);
});
