'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { checkAdminLogin, type AdminRow } from '@/lib/crypto';
import { db, errorMessage, must, UserError } from '@/lib/db';
import { getPushConfig, notifyAdmins, sendTestTo } from '@/lib/notify';
import { ALL_SKILLS, parseCardForm, parseOverrides, type Position } from '@/lib/cards';
import { parseOverride, parseStat, STAT_ERROR } from '@/lib/stats';
import {
  attendancePush,
  cardCreatedPush,
  CATEGORIES,
  matchCancelledPush,
  matchCreatedPush,
  parseSubscription,
  registrationPush,
  releaseDevice,
  resultPush,
  rosterSavePush,
  testPush,
  validEndpoint,
  type AttendanceChange,
  type DeviceIO,
  type DeviceRef,
  logoutRef,
  type Prefs,
  type RosterSave,
  type Snapshot,
} from '@/lib/push';
import { getMatch } from '@/lib/queries';
import { attendanceShare, resultShare, rosterShare, type Share } from '@/lib/share';
import {
  clearSessions,
  clientKey,
  deviceSubscription,
  forgetDeviceSubscription,
  getViewer,
  pendingCleanup,
  setDeviceSubscription,
  setPendingCleanup,
  setSession,
} from '@/lib/session';
import { fromLocalInput, normalizeName, normalizePhone, parseFlag, parseIdList, parseNonNegInt, type Team } from '@/lib/utils';

/** share: yalnızca başarılı işlemden sonra, işlemden hemen sonra okunan kayıtlı veriden üretilen WhatsApp mesajı (lib/share.ts). */
/** on: bu cihazın bildirim aboneliği oturumdaki admine ait mi (yalnızca bildirim ayarlarında). */
export type State = { error?: string; ok?: string; share?: Share; on?: boolean } | null;

const str = (fd: FormData, key: string) => String(fd.get(key) ?? '');
const id = (fd: FormData) => {
  const n = parseNonNegInt(fd.get('id'));
  if (!n) throw new UserError('Geçersiz kayıt.'); // eksik, boş, 0 veya hatalı
  return n;
};

async function rateLimit(key: string, max: number, windowSeconds: number) {
  const allowed = must(await db().rpc('hit_rate_limit', { p_key: key, p_max: max, p_window_seconds: windowSeconds }));
  if (!allowed) throw new UserError('Çok fazla deneme yapıldı. Lütfen biraz sonra tekrar deneyin.');
}

export async function playerLogin(_: State, fd: FormData): Promise<State> {
  const first = normalizeName(str(fd, 'first_name'));
  const last = normalizeName(str(fd, 'last_name'));
  const phone = normalizePhone(str(fd, 'phone'));
  if (!first || !last) return { error: 'Ad ve soyad yalnızca harflerden oluşmalıdır.' };
  if (!phone) return { error: 'Geçerli bir cep telefonu numarası girin (ör. 0532 123 45 67).' };
  try {
    await rateLimit(await clientKey('player'), 20, 600);
    // register_player: player_login ile aynı işlemde "yeni kayıt mı" bilgisi (mevcut oyuncunun girişi yeni kayıt değildir).
    const reg = must<{ id: number; created: boolean; name: string; total: number }>(
      await db().rpc('register_player', { p_first: first, p_last: last, p_phone: phone }),
    );
    const playerId = reg.id;
    notifyAdmins(registrationPush(reg)); // yalnızca kayıt işlendikten sonra; telefon bildirime girmez
    // Hesap değişimi: bu cihazdaki admin bildirim kaydı, yalnızca aynı cihazda o adminin oturumu hâlâ açıksa korunur.
    await releaseThisDevice((await getViewer()).adminId);
    await setSession('player', playerId);
  } catch (e) {
    return { error: errorMessage(e) };
  }
  redirect('/');
}

