// Yetkisiz admin işlemi regresyon testi.
// Server action'lar Next.js çalışma ortamı dışında yüklenemediği için kaynak kod üzerinden doğrulanır:
// herkese açık giriş/çıkış dışındaki her action, gövdesinin başında admin() kapısından geçmelidir.
// admin() kapısının kendisi oturum belirtecini rolüyle doğrular (bkz. utils.test.ts: oyuncu belirteci admin sayılmaz).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const SOURCE = readFileSync(new URL('../app/actions.ts', import.meta.url), 'utf8');
// setAttendance oyuncu işlemidir: kendi oturumundaki oyuncu için çalışır (aşağıdaki ayrı test).
const PUBLIC = ['playerLogin', 'adminLogin', 'logout', 'setAttendance'];

test('oyuncu admin işlemi yapamaz: tüm admin action\'ları sunucuda admin() kontrolünden geçer', () => {
  const actions = [...SOURCE.matchAll(/export async function (\w+)\(/g)].map((m) => m[1]);
  const adminActions = actions.filter((a) => !PUBLIC.includes(a));
  assert.deepEqual(adminActions.sort(), ['createMatch', 'saveRoster', 'setMatchStatus', 'setResult', 'togglePlayer', 'updateMatchDate']);
  for (const name of adminActions) {
    const start = SOURCE.indexOf(`export async function ${name}(`);
    const end = SOURCE.indexOf('\nexport ', start + 1);
    const body = SOURCE.slice(start, end === -1 ? undefined : end);
    const firstStatements = body.slice(body.indexOf('{') + 1, body.indexOf('return admin(') + 1);
    assert.ok(body.includes('return admin('), `${name} admin() kullanmıyor`);
    // admin() çağrısından önce veritabanına dokunulmamalı.
    assert.ok(!/db\(\)/.test(firstStatements), `${name} admin() kontrolünden önce veritabanına erişiyor`);
  }
  // admin() kapısı oturumdaki admin rolünü kontrol eder ve yetkisizse hiçbir işlem yapmadan döner.
  assert.match(SOURCE, /if \(!\(await getViewer\(\)\)\.admin\) return \{ error: 'Bu işlem için admin girişi gerekir\.' \};\s*try \{\s*const extra = await fn\(\);\s*return \{ ok, ...extra \};/);
});

test('service role anahtarı istemciye açılmaz', () => {
  const files = ['lib/db.ts', '.env.example', 'components/client.tsx', 'app/layout.tsx'].map((f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
  for (const src of files) assert.ok(!/NEXT_PUBLIC_\w*(SUPABASE|SERVICE|SECRET|KEY)/.test(src.replace(/#.*$/gm, '')));
  // İstemci bileşenleri veritabanı veya oturum modüllerini içe aktarmaz.
  assert.ok(!/@\/lib\/(db|session|crypto)/.test(files[2]));
});

test('admin girişi ve yetkisi yalnızca admins tablosundan doğrulanır (ortam değişkeni yedeği yok)', () => {
  const session = readFileSync(new URL('../lib/session.ts', import.meta.url), 'utf8');
  for (const src of [SOURCE, session]) assert.ok(!/ADMIN_(USERNAME|PASSWORD)/.test(src), 'eski ortam değişkeni girişi kaldırılmalı');
  // Giriş: admins tablosu + checkAdminLogin (aktiflik ve şifre) + oturuma admin id'si ve hash parmak izi.
  assert.match(SOURCE, /from\('admins'\)/);
  assert.match(SOURCE, /if \(!checkAdminLogin\(row, str\(fd, 'password'\)\)\) return/);
  assert.match(SOURCE, /setSession\('admin', row\.id, row\.password_hash\)/);
  // getViewer().admin her istekte adminSessionValid ile veritabanından doğrulanır.
  assert.match(session, /admin: await adminValid\(/);
  assert.match(session, /from\('admins'\)[\s\S]*eq\('id', p\.id\)[\s\S]*return adminSessionValid\(p, row, secret\(\)\);/);
  // Hız sınırı korunur.
  assert.match(SOURCE, /rateLimit\(await clientKey\('admin'\), 5, 900\);\s*await rateLimit\('admin:all', 50, 3600\);/);
});

test('katılım bildirimi yalnızca oturumdaki oyuncu için yapılır; istemciden oyuncu id\'si alınmaz', () => {
  const start = SOURCE.indexOf('export async function setAttendance(');
  const end = SOURCE.indexOf('\nexport ', start + 1);
  const body = SOURCE.slice(start, end === -1 ? undefined : end);
  assert.ok(start > 0);
  // Oturum kontrolü, veritabanına dokunmadan önce yapılır.
  assert.match(body, /const \{ playerId \} = await getViewer\(\);\s*if \(!playerId\) return \{ error: 'Bu işlem için oyuncu girişi gerekir\.' \};/);
  assert.ok(body.indexOf('if (!playerId)') < body.indexOf('db()'));
  assert.match(body, /const matchId = id\(fd\);/);
  assert.match(body, /rpc\('set_attendance', \{ p_match: matchId, p_player: playerId, p_available: available \}\)/);
  // Formdan yalnızca maç id'si ve yön okunur.
  assert.deepEqual([...body.matchAll(/fd(?:, |\.get\()'(\w+)'/g)].map((m) => m[1]), ['available']);
  // Önceki liste de yalnızca oturumdaki oyuncu için okunur (paylaşımda tekrar bildirimi ayırt etmek için).
  const rest = body.replace(/p_player: playerId/, '').replace(".eq('player_id', playerId)", '');
  assert.ok(!/player_id|playerId'|'player'/.test(rest));
});

test('kadro kaydı ve kopyalamalı maç oluşturma sürüm bilgisiyle yapılır', () => {
  assert.match(SOURCE, /p_version: int\(fd, 'version'\)/);
  assert.match(SOURCE, /p_copy_from: copy \? int\(fd, 'source'\) : null/);
  assert.match(SOURCE, /p_source_version: copy \? int\(fd, 'source_version'\) : null/);
});

test('sürüm, id, katılım yönü ve oyuncu listesi katı doğrulanır (eksik değer 0/false olmaz)', () => {
  const body = (name: string) => {
    const start = SOURCE.indexOf(`function ${name}(`);
    return SOURCE.slice(start, SOURCE.indexOf('\n}', start));
  };
  assert.match(body('int'), /parseNonNegInt\(fd\.get\(key\)\);\s*if \(n === null\) throw/);
  assert.match(SOURCE, /const id = \(fd: FormData\) => \{\s*const n = parseNonNegInt\(fd\.get\('id'\)\);\s*if \(!n\) throw/);
  assert.match(body('sourcePlayers'), /parseIdList\(fd\.get\('source_players'\)\);\s*if \(!ids\) throw/);
  const attendance = body('setAttendance');
  assert.match(attendance, /const available = parseFlag\(fd\.get\('available'\)\);\s*if \(available === null\) return \{ error:/);
  assert.ok(attendance.indexOf('available === null') < attendance.indexOf("rpc('set_attendance'"));
  // Eski gevşek dönüşümler kalmadı.
  assert.ok(!/Number\(fd\.get\(/.test(SOURCE));
  assert.ok(!/str\(fd, 'available'\)/.test(SOURCE));
});

test('WhatsApp paylaşımı: mesaj yalnızca başarılı işlemden sonra, kayıtlı veriden ve doğru yetkiyle üretilir', () => {
  const body = (name: string) => {
    const start = SOURCE.indexOf(`export async function ${name}(`);
    const end = SOURCE.indexOf('\nexport ', start + 1);
    return SOURCE.slice(start, end === -1 ? undefined : end);
  };
  // Admin paylaşımları admin() içinde, veritabanı işlemi başarıyla döndükten sonra güncel kayıttan üretilir.
  for (const [name, rpc, build] of [['saveRoster', 'save_roster', 'rosterShare'], ['setResult', 'set_result', 'resultShare']]) {
    const b = body(name);
    assert.ok(b.includes('return admin('));
    assert.ok(b.indexOf(`must(await db().rpc('${rpc}'`) < b.indexOf(`withShare(await getMatch(id(fd)), ${build})`), name);
  }
  // Oyuncu paylaşımı: yalnızca "gelemeyeceğim" yönünde, gerçek değişiklikte ve kendi kaydı için.
  const att = body('setAttendance');
  const share = att.indexOf('attendanceShare(');
  assert.ok(att.indexOf("rpc('set_attendance'") < share);
  assert.ok(att.indexOf('if (!available) {') < share && share < att.indexOf("return { ok: team === 'SUBSTITUTE'"), 'tekrar katılımda paylaşım yok');
  assert.match(att, /if \(!before \|\| before\.team === 'UNAVAILABLE'\) return \{ ok \};/);
  assert.match(att, /attendanceShare\(m, playerId, before\.team\)/);
  // Paylaşım başka hiçbir action'da üretilmez; hata yanıtında share yok.
  assert.equal([...SOURCE.matchAll(/withShare\(/g)].length, 3);
  assert.match(SOURCE, /catch \(e\) \{\s*return \{ error: errorMessage\(e\) \};/);
});

test('WhatsApp paylaşımı: canlı alan adı sabit, otomatik açma yok, kopyalama hatası ele alınır, gizli bilgi yok', () => {
  const share = readFileSync(new URL('../lib/share.ts', import.meta.url), 'utf8');
  const client = readFileSync(new URL('../components/client.tsx', import.meta.url), 'utf8');
  assert.ok(!/process\.env/.test(share), 'paylaşım bağlantısı ortam değişkenine bağlı değil');
  assert.match(share, /export const SITE_URL = 'https:\/\/sehri-naz-halisaha\.vercel\.app';/);
  assert.match(share, /`https:\/\/wa\.me\/\?text=\$\{encodeURIComponent\(text\)\}`/);
  assert.equal([...share.matchAll(/encodeURIComponent/g)].length, 1, 'tek kodlama noktası');
  assert.ok(!/phone|password|hash|token|secret/i.test(share.replace(/\/\/.*$|\/\*[\s\S]*?\*\/|^\s*\*.*$/gm, '')));
  // WhatsApp yalnızca kullanıcının tıkladığı bağlantıyla açılır.
  assert.ok(!/window\.open|location\.(href|assign|replace)|\.click\(\)/.test(client));
  assert.match(client, /href=\{whatsappUrl\(text\)\}\s*target="_blank"\s*rel="noopener noreferrer"/);
  assert.match(client, /await navigator\.clipboard\.writeText\(text\);[\s\S]*?catch \{\s*setCopied\(false\);/);
  assert.match(client, /WhatsApp açıldığında halısaha grubunu seçerek mesajı gönderebilirsin\./);
  // Admin kadro paylaşımı kaydedilmemiş değişiklikte, iptal/başlamış/tamamlanmış maçta gösterilmez.
  assert.match(client, /shareKey=\{dirty \|\| completed \|\| cancelled \|\| started \? undefined : String\(version\)\}/);
  assert.match(client, /canShare\(state\.share, shareKey\)/);
});
