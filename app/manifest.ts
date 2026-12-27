import type { MetadataRoute } from 'next';

/** PWA bildirimi: iPhone/iPad'de ana ekrana eklenen uygulama (Web Push için gerekli) ve Android'de isteğe bağlı kurulum. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Şehri Naz Halısaha Grubu',
    short_name: 'Şehri Naz',
    description: 'Her çarşamba 22.00 halısaha maçları, takımlar ve liderlik tablosu.',
    lang: 'tr',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    theme_color: '#123b2b',
    background_color: '#f1f5f2',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      // Ana öğe güvenli alanın içinde (yarıçap %30): Android maskeli simgelerde kırpılmaz.
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