export async function adminLogin(_: State, fd: FormData): Promise<State> {
  try {
    await rateLimit(await clientKey('admin'), 5, 900);
    await rateLimit('admin:all', 50, 3600);
    const row = must<AdminRow | null>(
      await db()
        .from('admins')
        .select('id, password_hash, is_active')
        .eq('username', str(fd, 'username').trim())
        .maybeSingle(),
    );
    // Kullanıcı yok, pasif veya şifre yanlış: hepsinde aynı mesaj (hesap varlığı sızmaz).
    if (!checkAdminLogin(row, str(fd, 'password'))) return { error: 'Kullanıcı adı veya şifre hatalı.' };
    // Hesap değişimi: bu cihaz başka bir admine kayıtlıysa kaydı kaldırılır; aynı admin tekrar girdiyse korunur.
    await releaseThisDevice(row.id);
    await setSession('admin', row.id, row.password_hash);
  } catch (e) {
    return { error: errorMessage(e) };
  }
  redirect('/admin');
}

/* ---------- Cihaz bildirim kaydını kaldırma ----------
 * Silinecek kayıt bilgisi hiçbir zaman sessizce kaybolmaz: veritabanına ulaşılamazsa imzalı "bekleyen temizlik"
 * çerezinde kalır ve sonraki sayfa açılışında (uyarı + Tekrar Dene), girişte veya çıkışta yeniden denenir.
 */
const deviceIO: DeviceIO = {
  pending: pendingCleanup,
  savePending: setPendingCleanup,
  async remove(ref: DeviceRef) {
    // keep: o admine ait kayıt korunur (aynı admin tekrar giriş yaptı). Diğer cihazlara dokunulmaz.
    const del = () => {
      const q = db().from('push_subscriptions').delete();
      return ref.keep === null ? q : q.neq('admin_id', ref.keep);
    };
    // id: imzalı cihaz çerezinden (sunucunun verdiği, bu tarayıcıya ait kayıt).
    if (ref.id !== null) must(await del().eq('id', ref.id));
    // endpoint: yalnızca doğrulanmış admin oturumunun KENDİ kaydı (sahiplik kontrolü veritabanı koşulunda).
    if (ref.endpoint !== null && ref.owner !== null) must(await del().eq('endpoint', ref.endpoint).eq('admin_id', ref.owner));
  },
};

/** Girişte: bu cihazın kaydı keep adminine ait değilse kaldırılır; bekleyen temizlikler de denenir. Girişi engellemez. */
async function releaseThisDevice(keep: number | null) {
  const id = await deviceSubscription();
  await releaseDevice(deviceIO, id === null ? null : { id, endpoint: null, owner: null, keep });
  // Koşulsuz kaldırıldıysa cihaz çerezi de bırakılır (silinemediyse id bekleyen temizlik çerezinde).
  if (id !== null && keep === null) await forgetDeviceSubscription();
}

/**
 * Çıkış: önce tarayıcı aboneliği istemcide bırakılır (components/push.tsx LogoutButton), sonra bu cihazın kaydı silinir:
 * imzalı cihaz çerezindeki id ile; tarayıcının bildirdiği endpoint ile yalnızca admin oturumu doğrulanmışsa ve kayıt
 * o admine aitse (logoutRef). Veritabanına ulaşılamasa bile çıkış tamamlanır; yetkisi doğrulanmış kayıt bilgisi
 * imzalı bekleyen temizlik çerezine taşınır ve kullanıcıya uyarı gösterilir (layout).
 * JavaScript yoksa form doğrudan gönderilir (FormData): yalnızca cihaz çerezi kullanılır.
 */
export async function logout(input?: unknown) {
  const sent = input && typeof input === 'object' && !(input instanceof FormData) ? (input as { endpoint?: unknown }).endpoint : null;
  const ref = logoutRef(await deviceSubscription(), sent, (await getViewer()).adminId);
  await releaseDevice(deviceIO, ref);
  await forgetDeviceSubscription(); // bilgi gerekiyorsa bekleyen temizlik çerezinde
  await clearSessions();
  revalidatePath('/', 'layout');
  redirect('/hesap');
}

/** Bekleyen cihaz kaydı temizliğini yeniden dener (uyarıdaki "Tekrar Dene" ve sayfa açılışı). Yalnızca imzalı çerezdeki kayıtlar. */
export async function retryPushCleanup(): Promise<{ ok: boolean }> {
  const ok = await releaseDevice(deviceIO, null);
  if (ok) revalidatePath('/', 'layout');
  return { ok };
}

