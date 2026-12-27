// PR #9: oyuncu kartı saf kuralları (genel ortalama, doğrulama, form/istatistik) ve görünürlük/güvenlik kuralları (kaynak kod).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  ALL_SKILLS,
  byName,
  effective,
  GK_SKILLS,
  initials,
  isComplete,
  outcome,
  OUTFIELD_SKILLS,
  overallRating,
  parseCardForm,
  parseJersey,
  parseNickname,
  parseOverrides,
  parseSkill,
  POSITION_ICON,
  POSITIONS,
  recentForm,
  skillGuide,
  skillsFor,
  WEIGHTS,
  type Skill,
  type SkillValues,
} from '../lib/cards.ts';

const all = (skills: readonly Skill[], v: number): SkillValues => Object.fromEntries(skills.map((s) => [s, v]));

/* ---------- Genel ortalama ---------- */

test('ağırlıklar: her mevki için toplam 100, yalnızca o mevkinin becerileri; tablo birebir', () => {
  for (const p of POSITIONS) {
    const w = WEIGHTS[p];
    assert.equal(Object.values(w).reduce((a, b) => a + (b ?? 0), 0), 100, p);
    assert.deepEqual(Object.keys(w).sort(), [...skillsFor(p)].sort(), p);
  }
  assert.deepEqual(WEIGHTS.DEF, { speed: 10, shooting: 5, passing: 15, defending: 35, attacking: 5, stamina: 20, technique: 10 });
  assert.deepEqual(WEIGHTS.MID, { speed: 10, shooting: 10, passing: 25, defending: 10, attacking: 10, stamina: 15, technique: 20 });
  assert.deepEqual(WEIGHTS.FWD, { speed: 15, shooting: 25, passing: 10, defending: 5, attacking: 25, stamina: 10, technique: 10 });
  assert.deepEqual(WEIGHTS.ALL, { speed: 15, shooting: 10, passing: 15, defending: 15, attacking: 15, stamina: 15, technique: 15 });
  assert.deepEqual(WEIGHTS.GK, { reflexes: 30, positioning: 25, one_on_one: 20, handling: 15, distribution: 10 });
  assert.deepEqual(skillsFor('GK'), GK_SKILLS);
  for (const p of ['DEF', 'MID', 'FWD', 'ALL'] as const) assert.deepEqual(skillsFor(p), OUTFIELD_SKILLS);
});

test('formül: round(Σ değer × ağırlık / 10); hepsi 8 → 80, hepsi 10 → 100 (en fazla), hepsi 1 → 10', () => {
  for (const p of POSITIONS) {
    assert.equal(overallRating(p, all(skillsFor(p), 8)), 80, p);
    assert.equal(overallRating(p, all(skillsFor(p), 10)), 100, p);
    assert.equal(overallRating(p, all(skillsFor(p), 1)), 10, p);
  }
  // Defans: savunma ağırlıklı. (8·10 + 4·5 + 7·15 + 10·35 + 3·5 + 9·20 + 6·10) / 10 = 81
  const def = { speed: 8, shooting: 4, passing: 7, defending: 10, attacking: 3, stamina: 9, technique: 6 };
  assert.equal(overallRating('DEF', def), 81);
  // Aynı değerler forvette farklı: (8·15 + 4·25 + 7·10 + 10·5 + 3·25 + 9·10 + 6·10)/10 = 56.5 → 57 (yukarı yuvarlama)
  assert.equal(overallRating('FWD', def), 57);
  // Kaleci: (9·30 + 7·25 + 8·20 + 6·15 + 5·10)/10 = 74.5 → 75
  assert.equal(overallRating('GK', { reflexes: 9, positioning: 7, one_on_one: 8, handling: 6, distribution: 5 }), 75);
});

test('eksik veya geçersiz puan: genel ortalama yok (null); diğer gruptaki puanlar hesaba girmez', () => {
  const v = all(OUTFIELD_SKILLS, 7);
  assert.equal(overallRating('MID', { ...v, technique: null }), null);
  assert.equal(overallRating('MID', { ...v, technique: undefined }), null);
  for (const bad of [0, 11, 7.5, NaN, -1, '7' as unknown as number]) assert.equal(overallRating('MID', { ...v, technique: bad }), null, String(bad));
  assert.equal(overallRating(null, v), null);
  assert.equal(overallRating('XX' as never, v), null);
  // Saha oyuncusu puanları olan kaleci: kaleci becerileri eksik → null.
  assert.equal(overallRating('GK', v), null);
  assert.equal(overallRating('GK', { ...v, ...all(GK_SKILLS, 6) }), 60);
  assert.equal(overallRating('MID', { ...v, ...all(GK_SKILLS, 1) }), 70, 'kaleci puanları saha ortalamasını etkilemez');
  assert.equal(isComplete({ primary_position: 'MID', preferred_foot: null, skills: v }), false, 'ayak seçilmeden kart tamam değil');
  assert.equal(isComplete({ primary_position: 'MID', preferred_foot: 'LEFT', skills: v }), true);
});

