// PR #10: gol/asist istatistikleri — saf fonksiyonlar (doğrulama, sıralama, biçim) ve kaynak kod güvenlik kontrolleri.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { locativeSuffix, outcomeText, parseOverride, parseStat, perMatch, rankBy, STAT_ERROR, STAT_MAX, type GoalRow } from '../lib/stats.ts';

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const ACTIONS = read('app/actions.ts');
const fn = (src: string, name: string) => {
  const start = src.indexOf(`export async function ${name}(`);
  const end = src.indexOf('\nexport ', start + 1);
  return src.slice(start, end === -1 ? undefined : end);
};

test('gol/asist doğrulama: 0..30 tam sayı; negatif, ondalık, metin, NaN, boş ve sınır dışı reddedilir', () => {
  assert.equal(STAT_MAX, 30);
  for (const [v, want] of [
    ['0', 0], ['3', 3], ['30', 30], ['07', 7], [0, 0], [30, 30],
  ] as const) assert.equal(parseStat(v), want, String(v));
  for (const v of ['31', '-1', '1.5', '2,0', '1e1', ' 3', '+3', 'abc', '', 'NaN', '100', null, undefined, NaN, -1, 1.5, 31, Infinity, {}]) {
    assert.equal(parseStat(v), null, String(v));
  }
  assert.equal(STAT_ERROR, 'Gol ve asist 0 ile 30 arasında tam sayı olmalıdır.');
  // Admin düzeltmesi: boş = düzeltme yok, sayı = düzeltme, geçersiz = hata.
  assert.equal(parseOverride(''), null);
  assert.equal(parseOverride(null), null);
  assert.equal(parseOverride('0'), 0);
  assert.equal(parseOverride('12'), 12);
  for (const v of ['-1', '31', '2.5', 'x']) assert.equal(parseOverride(v), 'invalid', v);
});

test('ortalama: Türkçe iki ondalık, sıfıra bölme yok', () => {
  assert.equal(perMatch(18, 8), '2,25');
  assert.equal(perMatch(16, 9), '1,78');
  assert.equal(perMatch(14, 7), '2,00');
  assert.equal(perMatch(12, 8), '1,50');
  assert.equal(perMatch(0, 0), '0,00');
  assert.equal(perMatch(3, 0), '0,00');
  assert.equal(perMatch(1, 3), '0,33');
});

const row = (id: number, first: string, goals: number, assists = 0, played = 5): GoalRow => ({ id, first_name: first, last_name: 'Test', played, goals, assists, submitted: 3 });

test('krallık sıralaması: toplama göre azalan, yarışma sıralaması (1, 2, 2, 4), sıfır toplamlı oyuncu yok, eşitlerde Türkçe alfabetik', () => {
  const rows = [row(1, 'Zeki', 5), row(2, 'Çağrı', 7), row(3, 'Cem', 7), row(4, 'Ömer', 9), row(5, 'Ali', 0), row(6, 'İsmail', 3), row(7, 'Işık', 3)];
  const g = rankBy(rows, 'goals');
  assert.deepEqual(g.map((r) => [r.first_name, r.rank]), [
    ['Ömer', 1], ['Cem', 2], ['Çağrı', 2], ['Zeki', 4], ['Işık', 5], ['İsmail', 5],
  ]);
  assert.ok(!g.some((r) => r.goals === 0), 'golü olmayan listelenmez');
  // Asist: aynı kurallar, ayrı alan.
  const a = rankBy([row(1, 'A', 0, 2), row(2, 'B', 9, 0), row(3, 'C', 0, 2), row(4, 'D', 0, 1), row(5, 'E', 0, 4)], 'assists');
  assert.deepEqual(a.map((r) => [r.first_name, r.rank, r.assists]), [['E', 1, 4], ['A', 2, 2], ['C', 2, 2], ['D', 4, 1]]);
  // Herkes eşit: hepsi 1. sıra. Boş liste.
  assert.deepEqual(rankBy([row(1, 'B', 2), row(2, 'A', 2), row(3, 'C', 2)], 'goals').map((r) => r.rank), [1, 1, 1]);
  assert.deepEqual(rankBy([row(1, 'A', 0)], 'goals'), []);
  // Girdi değişmez (sıralama kopyada).
  assert.deepEqual(rows.map((r) => r.id), [1, 2, 3, 4, 5, 6, 7]);
});