/** Her admin işlemi sunucu tarafında admin oturumu ile doğrulanır. */
async function admin(ok: string, fn: () => Promise<Omit<NonNullable<State>, 'error'> | void>): Promise<State> {
  if (!(await getViewer()).admin) return { error: 'Bu işlem için admin girişi gerekir.' };
  try {
    const extra = await fn();
    return { ok, ...extra };
  } catch (e) {
    return { error: errorMessage(e) };
  } finally {
    // Başarısız işlemde de sayfa sunucudaki güncel veriyle yeniden çizilir (ör. başka sekmede değişen kadro).
    revalidatePath('/', 'layout');
  }
}

function matchDate(fd: FormData): string {
  const d = fromLocalInput(str(fd, 'match_date'));
  if (!d) throw new UserError('Geçerli bir tarih ve saat girin.');
  return d.toISOString();
}

/** Negatif olmayan tam sayı (kadro sürümü 0 olabilir); eksik, boş veya hatalı değer reddedilir. */
function int(fd: FormData, key: string): number {
  const n = parseNonNegInt(fd.get(key));
  if (n === null) throw new UserError('Geçersiz kayıt. Sayfayı yenileyip tekrar deneyin.');
  return n;
}

export async function createMatch(_: State, fd: FormData) {
  const copy = fd.get('copy') === '1';
  return admin(copy ? 'Maç oluşturuldu, önceki maçın kadrosu kopyalandı.' : 'Maç oluşturuldu.', async () => {
    // create_match ile aynı işlemde yeni maçın kadro durumu döner: "Yeni maç oluşturuldu" ve kopyalanan kadro 7+7 ise
    // "Kadrolar tamamlandı" TEK bildirimde (yeni maç kadrosuz başlar; boş → 7+7 gerçek bir tamamlanmadır).
    const created = must<{ id: number; after: Snapshot | null }>(
      await db().rpc('create_match_change', {
        p_date: matchDate(fd),
        p_copy_from: copy ? int(fd, 'source') : null,
        p_source_version: copy ? int(fd, 'source_version') : null,
        p_source_players: copy ? sourcePlayers(fd) : null,
      }),
    );
    notifyAdmins(matchCreatedPush(created.id, created.after));
  });
}

/** Önizlemede gösterilen, kopyalanacak oyuncuların id listesi; veritabanı aynı listeyi doğrular. */
function sourcePlayers(fd: FormData): number[] {
  const ids = parseIdList(fd.get('source_players'));
  if (!ids) throw new UserError('Geçersiz kayıt. Sayfayı yenileyip tekrar deneyin.');
  return ids;
}

export async function updateMatchDate(_: State, fd: FormData) {
  return admin('Maç tarihi güncellendi.', async () => {
    must(await db().from('matches').update({ match_date: matchDate(fd) }).eq('id', id(fd)));
  });
}

export async function setMatchStatus(_: State, fd: FormData) {
  const cancel = str(fd, 'status') === 'CANCELLED';
  return admin(cancel ? 'Maç iptal edildi.' : 'Maç tekrar planlandı.', async () => {
    const [from, to] = cancel ? ['SCHEDULED', 'CANCELLED'] : ['CANCELLED', 'SCHEDULED'];
    const matchId = id(fd);
    // Yalnızca beklenen durumdan geçiş: ikinci istek hiçbir şeyi değiştirmez (tekrar bildirim de olmaz).
    const r = must<{ changed: boolean; date: string | null }>(await db().rpc('set_match_status_change', { p_match: matchId, p_from: from, p_to: to }));
    if (!r.changed || !r.date) throw new UserError('Maç durumu değiştirilemedi. Sayfayı yenileyip tekrar deneyin.');
    if (cancel) notifyAdmins(matchCancelledPush(matchId, r.date));
  });
}

