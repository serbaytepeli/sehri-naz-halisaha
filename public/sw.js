// Şehri Naz Halısaha servis çalışanı: YALNIZCA admin push bildirimleri.
// Bilerek fetch işleyicisi YOKTUR: hiçbir sayfa, server action, API yanıtı veya kadro verisi önbelleğe alınmaz;
// her istek doğrudan ağa gider, yeni sürüm yayınlanınca kullanıcı eski kodda kalmaz.
// Bu dosya önbelleksiz sunulur (next.config.ts) ve tarayıcı her açılışta yeni sürümü kontrol eder.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

const TITLE = 'Şehri Naz Halısaha';

/** Yalnızca aynı sitedeki adres açılır (bildirimdeki bağlantı başka siteye yönlendiremez). */
function target(url) {
  try {
    const u = new URL(url || '/', self.location.origin);
    return u.origin === self.location.origin ? u.href : self.location.origin + '/';
  } catch {
    return self.location.origin + '/';
  }
}

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = typeof data.title === 'string' && data.title ? data.title : TITLE;
  // iOS ve Chrome her push için görünür bildirim ister; içerik okunamasa bile genel bir bildirim gösterilir.
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof data.body === 'string' ? data.body : 'Kadroda bir değişiklik var.',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: typeof data.tag === 'string' ? data.tag : undefined,
      lang: 'tr',
      data: { url: target(data.url) },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = target(event.notification.data && event.notification.data.url);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // Aynı sayfa açıksa ona geçilir; değilse açık bir pencere o sayfaya götürülür; hiç yoksa yeni pencere açılır.
      const same = windows.find((w) => w.url === url);
      if (same) return same.focus();
      const any = windows.find((w) => 'navigate' in w);
      if (any) {
        try {
          const w = await any.navigate(url);
          if (w) return w.focus();
        } catch {
          // kontrol edilmeyen pencere yönlendirilemez; yeni pencere açılır
        }
      }
      return self.clients.openWindow(url);
    })(),
  );
});