test('etkin değer: admin değeri varsa o, yoksa oyuncunun değeri; ortalama etkin değerlerle', () => {
  assert.equal(effective(6, null), 6);
  assert.equal(effective(6, 9), 9);
  assert.equal(effective(null, 4), 4);
  assert.equal(effective(null, null), null);
  const self = all(OUTFIELD_SKILLS, 8);
  const over: SkillValues = { shooting: 5 };
  const eff = Object.fromEntries(OUTFIELD_SKILLS.map((s) => [s, effective(self[s], over[s])]));
  assert.equal(overallRating('FWD', eff), 73, '(800 - 3·25) / 10 = 72.5 → 73');
});

test('rehber metinleri (1-2, 3-4, 5-6, 7-8, 9-10)', () => {
  const expected = [
    'Geliştirmem gereken bir özellik.',
    'Bu konuda biraz zorlanıyorum.',
    'Ortalama seviyedeyim.',
    'Güçlü olduğum bir özellik.',
    'En iyi olduğum özelliklerden biri.',
  ];
  for (let v = 1; v <= 10; v++) assert.equal(skillGuide(v), expected[Math.floor((v - 1) / 2)], String(v));
  assert.equal(skillGuide(null), 'Henüz seçilmedi.');
});

/* ---------- Doğrulama ---------- */

test('lakap: isteğe bağlı, kırpılır, en fazla 25 karakter, Türkçe karakter; HTML/script ve kontrol karakteri reddedilir', () => {
  assert.deepEqual(parseNickname('  Çılgın   Şövalye  '), { ok: true, value: 'Çılgın Şövalye' });
  assert.deepEqual(parseNickname(''), { ok: true, value: null });
  assert.deepEqual(parseNickname('   '), { ok: true, value: null });
  assert.deepEqual(parseNickname(null), { ok: true, value: null });
  assert.deepEqual(parseNickname('İĞÜŞÖÇ ığüşöç'), { ok: true, value: 'İĞÜŞÖÇ ığüşöç' });
  assert.deepEqual(parseNickname("O'Neil Jr. - 10"), { ok: true, value: "O'Neil Jr. - 10" });
  assert.deepEqual(parseNickname('ş'.repeat(25)), { ok: true, value: 'ş'.repeat(25) }, '25 Türkçe karakter');
  for (const bad of ['ş'.repeat(26), '<script>alert(1)</script>', '<b>x</b>', 'a"b', 'a&b', 'x\u0000y', 'Ali\u202eilA', 'javascript:x', '😀', 42, {}]) {
    assert.deepEqual(parseNickname(bad), { ok: false }, String(bad));
  }
});

test('forma numarası: boş veya 1-99 tam sayı; aynı numara birden fazla oyuncuda olabilir (benzersizlik yok)', () => {
  assert.deepEqual(parseJersey(''), { ok: true, value: null });
  assert.deepEqual(parseJersey(null), { ok: true, value: null });
  assert.deepEqual(parseJersey('1'), { ok: true, value: 1 });
  assert.deepEqual(parseJersey('99'), { ok: true, value: 99 });
  for (const bad of ['0', '100', '07', '-1', '1.5', '1e1', ' 7', 'abc', '١٠']) assert.deepEqual(parseJersey(bad), { ok: false }, bad);
});

test('beceri değeri: boş = puan verilmedi, 1-10 tam sayı; diğer her şey geçersiz', () => {
  assert.equal(parseSkill(''), null);
  assert.equal(parseSkill(null), null);
  assert.equal(parseSkill('1'), 1);
  assert.equal(parseSkill('10'), 10);
  for (const bad of ['0', '11', '5.5', '05', 'x', ' 5', '1e1']) assert.equal(parseSkill(bad), undefined, bad);
});

const form = (o: Record<string, string>) => (k: string) => (k in o ? o[k] : null);
const OUT = Object.fromEntries(OUTFIELD_SKILLS.map((s, i) => [`s_${s}`, String(i + 3)]));