export async function saveRoster(_: State, fd: FormData) {
  return admin('Kadro kaydedildi.', async () => {
    const teams: Record<Team, number[]> = { BLUE: [], ORANGE: [], SUBSTITUTE: [], UNAVAILABLE: [] };
    for (const [key, value] of fd.entries()) {
      const playerId = Number(key.slice(2));
      if (!key.startsWith('t_') || !Number.isSafeInteger(playerId) || typeof value !== 'string' || !(value in teams)) continue;
      teams[value as Team].push(playerId);
    }
    const matchId = id(fd);
    // save_roster ile aynı işlemde kayıttan önceki/sonraki kadro durumu ve değişen oyuncular döner (lib/push.ts rosterSavePush).
    const change = must<RosterSave>(
      await db().rpc('save_roster_change', {
        p_match: matchId,
        p_blue: teams.BLUE,
        p_orange: teams.ORANGE,
        p_subs: teams.SUBSTITUTE,
        p_unavailable: teams.UNAVAILABLE,
        p_correction: str(fd, 'correction') === '1',
        p_version: int(fd, 'version'),
      }),
    );
    notifyAdmins(rosterSavePush(matchId, change)); // yalnızca kayıt başarılı olduktan sonra; tüm değişiklikler tek bildirimde
  });
}

export async function setResult(_: State, fd: FormData) {
  return admin('Maç sonucu kaydedildi.', async () => {
    const result = str(fd, 'result');
    if (!['BLUE', 'ORANGE', 'DRAW'].includes(result)) throw new UserError('Geçersiz sonuç.');
    const matchId = id(fd);
    const change = must<{ before: 'BLUE' | 'ORANGE' | 'DRAW' | null; after: 'BLUE' | 'ORANGE' | 'DRAW'; date: string }>(
      await db().rpc('set_result_change', { p_match: matchId, p_result: result }),
    );
    notifyAdmins(resultPush(matchId, change)); // aynı sonucun tekrar kaydı bildirim üretmez
    return withShare(await getMatch(matchId), resultShare);
  });
}

export async function togglePlayer(_: State, fd: FormData) {
  return admin('Oyuncu durumu güncellendi.', async () => {
    must(await db().from('players').update({ is_active: str(fd, 'active') === '1' }).eq('id', id(fd)));
  });
}

/**
 * Oyuncu kendi katılım durumunu bildirir. Oyuncu kimliği yalnızca imzalı oturumdan alınır; formdan oyuncu id'si okunmaz.
 * Kurallar (kadroda olma, planlanmış ve başlamamış maç) veritabanında set_attendance ile uygulanır.
 */
export async function setAttendance(_: State, fd: FormData): Promise<State> {
  const { playerId } = await getViewer();
  if (!playerId) return { error: 'Bu işlem için oyuncu girişi gerekir.' };
  const available = parseFlag(fd.get('available'));
  if (available === null) return { error: 'Geçersiz işlem. Sayfayı yenileyip tekrar deneyin.' };
  try {
    const matchId = id(fd);
    // Önceki liste aynı işlemde (set_attendance_change) okunur: paylaşım ve admin bildirimi yalnızca durum gerçekten
    // değiştiyse üretilir (tekrar gönderimde veya eşzamanlı ikinci istekte yeni olay yok).
    const change = must<AttendanceChange>(
      await db().rpc('set_attendance_change', { p_match: matchId, p_player: playerId, p_available: available }),
    );
    const { team, from } = change;
    notifyAdmins(attendancePush(matchId, change)); // kayıt işlendi ve liste gerçekten değiştiyse; gönderim yanıttan sonra
    if (!available) {
      const ok = 'Katılamayacağın bildirildi. Yönetici kadroyu yeniden düzenleyebilir.';
      if (!from || from === 'UNAVAILABLE') return { ok };
      // Mesaj, kaydedilmiş güncel kadrodan üretilir.
      return { ok, ...withShare(await getMatch(matchId), (m) => attendanceShare(m, playerId, from)) };
    }
    return { ok: team === 'SUBSTITUTE' ? 'Katılım durumun güncellendi. Yedek listesine eklendin.' : 'Zaten kadrodasın.' };
  } catch (e) {
    return { error: errorMessage(e) };
  } finally {
    revalidatePath('/', 'layout');
  }
}

/* ---------- Oyuncu kartı ---------- */

