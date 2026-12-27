// Tarayıcı tarafı abonelik yardımcıları (components/push.tsx). Tarayıcı nesneleri parametre olarak verilebilir (test).

type Sub = { endpoint: string; unsubscribe(): Promise<boolean> };
type Env = { serviceWorker?: { getRegistration(scope?: string): Promise<{ pushManager: { getSubscription(): Promise<Sub | null> } } | undefined> } };

/** Tarayıcı API'si yanıt vermezse beklenmez (null döner). */
export const within = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);

/** Bu cihazdaki mevcut abonelik (servis çalışanı yoksa kayıt yapılmaz, izin istenmez). */
export async function currentSubscription<S = PushSubscription>(env: Env = navigator as unknown as Env): Promise<S | null> {
  const reg = await env.serviceWorker?.getRegistration('/');
  return ((await reg?.pushManager.getSubscription()) ?? null) as S | null;
}

/**
 * Çıkışta bu cihazın tarayıcı aboneliğini bırakır: push servisi bu adresi artık kabul etmez, sunucu kaydı silinemese
 * bile bu cihaza yeni bildirim ulaşmaz. Bırakma başarısız olsa veya yanıt vermese de endpoint döner (sunucu kaydı
 * onunla da silinir). Hiçbir durumda hata fırlatmaz ve en fazla ~2 × ms bekler (çıkış engellenmez).
 */
export async function unsubscribeThisDevice(env: Env = navigator as unknown as Env, ms = 2000): Promise<string | null> {
  if (!env.serviceWorker) return null;
  try {
    const sub = await within(currentSubscription<Sub>(env), ms);
    if (!sub) return null;
    await within(sub.unsubscribe().catch(() => false), ms);
    return sub.endpoint;
  } catch {
    return null;
  }
}
