// Yetkisiz admin işlemi regresyon testi.
// Server action'lar Next.js çalışma ortamı dışında yüklenemediği için kaynak kod üzerinden doğrulanır:
// herkese açık giriş/çıkış dışındaki her action, gövdesinin başında admin() kapısından geçmelidir.
// admin() kapısının kendisi oturum belirtecini rolüyle doğrular (bkz. utils.test.ts: oyuncu belirteci admin sayılmaz).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const SOURCE = readFileSync(new URL('../app/actions.ts', import.meta.url), 'utf8');
// setAttendance oyuncu işlemidir: kendi oturumundaki oyuncu için çalışır (aşağıdaki ayrı test).
// retryPushCleanup: yalnızca bu cihazın imzalı bekleyen temizlik çerezindeki kayıtları siler (çıkıştan sonra oturum yoktur).
// savePlayerCard oyuncu işlemidir: yalnızca oturumdaki oyuncunun kendi kartı (tests/cards.test.ts).
// saveMatchStats oyuncu işlemidir: yalnızca oturumdaki oyuncunun kendi istatistiği (tests/stats.test.ts).
const PUBLIC = ['playerLogin', 'adminLogin', 'logout', 'setAttendance', 'retryPushCleanup', 'savePlayerCard', 'saveMatchStats'];