/**
 * Oyuncu kendi kartını kaydeder. Oyuncu kimliği yalnızca imzalı oturumdan alınır (formdaki id okunmaz). Yalnızca izin verilen
 * alanlar formdan okunur (lib/cards.ts parseCardForm): ortalama, admin değeri veya başka oyuncu atanamaz. Admin tarafından
 * kalibre edilmiş beceriler veritabanında korunur; sürüm eşleşmezse (ör. arada kalibrasyon yapıldı) kayıt reddedilir.
 */
export async function savePlayerCard(_: State, fd: FormData): Promise<State> {
  const { playerId } = await getViewer();
  if (!playerId) return { error: 'Bu işlem için oyuncu girişi gerekir.' };
  const card = parseCardForm((k) => fd.get(k));
  if (typeof card === 'string') return { error: card };
  const version = parseNonNegInt(fd.get('version'));
  if (version === null) return { error: 'Geçersiz kayıt. Sayfayı yenileyip tekrar dene.' };
  try {
    await rateLimit(`card:${playerId}`, 30, 600);
    const r = must<{ created: boolean; name: string; primary: Position; jersey: number | null }>(
      await db().rpc('save_player_card', {
        p_player: playerId,
        p_nickname: card.nickname,
        p_jersey: card.jersey,
        p_primary: card.primary,
        p_secondary: card.secondary,
        p_foot: card.foot,
        p_skills: card.skills,
        p_version: version,
      }),
    );
    notifyAdmins(cardCreatedPush(playerId, r)); // yalnızca kart ilk kez tamamlandığında
    return { ok: r.created ? 'Oyuncu kartın oluşturuldu! ⚽' : 'Oyuncu kartın kaydedildi.' };
  } catch (e) {
    return { error: errorMessage(e) };
  } finally {
    revalidatePath('/', 'layout');
  }
}

/**
 * Admin kalibrasyonu: tek tek beceri değeri verme/kaldırma (o_<beceri>: '' = kaldır) veya tümünü sıfırlama (reset=1).
 * Admin kimliği oturumdan. Oyuncunun asıl puanı değişmez. Sürüm eşleşmezse (ör. oyuncu arada kaydetti) reddedilir.
 * Kalibrasyon kartı ilk kez tamamlarsa "kart oluşturuldu" bildirimi gider (oyuncunun kaydındaki gibi, bir kez).
 */
export async function calibratePlayer(_: State, fd: FormData) {
  const reset = fd.get('reset') === '1';
  return admin(reset ? 'Tüm kalibrasyonlar sıfırlandı.' : 'Kalibrasyon kaydedildi.', async () => {
    const adminId = await sessionAdmin();
    const playerId = id(fd);
    const version = int(fd, 'version');
    const overrides = reset ? {} : parseOverrides((k) => fd.get(k), ALL_SKILLS);
    if (typeof overrides === 'string') throw new UserError(overrides);
    await rateLimit(`calibrate:${adminId}`, 60, 600);
    const r = must<{ created: boolean; name: string; primary: Position; jersey: number | null }>(
      await db().rpc('calibrate_player_card', { p_player: playerId, p_admin: adminId, p_overrides: overrides, p_reset: reset, p_version: version }),
    );
    // Kalibrasyon kartın son eksik değerini sağlayıp kartı İLK kez tamamladıysa (yalnızca bir kez). Kalibrasyon ayrıntısı yok.
    notifyAdmins(cardCreatedPush(playerId, r));
  });
}

/* ---------- Maç istatistikleri (gol ve asist) ---------- */

/**
 * Oyuncu kendi gol/asist istatistiğini girer veya düzenler. Oyuncu kimliği YALNIZCA imzalı oturumdan alınır (formdaki
 * oyuncu id'si okunmaz). Uygunluk (tamamlanmış maç + Mavi/Turuncu) ve admin düzeltmesi olan alanların korunması
 * veritabanında, kayıt anında kontrol edilir (save_match_stats). Aynı değerlerin tekrar kaydı bir şey değiştirmez.
 * Bildirim gönderilmez (adminlere her istatistik için bildirim yok).
 */
