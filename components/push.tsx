'use client';

import { useRouter } from 'next/navigation';
import { startTransition, useEffect, useState, useSyncExternalStore } from 'react';
import type { State } from '@/app/actions';
import { CATEGORIES, CATEGORY_TEXT, type Category, type Prefs } from '@/lib/push';
import { currentSubscription, unsubscribeThisDevice } from '@/lib/push-browser';

type Status = 'loading' | 'unconfigured' | 'install' | 'unsupported' | 'denied' | 'off' | 'on';
type Action = (input: unknown) => Promise<State>;

const LABEL: Record<Status, string> = {
  loading: 'Kontrol ediliyor…',
  on: 'Bildirimler etkin',
  off: 'Bildirimler kapalı',
  denied: 'Bildirim izni reddedildi',
  unsupported: 'Bu tarayıcı bildirimleri desteklemiyor',
  install: 'Ana ekrana eklemeniz gerekiyor',
  unconfigured: 'Bildirim servisi henüz yapılandırılmadı',
};
const DOT: Record<Status, string> = {
  loading: 'bg-gray-300',
  on: 'bg-green-600',
  off: 'bg-gray-400',
  denied: 'bg-red-500',
  unsupported: 'bg-gray-400',
  install: 'bg-amber-500',
  unconfigured: 'bg-gray-400',
};

const isIos = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const isAndroid = () => /Android/.test(navigator.userAgent);
const standalone = () =>
  matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** Tarayıcının sabit özellikleri; sunucuda ve ilk çizimde 'loading' (hidrasyon uyumsuzluğu olmaz). */
function browserStatus(): Status | 'ready' {
  // iPhone/iPad'de Web Push yalnızca ana ekrana eklenmiş uygulamada çalışır (iOS/iPadOS 16.4+).
  if (isIos() && !standalone()) return 'install';
  if (!supported()) return 'unsupported';
  return Notification.permission === 'denied' ? 'denied' : 'ready';
}
const noSubscribe = () => () => {};

