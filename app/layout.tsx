import type { Metadata, Viewport } from 'next';
import { Nav } from '@/components/client';
import { getViewer } from '@/lib/session';
import './globals.css';

export const metadata: Metadata = {
  title: 'Şehri Naz Halısaha Grubu',
  description: 'Her çarşamba 22.00 halısaha maçları, takımlar ve liderlik tablosu.',
};

export const viewport: Viewport = { themeColor: '#166534' };

export default async function RootLayout({ children }: LayoutProps<'/'>) {
  const viewer = await getViewer();
  const loggedIn = Boolean(viewer.playerId || viewer.admin);
  return (
    <html lang="tr">
      <body className="min-h-screen bg-gray-100 text-gray-900">
        <header className="bg-green-800 px-4 py-3 text-center text-lg font-bold text-white">Şehri Naz Halısaha Grubu</header>
        <main className="mx-auto max-w-xl space-y-4 p-4 pb-24">{children}</main>
        {loggedIn && <Nav admin={viewer.admin} />}
      </body>
    </html>
  );
}
