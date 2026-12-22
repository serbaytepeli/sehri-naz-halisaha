// Panoya kopyalama (tarayıcı). Kök neden: tarayıcılar navigator.clipboard yazımına yalnızca tıklamadan kısa süre
// sonrasına kadar (kullanıcı etkinleştirmesi; WebKit ve Chromium'da yaklaşık 5 sn, eski Safari'de daha kısa) izin verir.
// Mesajı sunucudan bekledikten SONRA writeText çağırmak, yanıt gecikince reddedilir (WebKit: NotAllowedError) veya
// hiç sonuçlanmaz (Chromium). Bu yüzden kopyalama tıklama işleyicisinde SENKRON başlatılır; sunucu mesajı
// ClipboardItem'a Promise olarak verilir (Safari'nin önerdiği yol), tarayıcı onu hazır olunca yazar.

/** Testlerde sahte tarayıcı ortamı verilebilir. */
export type ClipboardEnv = {
  navigator?: { clipboard?: Partial<Pick<Clipboard, 'write' | 'writeText'>> };
  ClipboardItem?: new (items: Record<string, Promise<Blob>>) => ClipboardItem;
  document?: Pick<Document, 'createElement' | 'body' | 'execCommand'>;
};

export type CopyResult =
  | { status: 'copied'; text: string }
  | { status: 'copy-failed'; text: string }
  | { status: 'prepare-failed'; error: string };

const browser = () => globalThis as unknown as ClipboardEnv;
const UNAVAILABLE = 'Pano bu tarayıcıda kullanılamıyor.';

/** Eski yöntem: görünmez metin alanı + execCommand('copy'). Yalnızca hazır metinle ve tıklama içinde çalışır. */
function legacyCopy(text: string, doc: ClipboardEnv['document']): boolean {
  if (!doc?.body) return false;
  const area = doc.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  doc.body.appendChild(area);
  area.select();
  try {
    return doc.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
  }
}

/**
 * Kopyalamayı başlatır. Tıklama işleyicisinde, hiçbir await'ten önce çağrılmalıdır.
 * - Hazır metin: writeText (yoksa execCommand).
 * - Sunucudan gelecek metin (Promise): ClipboardItem + Promise<Blob> (Safari/WebKit, Chromium, yeni Firefox);
 *   ClipboardItem yoksa veya reddederse metin gelince writeText denenir (etkinleştirme süresi içindeyse çalışır).
 */
export function startCopy(source: string | Promise<string>, env: ClipboardEnv = browser()): Promise<void> {
  const clip = env.navigator?.clipboard;
  if (typeof source === 'string') {
    if (clip?.writeText) return clip.writeText(source);
    return legacyCopy(source, env.document) ? Promise.resolve() : Promise.reject(new Error(UNAVAILABLE));
  }
  const viaText = () => source.then((t) => (clip?.writeText ? clip.writeText(t) : Promise.reject(new Error(UNAVAILABLE))));
  if (clip?.write && env.ClipboardItem) {
    const blob = source.then((t) => new Blob([t], { type: 'text/plain' }));
    blob.catch(() => {}); // pano blob'u okumadan reddederse sunucu hatası işlenmemiş kalmasın (sonuç copyMessage'da)
    return clip.write([new env.ClipboardItem({ 'text/plain': blob })]).catch(viaText);
  }
  return viaText();
}

/**
 * Mesajı hazırlar ve panoya kopyalar; sonucu ayrı ayrı bildirir:
 * prepare-failed (sunucu mesajı üretemedi), copy-failed (mesaj hazır ama pano reddetti/yanıt vermedi), copied.
 * "copied" yalnızca pano yazımı gerçekten başarıyla sonuçlanınca döner.
 */
export function copyMessage(source: string | Promise<string>, env: ClipboardEnv = browser(), timeoutMs = 5000): Promise<CopyResult> {
  let copying: Promise<void>;
  try {
    copying = startCopy(source, env); // senkron başlar
  } catch (e) {
    copying = Promise.reject(e);
  }
  copying.catch(() => {}); // sonuç aşağıda değerlendirilir
  return (async () => {
    let text: string;
    try {
      text = await source;
    } catch (e) {
      return { status: 'prepare-failed', error: e instanceof Error ? e.message : String(e) };
    }
    // Bazı tarayıcılar izinsiz yazımı reddetmek yerine bekletir: süre dolunca başarısız sayılır.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('timeout')), timeoutMs)));
    try {
      await Promise.race([copying, timeout]);
      return { status: 'copied', text };
    } catch {
      return { status: 'copy-failed', text };
    } finally {
      clearTimeout(timer);
    }
  })();
}

export type NativeShareResult = 'shared' | 'cancelled' | 'unsupported' | 'failed';
type ShareEnv = { navigator?: { share?: (data: ShareData) => Promise<void>; canShare?: (data: ShareData) => boolean } };

/** Web Share API (sistemin paylaşım menüsü) bu tarayıcıda bu metin için kullanılabilir mi? */
export function canShareNatively(text: string, env: ShareEnv = globalThis as unknown as ShareEnv): boolean {
  const nav = env.navigator;
  return typeof nav?.share === 'function' && (typeof nav.canShare !== 'function' || nav.canShare({ text }));
}

/**
 * Sistemin paylaşım menüsünü hazırlanan metinle açar (kullanıcı WhatsApp'ı veya başka uygulamayı seçer).
 * Tıklama içinde, hiçbir await'ten önce çağrılmalıdır. Kullanıcının menüyü kapatması hata değildir ("cancelled").
 */
export function shareNatively(text: string, env: ShareEnv = globalThis as unknown as ShareEnv): Promise<NativeShareResult> {
  if (!canShareNatively(text, env)) return Promise.resolve('unsupported');
  let started: Promise<void>;
  try {
    started = env.navigator!.share!({ text });
  } catch (e) {
    started = Promise.reject(e);
  }
  return started.then(
    () => 'shared' as const,
    (e: unknown) => (e instanceof Error && e.name === 'AbortError' ? 'cancelled' : 'failed'),
  );
}