test('Türkçe ekler ve sonuç metni', () => {
  assert.equal(`8 maçın 6${locativeSuffix(6)}`, "8 maçın 6'sında");
  const want: Record<number, string> = { 0: "'ında", 1: "'inde", 2: "'sinde", 3: "'ünde", 4: "'ünde", 5: "'inde", 7: "'sinde", 8: "'inde", 9: "'unda", 10: "'unda", 11: "'inde", 20: "'sinde", 30: "'unda", 40: "'ında", 50: "'sinde", 60: "'ında", 70: "'inde", 80: "'inde", 90: "'ında", 100: "'ünde", 106: "'sında" };
  for (const [n, s] of Object.entries(want)) assert.equal(locativeSuffix(Number(n)), s, n);
  assert.equal(outcomeText('BLUE', 'BLUE'), 'Galibiyet');
  assert.equal(outcomeText('BLUE', 'ORANGE'), 'Mağlubiyet');
  assert.equal(outcomeText('ORANGE', 'DRAW'), 'Beraberlik');
});

test('oyuncu istatistiği: kimlik YALNIZCA oturumdan; formdan oyuncu id okunmaz; doğrulama sunucuda; bildirim yok', () => {
  const body = fn(ACTIONS, 'saveMatchStats');
  assert.match(body, /const \{ playerId \} = await getViewer\(\);\s*if \(!playerId\) return \{ error: 'Bu işlem için oyuncu girişi gerekir\.' \};/);
  assert.ok(!/fd\.get\('(player|id|player_id)'\)/.test(body), 'istemciden oyuncu id alınmaz');
  // Yalnızca bilinen alanlar okunur (toplu atama yok): maç, sürüm, gol, asist.
  assert.deepEqual([...body.matchAll(/fd\.get\('(\w+)'\)/g)].map((m) => m[1]).sort(), ['assists', 'goals', 'match', 'version']);
  assert.match(body, /parseStat\(fd\.get\('goals'\)\)/);
  assert.match(body, /rateLimit\(`stats:\$\{playerId\}`, 60, 600\)/);
  assert.match(body, /rpc\('save_match_stats', \{ p_match: matchId, p_player: playerId, p_goals: goals, p_assists: assists, p_version: version \}\)/);
  assert.match(body, /revalidatePath\('\/', 'layout'\)/);
  // İstatistik girişi ve düzeltmeleri admin bildirimi üretmez.
  assert.ok(!/notifyAdmins/.test(body));
  assert.ok(!/notifyAdmins/.test(fn(ACTIONS, 'correctMatchStats')));
});

