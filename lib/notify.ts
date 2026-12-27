// Yalnızca sunucuda (Node.js çalışma ortamı, server action'lar) kullanılır. VAPID özel anahtarı istemciye hiç gitmez.
import { after } from 'next/server';
import { sendNotification } from 'web-push';
import { db, must } from '@/lib/db';
import {
  deliver,
  planDelivery,
  prefsFrom,
  pushConfig,
  validEndpoint,
  type Delivery,
  type Draft,
  type PushConfig,
  type PushPayload,
  type StoredSubscription,
} from '@/lib/push';

/** Ortam değişkenleri eksik veya geçersizse null: uygulama bildirimsiz, normal şekilde çalışır. */
export const getPushConfig = () => pushConfig(process.env);

const TTL = 6 * 60 * 60; // push servisi, kapalı cihaz için bildirimi en fazla 6 saat bekletir
const TIMEOUT_MS = 5000; // her istek için üst sınır

async function sendTo(cfg: PushConfig, subs: StoredSubscription[], p: PushPayload): Promise<Delivery> {
  const body = JSON.stringify(p);
  // Kayıtta doğrulanmış olsa da gönderimden önce tekrar: yalnızca bilinen push servislerine istek atılır.
  const result = await deliver(subs.filter((s) => validEndpoint(s.endpoint)), (s) =>
    sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, {
      vapidDetails: cfg,
      TTL,
      urgency: 'high',
      topic: p.tag, // aynı olay iki kez gönderilse bile (ör. yeniden deneme) push servisi bekleyen kopyayı değiştirir
      timeout: TIMEOUT_MS,
    }),
  );
  // Abonelik bakımı: geçersizleri sil, başarılıların zamanını yaz. Hatası bildirimi veya işlemi etkilemez.
  try {
    if (result.removed.length) must(await db().from('push_subscriptions').delete().in('id', result.removed));
    if (result.sent.length) must(await db().from('push_subscriptions').update({ last_success_at: new Date().toISOString() }).in('id', result.sent));
  } catch {
    console.error('Bildirim aboneliği güncellenemedi.');
  }
  return result;
}

/** PostgREST birebir ilişkileri nesne veya tek elemanlı dizi olarak döndürebilir. */
type OneOf<T> = T | T[] | null;
const one = <T>(v: OneOf<T>): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);
type Row = StoredSubscription & { admin_id: number; admins: OneOf<{ admin_notification_prefs: OneOf<Record<string, unknown>> }> };

/**
 * Kayıt veritabanına işlendikten SONRA çağrılır. Gönderim yanıt döndükten sonra after() ile yapılır (Vercel'de
 * waitUntil ile istek ömrü uzatılır): işlemi yavaşlatmaz, başarısızlığı işlemi geri almaz veya hata göstermez.
 * Aktif adminlerin cihazlarına, her admine kendi kategori tercihlerine göre tek bildirim (lib/push.ts planDelivery).
 */
export function notifyAdmins(d: Draft | null) {
  const cfg = getPushConfig();
  if (!d || !cfg) return;
  after(async () => {
    try {
      const rows = must<Row[]>(
        await db()
          .from('push_subscriptions')
          .select('id, endpoint, p256dh, auth, admin_id, admins!inner(is_active, admin_notification_prefs(registrations, attendance, substitutes, roster, matches, results, cards))')
          .eq('admins.is_active', true),
      );
      const recipients = rows.map(({ admins, ...r }) => ({ ...r, prefs: prefsFrom(one(one(admins)?.admin_notification_prefs ?? null)) }));
      await Promise.all(planDelivery(d, recipients).map(({ payload, subs }) => sendTo(cfg, subs, payload)));
    } catch {
      console.error('Admin bildirimi gönderilemedi.');
    }
  });
}

/** Test bildirimi: yalnızca verilen tek abonelik (bu admin + bu cihaz). Sonuç kullanıcıya gösterilir. */
export async function sendTestTo(cfg: PushConfig, sub: StoredSubscription, p: PushPayload): Promise<'sent' | 'removed' | 'failed'> {
  const r = await sendTo(cfg, [sub], p);
  return r.sent.length ? 'sent' : r.removed.length ? 'removed' : 'failed';
}