test('kart formu: geçerli giriş; yalnızca seçilen mevkinin becerileri okunur', () => {
  const r = parseCardForm(form({ nickname: ' Maestro ', jersey: '10', primary: 'MID', secondary: 'FWD', foot: 'RIGHT', ...OUT, s_reflexes: '9' }));
  assert.deepEqual(r, {
    nickname: 'Maestro',
    jersey: 10,
    primary: 'MID',
    secondary: 'FWD',
    foot: 'RIGHT',
    skills: { speed: 3, shooting: 4, passing: 5, defending: 6, attacking: 7, stamina: 8, technique: 9 },
  });
  const gk = parseCardForm(form({ primary: 'GK', foot: 'LEFT', s_reflexes: '8', s_speed: '1' }));
  assert.ok(typeof gk === 'object');
  assert.deepEqual(Object.keys(gk.skills).sort(), [...GK_SKILLS].sort(), 'kaleci: yalnızca kaleci becerileri');
  assert.equal(gk.skills.reflexes, 8);
  assert.equal(gk.skills.positioning, null, 'eksik beceri yüksek varsayılan almaz');
  // Eksik puanlar taslak olarak kaydedilebilir (ortalama oluşmaz).
  const draft = parseCardForm(form({ primary: 'DEF', foot: 'BOTH' }));
  assert.ok(typeof draft === 'object' && Object.values(draft.skills).every((v) => v === null));
});

test('kart formu: hatalı alanlar Türkçe mesajla reddedilir', () => {
  const base = { primary: 'MID', foot: 'RIGHT' };
  assert.match(String(parseCardForm(form({ ...base, nickname: '<img src=x onerror=alert(1)>' }))), /Lakap/);
  assert.match(String(parseCardForm(form({ ...base, jersey: '0' }))), /Forma numarası/);
  assert.match(String(parseCardForm(form({ foot: 'RIGHT' }))), /Ana mevkini/);
  assert.match(String(parseCardForm(form({ ...base, primary: 'KALECI' }))), /Ana mevkini/);
  assert.match(String(parseCardForm(form({ ...base, secondary: 'MID' }))), /farklı olmalıdır/);
  assert.match(String(parseCardForm(form({ ...base, secondary: 'XYZ' }))), /alternatif mevki/i);
  assert.match(String(parseCardForm(form({ primary: 'MID', foot: 'SAG' }))), /ayağı/);
  assert.match(String(parseCardForm(form({ ...base, s_speed: '11' }))), /1 ile 10/);
  assert.match(String(parseCardForm(form({ ...base, s_speed: '7.5' }))), /1 ile 10/);
});

test('toplu atama yok: ortalama, admin değeri, oyuncu id, tamamlanma gibi alanlar formdan hiç okunmaz', () => {
  const read: string[] = [];
  parseCardForm((k) => {
    read.push(k);
    return { primary: 'FWD', foot: 'LEFT' }[k] ?? '';
  });
  assert.deepEqual(read.sort(), ['foot', 'jersey', 'nickname', 'primary', 'secondary', ...OUTFIELD_SKILLS.map((s) => `s_${s}`)].sort());
});

test('kalibrasyon formu: o_<beceri> boş = admin değerini kaldır, 1-10 = admin değeri; gönderilmeyen beceri değişmez', () => {
  assert.deepEqual(parseOverrides(form({ o_speed: '7', o_shooting: '', o_bogus: '3' }), ALL_SKILLS), { speed: 7, shooting: null });
  assert.deepEqual(parseOverrides(form({}), ALL_SKILLS), {});
  assert.match(String(parseOverrides(form({ o_speed: '0' }), ALL_SKILLS)), /1 ile 10/);
});

/* ---------- İstatistik ve form ---------- */

test('maç sonucu: yalnızca Mavi/Turuncu oyuncu için G/M/B; yedek, gelemeyecek ve sonuçsuz maç sayılmaz', () => {
  assert.equal(outcome('BLUE', 'BLUE'), 'G');
  assert.equal(outcome('BLUE', 'ORANGE'), 'M');
  assert.equal(outcome('ORANGE', 'DRAW'), 'B');
  assert.equal(outcome('SUBSTITUTE', 'BLUE'), null);
  assert.equal(outcome('UNAVAILABLE', 'DRAW'), null);
  assert.equal(outcome('BLUE', null), null);
});