export async function saveMatchStats(_: State, fd: FormData): Promise<State> {
  const { playerId } = await getViewer();
  if (!playerId) return { error: 'Bu işlem için oyuncu girişi gerekir.' };
  const matchId = parseNonNegInt(fd.get('match'));
  const version = parseNonNegInt(fd.get('version'));
  if (!matchId || version === null) return { error: 'Geçersiz kayıt. Sayfayı yenileyip tekrar dene.' };
  const goals = parseStat(fd.get('goals'));
  const assists = parseStat(fd.get('assists'));
  if (goals === null || assists === null) return { error: STAT_ERROR };
  try {
    await rateLimit(`stats:${playerId}`, 60, 600);
    must(await db().rpc('save_match_stats', { p_match: matchId, p_player: playerId, p_goals: goals, p_assists: assists, p_version: version }));
    return { ok: 'Maç istatistiklerin kaydedildi.' };
  } catch (e) {
    return { error: errorMessage(e) };
  } finally {
    revalidatePath('/', 'layout');
  }
}

/**
 * Admin düzeltmesi (kalibrasyonla aynı yaklaşım): g/a boş = düzeltme yok (oyuncunun değeri geçerli ve düzenlenebilir),
 * sayı = düzeltme (kilitli). reset=1: oyuncunun bu maçtaki kaydını siler (onaylı). Admin kimliği oturumdan.
 * Uygunluk ve sürüm veritabanında kontrol edilir (correct_match_stats). Bildirim gönderilmez.
 */
export async function correctMatchStats(_: State, fd: FormData) {
  const reset = fd.get('reset') === '1';
  return admin(reset ? 'Oyuncunun maç istatistiği sıfırlandı.' : 'İstatistik kaydedildi.', async () => {
    const adminId = await sessionAdmin();
    const matchId = id(fd);
    const playerId = parseNonNegInt(fd.get('player'));
    if (!playerId) throw new UserError('Geçersiz kayıt.');
    const version = int(fd, 'version');
    const goals = reset ? null : parseOverride(fd.get('goals'));
    const assists = reset ? null : parseOverride(fd.get('assists'));
    if (goals === 'invalid' || assists === 'invalid') throw new UserError(STAT_ERROR);
    await rateLimit(`stats-admin:${adminId}`, 120, 600);
    must(
      await db().rpc('correct_match_stats', {
        p_match: matchId,
        p_player: playerId,
        p_admin: adminId,
        p_goals: goals,
        p_assists: assists,
        p_reset: reset,
        p_version: version,
      }),
    );
  });
}

/** Oturumdaki adminin bildirim kategorileri (yalnızca kendi tercihleri; diğer adminin tercihleri değişmez). */
export async function saveNotificationPrefs(input: unknown) {
  return admin('Bildirim tercihleri kaydedildi.', async () => {
    const adminId = await sessionAdmin();
    const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    if (!CATEGORIES.every((c) => typeof raw[c] === 'boolean')) throw new UserError('Geçersiz tercih. Sayfayı yenileyip tekrar deneyin.');
    const prefs = Object.fromEntries(CATEGORIES.map((c) => [c, raw[c]])) as Prefs; // yalnızca bilinen kategoriler yazılır
    await rateLimit(`prefs:${adminId}`, 60, 600);
    must(
      await db()
        .from('admin_notification_prefs')
        .upsert({ admin_id: adminId, ...prefs, updated_at: new Date().toISOString() }, { onConflict: 'admin_id' }),
    );
  });
}

/**
 * Admin kadro paylaşımı: mesaj, düğmeye basıldığı anda veritabanındaki EN SON kayıtlı kadrodan üretilir
 * (ör. arada bir oyuncu "gelemeyeceğim" dediyse güncel sayılar yazılır). Yalnızca okur; kadroyu değiştirmez.
 */
export async function shareRoster(matchId: number) {
  return admin('', async () => {
    if (!Number.isSafeInteger(matchId) || matchId <= 0) throw new UserError('Geçersiz kayıt.');
    const m = await getMatch(matchId);
    if (!m) throw new UserError('Maç bulunamadı.');
    const share = rosterShare(m);
    if (!share) throw new UserError('Yalnızca başlamamış, planlanmış maçın kadrosu paylaşılabilir.');
    return { share };
  });
}