test('oyuncu admin işlemi yapamaz: tüm admin action\'ları sunucuda admin() kontrolünden geçer', () => {
  const actions = [...SOURCE.matchAll(/export async function (\w+)\(/g)].map((m) => m[1]);
  const adminActions = actions.filter((a) => !PUBLIC.includes(a));
  assert.deepEqual(adminActions.sort(), [
    'calibratePlayer', 'correctMatchStats', 'createMatch', 'pushStatus', 'removePushSubscription', 'saveNotificationPrefs', 'savePushSubscription', 'saveRoster', 'sendTestPush',
    'setMatchStatus', 'setResult', 'shareRoster', 'togglePlayer', 'updateMatchDate',
  ]);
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
  // Tek istisna: VAPID AÇIK anahtarı (tarayıcının push aboneliği için gerekir, gizli değildir).
  for (const src of files) assert.ok(!/NEXT_PUBLIC_\w*(SUPABASE|SERVICE|SECRET|KEY)/.test(src.replace(/#.*$/gm, '').replaceAll('NEXT_PUBLIC_VAPID_PUBLIC_KEY', '')));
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
  assert.match(session, /const adminId = await adminValid\(c\.get\(COOKIE\.admin\)\?\.value\);\s*return \{ playerId: player\?\.id \?\? null, admin: adminId !== null, adminId \};/);
  assert.match(session, /from\('admins'\)[\s\S]*eq\('id', p\.id\)[\s\S]*return adminSessionValid\(p, row, secret\(\)\) \? p\.id : null;/);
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
  assert.match(body, /rpc\('set_attendance_change', \{ p_match: matchId, p_player: playerId, p_available: available \}\)/);
  // Formdan yalnızca maç id'si ve yön okunur.
  assert.deepEqual([...body.matchAll(/fd(?:, |\.get\()'(\w+)'/g)].map((m) => m[1]), ['available']);
  // Önceki liste aynı veritabanı işleminde, yalnızca oturumdaki oyuncu için okunur (set_attendance_change).
  const rest = body.replace(/p_player: playerId/, '');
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
  assert.ok(attendance.indexOf('available === null') < attendance.indexOf("rpc('set_attendance_change'"));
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
  const result = body('setResult');
  assert.ok(result.indexOf("await db().rpc('set_result_change'") < result.indexOf('withShare(await getMatch(matchId), resultShare)'));
  // Kadro paylaşımı: yalnızca admin; tıklama anında en son kayıtlı kadrodan, salt okunur (yazma yok).
  const roster = body('shareRoster');
  assert.match(roster, /^export async function shareRoster\(matchId: number\) \{\s*return admin\(/);
  assert.match(roster, /const m = await getMatch\(matchId\);[\s\S]*const share = rosterShare\(m\);[\s\S]*return \{ share \};/);
  assert.ok(!/\.rpc\(|\.update\(|\.insert\(|\.delete\(|\.upsert\(/.test(roster), 'paylaşım veri değiştirmez');
  assert.ok(!/share/i.test(body('saveRoster')), 'kadro kaydı paylaşım üretmez (mesaj tıklama anında üretilir)');
  // Oyuncu paylaşımı: yalnızca "gelemeyeceğim" yönünde, gerçek değişiklikte ve kendi kaydı için.
  const att = body('setAttendance');
  const share = att.indexOf('attendanceShare(');
  assert.ok(att.indexOf("rpc('set_attendance_change'") < share);
  assert.ok(att.indexOf('if (!available) {') < share && share < att.indexOf("return { ok: team === 'SUBSTITUTE'"), 'tekrar katılımda paylaşım yok');
  assert.match(att, /if \(!from \|\| from === 'UNAVAILABLE'\) return \{ ok \};/);
  assert.match(att, /attendanceShare\(m, playerId, from\)/);
  // Paylaşım başka hiçbir action'da üretilmez; hata yanıtında share yok.
  assert.equal([...SOURCE.matchAll(/withShare\(/g)].length, 2);
  assert.match(SOURCE, /catch \(e\) \{\s*return \{ error: errorMessage\(e\) \};/);
});

test('WhatsApp paylaşımı: canlı alan adı sabit, otomatik açma yok, kopyalama hatası ele alınır, gizli bilgi yok', () => {
  const share = readFileSync(new URL('../lib/share.ts', import.meta.url), 'utf8');
  const client = readFileSync(new URL('../components/client.tsx', import.meta.url), 'utf8');
  assert.ok(!/process\.env/.test(share), 'paylaşım bağlantısı ortam değişkenine bağlı değil');
  assert.match(share, /export const SITE_URL = 'https:\/\/sehri-naz-halisaha\.vercel\.app';/);
  assert.match(share, /const encodeText = \(text: string\) => encodeURIComponent\(text\);/);
  assert.match(share, /export const whatsappUrl = \(text: string\) => `https:\/\/wa\.me\/\?text=\$\{encodeText\(text\)\}`;/);
  assert.match(share, /export const whatsappAppUrl = \(text: string\) => `whatsapp:\/\/send\?text=\$\{encodeText\(text\)\}`;/, 'mobil: alıcı/telefon yok');
  assert.equal([...share.matchAll(/encodeURIComponent/g)].length, 1, 'tek kodlama noktası');
  // "iPhone" cihaz tespiti içindir (telefon numarası değil).
  assert.ok(!/phone|password|hash|token|secret/i.test(share.replace(/\/\/.*$|\/\*[\s\S]*?\*\/|^\s*\*.*$/gm, '').replaceAll('iPhone', '')));
  // WhatsApp yalnızca kullanıcının tıklamasıyla açılır: bağlantı veya tıklama işleyicisinde açılan sekme (tek yer).
  assert.equal([...client.matchAll(/window\.open\(/g)].length, 1);
  assert.match(client, /const shareDesktop = \(\) => \{\s*const tab = window\.open\('', '_blank'\);\s*if \(tab\) tab\.opener = null;/, 'masaüstü kadro: sekme tıklamada');
  // PR #7 mobil: whatsapp:// yalnızca kullanıcının dokunduğu düz bağlantıda (yeni sekme yok); sunucu yanıtından sonra
  // uygulama açılmaz (2 adım). Paylaşım menüsü tıklama içinde senkron; zaman aşımıyla yönlendirme yok.
  assert.equal([...client.matchAll(/whatsappAppUrl\(/g)].length, 1);
  assert.match(client, /<a\s+href=\{whatsappAppUrl\(msg\)\}\s+aria-disabled=\{busy\}\s+className=/);
  const prepareFn = client.slice(client.indexOf('const prepareMobile = ('), client.indexOf('\n  };', client.indexOf('const prepareMobile = (')));
  assert.ok(prepareFn && !/window\.open|whatsapp|location/.test(prepareFn), 'mobil hazırlık: sekme/uygulama açmaz');
  assert.match(client, /onClick=\{mobile \? prepareMobile : shareDesktop\}/);
  assert.match(client, /else if \(mobile && ready\) primary = appLink\(ready, 'WhatsApp Uygulamasında Aç'\);/);
  assert.match(client, /const shareOther = \(msg: string\) => \{\s*const result = shareNatively\(msg\);/, 'paylaşım menüsü ilk ifade (senkron)');
  assert.match(client, /\{mobile && native && ready && \(/, 'paylaşım menüsü yalnızca mobilde, destek varsa ve hazır mesajla');
  assert.ok(!/navigator\.share|setInterval/.test(client), 'paylaşım lib/clipboard.ts üzerinden');
  // Kadro mesajı süresi (60 sn / arka plandan dönüş): tek etki, tek zamanlayıcı; yalnızca mesajı bırakır, hiçbir şey açmaz.
  assert.equal([...client.matchAll(/useEffect\(/g)].length, 1);
  assert.equal([...client.matchAll(/setTimeout\(/g)].length, 1);
  const effect = client.slice(client.indexOf('useEffect(() => {'), client.indexOf('}, [ts, busy]);'));
  assert.ok(effect.length > 0 && !/window\.open|whatsapp|location\.|\.click\(|share|copy|load\(/i.test(effect), 'etki yalnızca mesajı geçersiz kılar');
  assert.match(effect, /if \(ts === undefined\) return;/, 'hazır katılım/sonuç mesajları süresiz');
  assert.match(effect, /const timer = busy \? undefined : setTimeout\(expire,/, 'süren işlem bölünmez');
  assert.match(effect, /addEventListener\('visibilitychange', onShow\)/);
  // Dokunma anında da kontrol: süresi dolmuş kadro mesajıyla uygulama/menü/kopyalama yapılmaz.
  assert.match(client, /onClick=\{\(e\) => \{\s*if \(expiredNow\(\)\) \{\s*e\.preventDefault\(\);\s*expire\(\);/);
  assert.match(client, /onClick=\{\(\) => \(expiredNow\(\) \? expire\(\) : shareOther\(ready\)\)\}/);
  assert.match(client, /onClick=\{\(\) => \(expiredNow\(\) \? expire\(\) : copy\(prepared\.text, true\)\)\}/);
  assert.match(client, /setPrepared\(\{ \.\.\.share, \.\.\.\(load && \{ at: formatTime\(new Date\(\)\), ts: Date\.now\(\) \}\) \}\)/, 'süre yalnızca sunucudan hazırlanan kadro mesajında');
  const shareOtherFn = client.slice(client.indexOf('const shareOther = ('), client.indexOf('\n  };', client.indexOf('const shareOther = (')));
  assert.ok(!/cancelled/.test(shareOtherFn) && /r === 'failed' \|\| r === 'unsupported'/.test(shareOtherFn), 'iptal hata sayılmaz');
  assert.ok(!/\.click\(\)|window\.location|location\.(assign|replace)/.test(client));
  assert.match(client, /href=\{whatsappUrl\(text!\)\}\s*target="_blank"\s*rel="noopener noreferrer"/);
  // Pano (PR #6): kopyalama tıklama içinde, hiçbir await'ten önce, tek ortak yardımcıyla başlar (Safari/WebKit
  // kullanıcı etkinleştirmesi). İstemci panoya doğrudan yazmaz; başarı yalnızca "copied" sonucunda bildirilir.
  assert.ok(!/navigator\.clipboard|execCommand/.test(client), 'pano yalnızca lib/clipboard.ts üzerinden');
  const copyFn = client.slice(client.indexOf('const copy = ('), client.indexOf('\n  };', client.indexOf('const copy = (')));
  assert.match(copyFn, /^const copy = \([^)]*\) => \{\s*const result = copyMessage\(/, 'copyMessage ilk ifade (senkron)');
  assert.match(client, /onClick=\{\(\) => copy\(load \? source\(\) : text!\)\}/, 'Mesajı Kopyala: sunucu isteği ve pano aynı tıklamada başlar');
  assert.match(client, /onClick=\{\(\) => \(expiredNow\(\) \? expire\(\) : copy\(prepared\.text, true\)\)\}>\s*Hazırlanan Mesajı Kopyala/, 'tekrar dene: hazırlanan metin yeni tıklamada');
  assert.match(copyFn, /r\.status === 'copied'\s*\? \{ tone: 'ok', msg: '✓ Mesaj panoya kopyalandı\.' \}/);
  assert.match(copyFn, /if \(r\.status === 'prepare-failed'\) \{\s*setPrepared\(null\);/, 'sunucu hatası: eski mesaj tutulmaz');
  assert.ok(!/await/.test(copyFn.slice(0, copyFn.indexOf('copyMessage('))));
  // Kadro mesajı kayıt değiştiyse (currentKey) tekrar kullanılmaz.
  assert.match(client, /const stale = !!load && isStaleRoster\(prepared\?\.key, currentKey\);/);
  assert.match(client, /\{prepared && !stale && \(/);
  assert.match(client, /load=\{\(\) => shareRoster\(matchId\)\} currentKey=\{String\(version\)\}/);
  // Ağ hatası tarayıcının İngilizce mesajıyla değil, Türkçe ve pano hatasından ayrı gösterilir.
  assert.match(client, /\(\) => \{\s*throw new Error\('Sunucuya ulaşılamadı\. Bağlantını kontrol edip tekrar dene\.'\);/);
  const clip = readFileSync(new URL('../lib/clipboard.ts', import.meta.url), 'utf8');
  assert.match(clip, /clip\.write\(\[new env\.ClipboardItem\(\{ 'text\/plain': blob \}\)\]\)/);
  assert.match(client, /WhatsApp açıldığında halısaha grubunu seçerek mesajı gönderebilirsin\./);
  // Admin kadro paylaşımı kaydedilmemiş değişiklikte, başarısız kayıttan sonra, iptal/başlamış/tamamlanmış maçta gösterilmez.
  assert.match(client, /\{!dirty && !saveFailed && !completed && !cancelled && !started && \(\s*<ShareBox label="Kadroları WhatsApp'ta Paylaş" load=\{\(\) => shareRoster\(matchId\)\} currentKey=\{String\(version\)\} \/>/);
  assert.match(client, /const r = await saveRoster\(state, fd\);\s*setSaveFailed\(!!r\?\.error\);/);
  assert.match(client, /canShare\(state\.share, shareKey\)/);
});