test('son 5 maç: en yeniden eskiye, en fazla 5; oynanmayan maçlar atlanır', () => {
  const day = (d: number) => `2026-0${Math.floor(d / 28) + 1}-${String((d % 28) + 1).padStart(2, '0')}T19:00:00Z`;
  const rows = [
    { team: 'BLUE' as const, result: 'BLUE' as const, match_date: day(1) },
    { team: 'BLUE' as const, result: 'ORANGE' as const, match_date: day(2) },
    { team: 'SUBSTITUTE' as const, result: 'DRAW' as const, match_date: day(3) },
    { team: 'ORANGE' as const, result: 'DRAW' as const, match_date: day(4) },
    { team: 'ORANGE' as const, result: 'ORANGE' as const, match_date: day(5) },
    { team: 'BLUE' as const, result: null, match_date: day(6) },
    { team: 'ORANGE' as const, result: 'BLUE' as const, match_date: day(7) },
    { team: 'BLUE' as const, result: 'BLUE' as const, match_date: day(8) },
  ];
  assert.deepEqual(recentForm(rows), ['G', 'M', 'G', 'B', 'M']);
  assert.deepEqual(recentForm([]), []);
  assert.deepEqual(recentForm(rows.slice(0, 2)), ['M', 'G']);
});

test('baş harfler ve Türkçe sıralama (puana göre sıralama yok)', () => {
  assert.equal(initials('ismail', 'çelik'), 'İÇ');
  assert.equal(initials(' Ömer ', ' Şahin'), 'ÖŞ');
  const names = ['Zeki', 'Çağlar', 'Cem', 'İlker', 'Işık', 'Şükrü', 'Sinan', 'Ümit', 'Ufuk', 'Öner', 'Ozan'].map((first_name, id) => ({ id, first_name, last_name: 'A' }));
  assert.deepEqual(names.sort(byName).map((n) => n.first_name), ['Cem', 'Çağlar', 'Işık', 'İlker', 'Ozan', 'Öner', 'Sinan', 'Şükrü', 'Ufuk', 'Ümit', 'Zeki']);
});

test('mevki simgeleri: Kaleci 🧤, Defans 🛡️, Orta Saha ⚽, Forvet 🎯, Her Yerde Oynar 🔁', () => {
  assert.deepEqual(POSITION_ICON, { GK: '🧤', DEF: '🛡️', MID: '⚽', FWD: '🎯', ALL: '🔁' });
});

/* ---------- Görünürlük ve güvenlik (kaynak kod) ---------- */

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const ACTIONS = read('app/actions.ts');
const QUERIES = read('lib/queries.ts');
const fn = (src: string, name: string) => {
  const start = src.search(new RegExp(`export (async )?function ${name}\\(`));
  assert.ok(start >= 0, name);
  const end = src.indexOf('\nexport ', start + 1);
  return src.slice(start, end === -1 ? undefined : end);
};

test('kart kaydı: oyuncu kimliği yalnızca oturumdan; formdan id/oyuncu/ortalama okunmaz; hız sınırı; kart yalnızca kendi', () => {
  const body = fn(ACTIONS, 'savePlayerCard');
  assert.match(body, /const \{ playerId \} = await getViewer\(\);\s*if \(!playerId\) return \{ error: 'Bu işlem için oyuncu girişi gerekir\.' \};/);
  assert.match(body, /p_player: playerId,/);
  assert.ok(!/fd\.get\('(id|player|player_id|overall|admin\w*|completed\w*)'\)|id\(fd\)/.test(body), 'istemciden kimlik veya korunan alan okunmaz');
  assert.match(body, /parseCardForm\(\(k\) => fd\.get\(k\)\)/);
  assert.match(body, /await rateLimit\(`card:\$\{playerId\}`, 30, 600\);/);
  assert.ok(body.indexOf('rateLimit(') < body.indexOf("rpc('save_player_card'"));
});