test('admin düzeltmesi: admin() kapısı, admin kimliği oturumdan, hız sınırı, onaylı sıfırlama', () => {
  const body = fn(ACTIONS, 'correctMatchStats');
  assert.match(body, /return admin\(/);
  assert.match(body, /const adminId = await sessionAdmin\(\);/);
  assert.ok(!/fd\.get\('admin/.test(body), 'admin kimliği formdan alınmaz');
  assert.match(body, /rateLimit\(`stats-admin:\$\{adminId\}`, 120, 600\)/);
  assert.match(body, /p_admin: adminId/);
  const ui = read('components/match-stats.tsx');
  assert.match(ui, /confirm=\{`\$\{name\} adlı oyuncunun bu maçtaki gol ve asist kaydı sıfırlanacak \(girilmedi görünecek\)\./);
});

test('görünürlük: herkese açık sayfalar yalnızca etkin değerleri okur; düzeltme bilgisi yalnızca admin sayfasında', () => {
  const q = read('lib/queries.ts');
  const body = (name: string) => q.slice(q.indexOf(`export async function ${name}`), q.indexOf('\n}\n', q.indexOf(`export async function ${name}`)));
  assert.match(body('getMatchStats'), /from\('match_stats_public'\)/);
  assert.match(body('listGoalStats'), /from\('player_goal_stats'\)/);
  assert.match(body('getPlayerProfile'), /from\('player_goal_stats'\)/);
  // Ham tablo uygulamada doğrudan okunmaz; düzenleme ekranları tek RPC (tek anlık görüntü).
  assert.ok(!/from\('player_match_stats'\)/.test(q));
  for (const [name, rpc] of [['getOwnMatchStats', 'player_match_stats_editor'], ['getMatchStatsAdmin', 'match_stats_admin']]) {
    const b = body(name);
    assert.equal([...b.matchAll(/db\(\)/g)].length, 1, name);
    assert.match(b, new RegExp(`rpc\\('${rpc}'`));
  }
  // match_stats_admin yalnızca admin sayfasında (admin oturumu doğrulandıktan sonra).
  const admin = read('app/admin/page.tsx');
  assert.match(admin, /if \(!viewer\.admin \|\| !viewer\.adminId\) return <AdminLogin \/>;/);
  assert.ok(admin.indexOf('getMatchStatsAdmin(') > admin.indexOf('return <AdminLogin />'));
  for (const f of ['app/mac/[id]/page.tsx', 'app/hesap/page.tsx', 'app/liderlik/page.tsx', 'app/oyuncular/[id]/page.tsx', 'components/ui.tsx', 'components/stats.tsx']) {
    const code = read(f);
    assert.ok(!/getMatchStatsAdmin|player_goals|admin_goals|admin_by|admin_at/.test(code), f);
  }
  // Oyuncu ekranı: kilitli alan salt okunur, açıklamasız.
  const entry = read('components/stats.tsx');
  assert.ok(!/düzelt|admin|kilit/i.test(entry.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), 'oyuncu bileşeninde düzeltme açıklaması yok');
});

test('maç sayfası: istatistik yalnızca tamamlanmış maçta; giriş yalnızca Mavi/Turuncu oynayan oyuncuya', () => {
  const page = read('app/mac/[id]/page.tsx');
  assert.match(page, /const completed = match\.status === 'COMPLETED' && match\.result !== null;/);
  assert.match(page, /playerId && \(mine === 'BLUE' \|\| mine === 'ORANGE'\) \? getOwnMatchStats\(playerId, match\.id\)/);
  assert.match(page, /stats=\{stats\}/);
  // Yedek ve gelemeyecek listelerinde istatistik gösterilmez.
  assert.ok(!/title="Yedekler"[^>]*stats=/.test(page));
});

test('beceri puanları ve genel ortalama gol/asistten bağımsız; sınır SQL ile aynı', () => {
  for (const f of ['lib/cards.ts', 'components/cards.tsx', 'components/card-editor.tsx']) assert.ok(!/goal|assist|gol|asist/i.test(read(f)), f);
  const sql = read('supabase/migrations/0008_player_match_stats.sql');
  assert.match(sql, /create or replace function stats_max\(\) returns int language sql immutable as \$\$ select 30 \$\$;/);
  for (const c of ['player_goals', 'player_assists', 'admin_goals', 'admin_assists']) assert.match(sql, new RegExp(`${c} smallint check \\(${c} between 0 and 30\\)`));
  // Kadro kopyalama istatistik kopyalamaz: create_match / create_match_change bu tabloya hiç dokunmaz.
  for (const f of ['0004_match_attendance.sql', '0005_push_notifications.sql', '0007_notification_events.sql']) assert.ok(!/player_match_stats/.test(read(`supabase/migrations/${f}`)));
});