function withShare<M>(m: M | null, build: (m: M) => Share | null): { share?: Share } {
  const share = m && build(m);
  return share ? { share } : {};
}

/* ---------- Admin bildirim ayarları (Web Push) ----------
 * Abonelik her zaman oturumdaki admine yazılır; istemciden admin id'si alınmaz. Endpoint yalnızca bilinen push
 * servislerinden olabilir (lib/push.ts validEndpoint). Bir cihaz yalnızca bir admine aittir: aynı cihazda başka bir
 * admin bildirimleri etkinleştirirse cihaz ona geçer, önceki admin o cihazda bildirim almaz.
 */

async function sessionAdmin(): Promise<number> {
  const { adminId } = await getViewer();
  if (adminId === null) throw new UserError('Bu işlem için admin girişi gerekir.');
  return adminId;
}

export async function savePushSubscription(input: unknown) {
  return admin('Bildirimler etkinleştirildi.', async () => {
    if (!getPushConfig()) throw new UserError('Bildirim servisi henüz yapılandırılmadı.');
    const sub = parseSubscription(input);
    if (!sub) throw new UserError('Bu tarayıcının bildirim aboneliği geçersiz. Sayfayı yenileyip tekrar deneyin.');
    const adminId = await sessionAdmin();
    await rateLimit(`push-save:${adminId}`, 20, 600);
    const row = must<{ id: number }>(
      await db()
        .from('push_subscriptions')
        .upsert({ admin_id: adminId, ...sub, updated_at: new Date().toISOString() }, { onConflict: 'endpoint' })
        .select('id')
        .single(),
    );
    await setDeviceSubscription(row.id);
    return { on: true };
  });
}

/** Yalnızca bu adminin bu cihazdaki aboneliği silinir. */
export async function removePushSubscription(endpoint: unknown) {
  return admin('Bildirimler kapatıldı.', async () => {
    const adminId = await sessionAdmin();
    if (validEndpoint(endpoint)) must(await db().from('push_subscriptions').delete().eq('endpoint', endpoint).eq('admin_id', adminId));
    return { on: false };
  });
}

/** Bu cihazın aboneliği oturumdaki admine kayıtlı mı? Yalnızca okur (başka adminin kaydı hakkında bilgi vermez). */
export async function pushStatus(endpoint: unknown) {
  return admin('', async () => {
    const adminId = await sessionAdmin();
    if (!validEndpoint(endpoint)) return { on: false };
    const row = must<{ id: number } | null>(
      await db().from('push_subscriptions').select('id').eq('endpoint', endpoint).eq('admin_id', adminId).maybeSingle(),
    );
    if (row) await setDeviceSubscription(row.id); // çıkışta bu cihazın aboneliği silinebilsin
    return { on: row !== null };
  });
}

/** Test bildirimi yalnızca bu adminin bu cihazına gönderilir. */
export async function sendTestPush(endpoint: unknown) {
  return admin('✅ Test bildirimi başarılı! Şehri Naz Halısaha bildirimleri etkin.', async () => {
    const cfg = getPushConfig();
    if (!cfg) throw new UserError('Bildirim servisi henüz yapılandırılmadı.');
    const adminId = await sessionAdmin();
    const off = 'Bu cihazda bildirimler etkin değil. Önce bildirimleri etkinleştirin.';
    if (!validEndpoint(endpoint)) throw new UserError(off);
    await rateLimit(`push-test:${adminId}`, 10, 600);
    const sub = must<{ id: number; endpoint: string; p256dh: string; auth: string } | null>(
      await db().from('push_subscriptions').select('id, endpoint, p256dh, auth').eq('endpoint', endpoint).eq('admin_id', adminId).maybeSingle(),
    );
    if (!sub) throw new UserError(off);
    const result = await sendTestTo(cfg, sub, testPush());
    if (result === 'removed') throw new UserError('Bu cihazın bildirim aboneliği geçersiz olmuş. Bildirimleri yeniden etkinleştirin.');
    if (result === 'failed') throw new UserError('Test bildirimi gönderilemedi. Lütfen biraz sonra tekrar deneyin.');
    return { on: true };
  });
}
