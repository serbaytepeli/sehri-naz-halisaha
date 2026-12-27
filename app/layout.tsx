import type { Metadata, Viewport } from 'next';
import { retryPushCleanup } from '@/app/actions';
import { Nav } from '@/components/client';
import { PushCleanupNotice } from '@/components/push';
import { BallIcon } from '@/components/ui';
import { getViewer, pendingCleanup } from '@/lib/session';
import './globals.css';

export const metadata: Metadata = {
  title: 'Şehri Naz Halısaha Grubu',
  description: 'Her çarşamba 22.00 halısaha maçları, takımlar ve liderlik tablosu.',
  // iPhone/iPad ana ekran uygulaması (Web Push için gerekli). Simge: app/apple-icon.png, bildirim: app/manifest.ts.
  appleWebApp: { capable: true, title: 'Şehri Naz', statusBarStyle: 'black-translucent' },
};

// viewport-fit=cover: içerik çentik / Dynamic Island alanına uzanır; güvenli boşluklar CSS'te env() ile verilir.
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#123b2b' };

export default async function RootLayout({ children }: LayoutProps<'/'>) {
  const viewer = await getViewer();
  const loggedIn = Boolean(viewer.playerId || viewer.admin);
  // Çıkışta silinemeyen cihaz bildirim kaydı varsa uyarı + otomatik tekrar deneme (her sayfada).
  const cleanupPending = (await pendingCleanup()).length > 0;
  return (
    <html lang="tr">
      <body className="min-h-dvh bg-surface text-gray-900">
        <header className="safe-x sticky top-0 z-20 bg-header pt-[env(safe-area-inset-top)] text-white shadow-md">
          <div className="mx-auto max-w-3xl">
            <p className="flex items-center justify-center gap-2 py-2.5 text-lg font-bold">
              <BallIcon className="size-6 shrink-0" />
              Şehri Naz Halısaha Grubu
            </p>
            {loggedIn && <Nav />}
          </div>
        </header>
        <main className="safe-x mx-auto max-w-3xl space-y-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          {cleanupPending && <PushCleanupNotice retry={retryPushCleanup} />}
          {children}
        </main>
      </body>
    </html>
  );
}