/** VAPID açık anahtarı (base64url) → Uint8Array. */
function keyBytes(key: string): Uint8Array<ArrayBuffer> {
  const b64 = (key + '='.repeat((4 - (key.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}
const sameKey = (a: ArrayBuffer | null, b: Uint8Array) => !!a && a.byteLength === b.length && new Uint8Array(a).every((x, i) => x === b[i]);


/**
 * Admin bildirim ayarları. İzin yalnızca "Bildirimleri Etkinleştir" düğmesine dokununca istenir (sayfa açılışında asla).
 * Cihazın durumu sunucudan doğrulanır: bu cihaz başka bir admine aitse veya abonelik silindiyse "kapalı" görünür.
 */
export function PushSettings({ publicKey, save, remove, status, test }: { publicKey: string | null; save: Action; remove: Action; status: Action; test: Action }) {
  const env = useSyncExternalStore(noSubscribe, () => (publicKey ? browserStatus() : 'unconfigured'), () => 'loading' as const);
  const ios = useSyncExternalStore(noSubscribe, isIos, () => false);
  const android = useSyncExternalStore(noSubscribe, () => isAndroid() && !standalone(), () => false);
  const [checked, setChecked] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<State>(null);
  const shown: Status = checked ?? (env === 'ready' ? 'loading' : env);

  useEffect(() => {
    if (env !== 'ready') return;
    let live = true;
    (async () => {
      let next: Status = 'off';
      try {
        const sub = Notification.permission === 'granted' ? await currentSubscription() : null;
        if (sub) next = (await status(sub.endpoint))?.on ? 'on' : 'off';
      } catch {
        // durum okunamazsa kapalı gösterilir; kullanıcı yeniden etkinleştirebilir
      }
      if (live) setChecked((c) => c ?? next);
    })();
    return () => {
      live = false;
    };
    // Yalnızca ilk açılışta bir kez: server action referansı sayfa yenilendikçe değişebilir, durum tekrar sorulmaz.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [env]);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setNote(null);
    try {
      await fn();
    } catch {
      setNote({ error: 'İşlem tamamlanamadı. Lütfen tekrar deneyin.' });
    } finally {
      setBusy(false);
    }
  }

  const enable = () =>
    run(async () => {
      // İzin isteği dokunmanın hemen ilk adımıdır (iOS yalnızca kullanıcı etkileşimiyle izin penceresi açar).
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setChecked(permission === 'denied' ? 'denied' : 'off');
        return;
      }
      await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
      const reg = await navigator.serviceWorker.ready;
      const key = keyBytes(publicKey!);
      let sub = await reg.pushManager.getSubscription();
      // Sunucu anahtarı değiştiyse (VAPID yenilendi) eski abonelik bırakılır.
      if (sub && !sameKey(sub.options.applicationServerKey, key)) {
        await sub.unsubscribe();
        sub = null;
      }
      sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      const res = await save(sub.toJSON());
      setNote(res);
      setChecked(res?.on ? 'on' : 'off');
    });

  const disable = () =>
    run(async () => {
      const sub = await currentSubscription();
      if (sub) {
        const res = await remove(sub.endpoint);
        setNote(res);
        if (res?.error) return;
        await sub.unsubscribe().catch(() => {});
      }
      setChecked('off');
    });

  const sendTest = () =>
    run(async () => {
      const sub = await currentSubscription();
      if (!sub) {
        setChecked('off');
        setNote({ error: 'Bu cihazda bildirimler etkin değil. Önce bildirimleri etkinleştirin.' });
        return;
      }
      const res = await test(sub.endpoint);
      setNote(res);
      if (res?.on === false || (res?.error && /yeniden etkinleştirin|etkin değil/.test(res.error))) setChecked('off');
    });

  return (
    <section className="card space-y-3" aria-labelledby="bildirim-ayarlari">
      <div>
        <h2 id="bildirim-ayarlari" className="font-bold">
          🔔 Bildirim Ayarları
        </h2>
        <p className="text-sm text-gray-600">Kadro değişikliklerinden anında haberdar olun.</p>
      </div>
      <p className="flex items-center gap-2 text-sm font-semibold" data-push-status={shown}>
        <span aria-hidden className={`size-2.5 shrink-0 rounded-full ${DOT[shown]}`} />
        {LABEL[shown]}
      </p>

      {shown === 'install' && (
        <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-semibold">iPhone ve iPad&apos;de bildirimler yalnızca ana ekrana eklenen uygulamada çalışır:</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            <li>Safari&apos;de Paylaş butonuna dokunun.</li>
            <li>Ana Ekrana Ekle seçeneğini seçin.</li>
            <li>Uygulamayı ana ekrandan açın.</li>
            <li>Bildirimleri etkinleştirin.</li>
          </ol>
          <p className="mt-2 text-xs">
            Ana ekrandaki uygulama Safari&apos;den ayrı oturum kullanır: uygulamayı açınca Yönetim sayfasından admin olarak yeniden giriş yapın.
            iOS/iPadOS 16.4 veya üzeri gerekir.
          </p>
        </div>
      )}
      {shown === 'unsupported' && (
        <p className="text-sm text-gray-600">
          {ios ? 'iOS/iPadOS 16.4 veya üzeri gerekir. Telefonunuzu güncelleyip uygulamayı ana ekrandan açın.' : 'Android veya bilgisayarda güncel Chrome, Edge, Firefox ya da Safari kullanın.'}
        </p>
      )}
      {shown === 'denied' && (
        <p className="text-sm text-gray-600">
          {ios
            ? 'Ayarlar → Bildirimler → Şehri Naz bölümünden bildirimlere izin verin, ardından uygulamayı yeniden açın.'
            : 'Adres çubuğundaki site ayarlarından (kilit simgesi) bildirim iznini "İzin ver" yapın, ardından sayfayı yenileyin.'}
        </p>
      )}
      {shown === 'unconfigured' && <p className="text-sm text-gray-600">Sunucuda bildirim anahtarları tanımlandığında bu bölüm kullanılabilir.</p>}

      {shown === 'off' && (
        <button type="button" className="btn w-full" disabled={busy} onClick={enable}>
          Bildirimleri Etkinleştir
        </button>
      )}
      {shown === 'on' && (
        <div className="flex flex-col gap-2 sm:flex-row">
          <button type="button" className="btn sm:flex-1" disabled={busy} onClick={sendTest}>
            Test Bildirimi Gönder
          </button>
          <button type="button" className="btn-light sm:flex-1" disabled={busy} onClick={disable}>
            Bildirimleri Kapat
          </button>
        </div>
      )}

      {android && (shown === 'off' || shown === 'on') && (
        <details className="text-xs text-gray-600">
          <summary className="cursor-pointer">İsteğe bağlı: uygulama olarak yükleyin</summary>
          <p className="mt-1">Chrome menüsü (⋮) → Ana ekrana ekle / Uygulamayı yükle. Bildirimler için zorunlu değildir.</p>
        </details>
      )}

      <p role="status" aria-live="polite" className="text-sm empty:hidden">
        {busy ? (
          <span className="text-gray-500">İşleniyor…</span>
        ) : note?.error ? (
          <span className="font-medium text-red-600">{note.error}</span>
        ) : note?.ok ? (
          <span className="font-medium text-green-700">{note.ok.startsWith('✅') ? note.ok : `✓ ${note.ok}`}</span>
        ) : null}
      </p>
    </section>
  );
}

/**
 * Çıkış düğmesi. JavaScript varsa: önce tarayıcı aboneliği bırakılır, sonra sunucu kaydı silinir ve oturum kapatılır.
 * JavaScript yoksa form doğrudan gönderilir (sunucu cihaz çereziyle siler).
 */
export function LogoutButton({ logout }: { logout: (input?: unknown) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  return (
    <form
      action={logout}
      onSubmit={(e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setError(false);
        startTransition(async () => {
          const endpoint = await unsubscribeThisDevice();
          try {
            await logout({ endpoint }); // başarılıysa /hesap sayfasına yönlendirir
          } catch {
            setError(true); // sunucuya ulaşılamadı: oturum açık kalır, tekrar denenebilir
            setBusy(false);
          }
        });
      }}
    >
      <button className="btn-light w-full" disabled={busy}>
        {busy ? 'Çıkış yapılıyor…' : 'Çıkış Yap'}
      </button>
      <p role="status" aria-live="polite" className="mt-2 text-sm empty:hidden">
        {error && <span className="font-medium text-red-600">Çıkış yapılamadı. Bağlantınızı kontrol edip tekrar deneyin.</span>}
      </p>
    </form>
  );
}

/**
 * Çıkışta veya hesap değişiminde bu cihazın bildirim kaydı sunucudan silinemediyse (veritabanına ulaşılamadı):
 * açılışta bir kez otomatik, sonra "Tekrar Dene" ile yeniden denenir. Silinecek kayıt bilgisi imzalı çerezde saklıdır.
 */
export function PushCleanupNotice({ retry }: { retry: () => Promise<{ ok: boolean }> }) {
  const router = useRouter();
  const [state, setState] = useState<'trying' | 'failed' | 'done'>('trying');
  const attempt = () =>
    retry().then(
      (r) => {
        setState(r.ok ? 'done' : 'failed');
        if (r.ok) router.refresh();
      },
      () => setState('failed'),
    );
  useEffect(() => {
    void attempt();
    // Yalnızca açılışta bir kez.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (state === 'done') return null;
  return (
    <div role="alert" className="card space-y-2 border border-amber-300 bg-amber-50 text-sm text-amber-900">
      <p className="font-semibold">⚠️ Bu cihazın admin bildirim kaydı sunucudan silinemedi.</p>
      <p>
        Çıkış yapıldı, ancak bu cihaza kadro bildirimleri gelmeye devam edebilir. Kayıt bilgisi saklandı; bağlantı düzelince
        otomatik olarak tekrar denenir. İsterseniz telefon veya tarayıcı ayarlarından bu site için bildirim iznini kapatabilirsiniz.
      </p>
      <button
        type="button"
        className="btn-light w-full"
        disabled={state === 'trying'}
        onClick={() => {
          setState('trying');
          void attempt();
        }}
      >
        {state === 'trying' ? 'Deneniyor…' : 'Tekrar Dene'}
      </button>
    </div>
  );
}

/**
 * Admin bildirim kategorileri (yalnızca oturumdaki adminin kendi tercihleri; tüm cihazlarına uygulanır).
 * Kategori kapatmak cihaz aboneliğini silmez. Test bildirimi tercihlerden etkilenmez.
 */
export function NotificationPrefs({ initial, save }: { initial: Prefs; save: Action }) {
  const [prefs, setPrefs] = useState<Prefs>(initial);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<State>(null);

  async function toggle(c: Category) {
    const next = { ...prefs, [c]: !prefs[c] };
    setBusy(true);
    setNote(null);
    setPrefs(next);
    try {
      const res = await save(next);
      setNote(res);
      if (res?.error) setPrefs(prefs); // kaydedilmediyse eski hâline döner
    } catch {
      setPrefs(prefs);
      setNote({ error: 'İşlem tamamlanamadı. Lütfen tekrar deneyin.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card space-y-3" aria-labelledby="bildirim-tercihleri">
      <div>
        <h2 id="bildirim-tercihleri" className="font-bold">
          Bildirim Tercihleri
        </h2>
        <p className="text-sm text-gray-600">Hangi olaylarda bildirim almak istediğinizi seçin. Tercihler tüm cihazlarınızda geçerlidir.</p>
      </div>
      <ul className="divide-y divide-gray-100">
        {CATEGORIES.map((c) => (
          <li key={c}>
            <label className="flex min-h-12 cursor-pointer items-center justify-between gap-3 py-1">
              <span className="min-w-0 text-sm font-medium">{CATEGORY_TEXT[c]}</span>
              <input
                type="checkbox"
                role="switch"
                name={c}
                checked={prefs[c]}
                disabled={busy}
                onChange={() => toggle(c)}
                className="peer sr-only"
                aria-checked={prefs[c]}
              />
              <span
                aria-hidden="true"
                className="relative h-7 w-12 shrink-0 rounded-full bg-gray-300 transition-colors peer-checked:bg-green-700 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-green-800 peer-disabled:opacity-60 after:absolute after:top-0.5 after:left-0.5 after:size-6 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-5"
              />
            </label>
          </li>
        ))}
      </ul>
      <p role="status" aria-live="polite" className="text-sm empty:hidden">
        {note?.error ? <span className="font-medium text-red-600">{note.error}</span> : note?.ok ? <span className="font-medium text-green-700">✓ {note.ok}</span> : null}
      </p>
    </section>
  );
}