test('kalibrasyon ve bildirim tercihi: yalnızca admin; admin id oturumdan; hız sınırı', () => {
  for (const name of ['calibratePlayer', 'saveNotificationPrefs']) {
    const body = fn(ACTIONS, name);
    assert.match(body, /return admin\(/);
    assert.match(body, /const adminId = await sessionAdmin\(\);/);
    assert.match(body, /await rateLimit\(`(calibrate|prefs):\$\{adminId\}`, 60, 600\);/);
    assert.ok(!/input\.admin|fd\.get\('admin/.test(body));
  }
  assert.match(fn(ACTIONS, 'calibratePlayer'), /p_admin: adminId/);
  // Tercihler: yalnızca bilinen kategoriler, yalnızca boolean; başka sütun (admin_id vb.) istemciden atanamaz.
  const prefs = fn(ACTIONS, 'saveNotificationPrefs');
  assert.match(prefs, /CATEGORIES\.every\(\(c\) => typeof raw\[c\] === 'boolean'\)/);
  assert.match(prefs, /upsert\(\{ admin_id: adminId, \.\.\.prefs,/);
});

test('kalibrasyon bilgisi sızmaz: herkese açık sayfalar yalnızca player_cards_public okur; asıl değer/admin değeri istemciye gitmez', () => {
  for (const name of ['listDirectory', 'getPlayerProfile']) {
    const body = fn(QUERIES, name);
    assert.ok(!/player_skills|self_value|admin_value|admin_by|admin_at/.test(body), name);
    assert.match(body, /player_cards_public/);
  }
  // Oyuncunun kendi düzenleyicisi: yalnızca etkin değer ve kilitli beceri listesi (asıl değer, admin değeri, kim/ne zaman yok).
  const own = fn(QUERIES, 'getOwnCard');
  // Tek RPC (tek anlık görüntü); dönen nesne yalnızca etkin değerler ve kilit listesi (veritabanı testinde doğrulanır).
  assert.match(own, /rpc\('player_card_editor'/);
  assert.ok(!/self_value|admin_value|admin_by|admin_at/.test(own));
  assert.match(own, /return \{\s*nickname[^}]*values: c\?\.values \?\? \{\},\s*locked: c\?\.locked \?\? \[\],\s*\};/);
  // Kalibrasyon verisi yalnızca admin sayfasında okunur.
  const users = readdirSync(new URL('../app', import.meta.url), { recursive: true })
    .map(String)
    .filter((f) => f.endsWith('.tsx') && read(`app/${f}`).includes('getCalibration'));
  assert.deepEqual(users, ['admin/oyuncular/[id]/page.tsx']);
  assert.match(read('app/admin/oyuncular/[id]/page.tsx'), /if \(!\(await getViewer\(\)\)\.admin\) redirect\('\/admin'\);\s*const c = await getCalibration/);
  assert.match(read('app/admin/oyuncular/page.tsx'), /if \(!\(await getViewer\(\)\)\.admin\) redirect\('\/admin'\);/);
  // Herkese açık kart bileşenleri ve kart sayfası kalibrasyon alanlarını hiç bilmez.
  for (const f of ['components/cards.tsx', 'app/oyuncular/[id]/page.tsx', 'app/oyuncular/page.tsx', 'app/hesap/page.tsx']) {
    const code = read(f).replace(/\/\*[\s\S]*?\*\/|\/\/.*$|\{\/\*[\s\S]*?\*\/\}/gm, ''); // yorumlar hariç
    assert.ok(!/self_value|admin_value|admin_by|admin_at|kalibr/i.test(code), f);
  }
  // Oyuncunun düzenleyicisinde kilitli beceri için açıklama yok (nötr, salt okunur görünüm).
  const editor = read('components/card-editor.tsx');
  const own2 = editor.slice(editor.indexOf('function CardFields'), editor.indexOf('/** Büyük dokunma'));
  assert.ok(!/kalibr|admin|kilit/i.test(own2.replace(/locked/g, '')), 'oyuncu ekranında açıklama yok');
});

test('telefon numarası kart, rehber ve bildirimlerde hiç seçilmez', () => {
  for (const src of [QUERIES, read('lib/push.ts'), read('components/cards.tsx'), read('app/oyuncular/page.tsx'), read('app/oyuncular/[id]/page.tsx')]) {
    assert.ok(!/\bphone\b/.test(src.replace(/\/\/.*$/gm, '')), 'phone');
  }
});

test('tüm sayfalar oturum ister (mevcut erişim modeli): rehber ve kart sayfası requireViewer kullanır', () => {
  assert.match(read('app/oyuncular/page.tsx'), /await requireViewer\(\);/);
  assert.match(read('app/oyuncular/[id]/page.tsx'), /await requireViewer\(\);/);
});

test('kart tasarımı: puana göre seviye/renk/etiket yok; ağır grafik kütüphanesi yok; lakap düz metin (dangerouslySetInnerHTML yok)', () => {
  const src = read('components/cards.tsx') + read('components/card-editor.tsx');
  assert.ok(!/diamond|gold|silver|bronze|elmas|altın|gümüş|bronz|rarity|nadir/i.test(src));
  assert.ok(!/overall\s*[<>]=?\s*\d|value\s*[<>]=?\s*\d+\s*\?/.test(src), 'puana göre stil yok');
  assert.ok(!/dangerouslySetInnerHTML/.test(src));
  const pkg = JSON.parse(read('package.json'));
  assert.ok(!Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).some((d) => /chart|d3|recharts/i.test(d)));
});

test('navigasyon: Oyuncular menüde, mobilde 5 sütun (yan menü yok)', () => {
  const client = read('components/client.tsx');
  assert.match(client, /\{ href: '\/oyuncular', label: 'Oyuncular', Icon: UsersIcon \}/);
  assert.match(client, /className="grid grid-cols-5/);
});
