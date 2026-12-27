import Link from 'next/link';
import { Avatar, CardMeta } from '@/components/cards';
import { EmptyState } from '@/components/ui';
import { POSITION_ICON, POSITION_TEXT, POSITIONS, parsePosition } from '@/lib/cards';
import { listDirectory } from '@/lib/queries';
import { requireViewer } from '@/lib/session';

/** Türkçe büyük/küçük harf ve aksan duyarsız arama için sadeleştirme. */
const fold = (s: string) => s.toLocaleLowerCase('tr').normalize('NFC').trim();

/** Oyuncu rehberi: ada/lakaba göre arama, mevki filtresi, Türkçe alfabetik sıra. Puana göre sıralama yoktur. */
export default async function PlayersPage({ searchParams }: PageProps<'/oyuncular'>) {
  await requireViewer();
  const sp = await searchParams;
  const q = typeof sp.q === 'string' ? sp.q.slice(0, 50) : '';
  const pos = parsePosition(sp.mevki);
  const all = await listDirectory();
  const needle = fold(q);
  const list = all.filter(
    (p) =>
      (!pos || p.card?.primary_position === pos || p.card?.secondary_position === pos) &&
      (!needle || fold(`${p.first_name} ${p.last_name}`).includes(needle) || (p.card?.nickname && fold(p.card.nickname).includes(needle))),
  );

  return (
    <>
      <h1 className="section-title text-xl">Oyuncular</h1>
      <form className="card grid gap-2 sm:grid-cols-[1fr_auto_auto]" role="search">
        <label className="block min-w-0">
          <span className="sr-only">Ad veya lakap ara</span>
          <input name="q" defaultValue={q} maxLength={50} placeholder="Ad veya lakap ara" className="input" type="search" />
        </label>
        <label className="block min-w-0">
          <span className="sr-only">Mevki</span>
          <select name="mevki" defaultValue={pos ?? ''} className="input">
            <option value="">Tüm mevkiler</option>
            {POSITIONS.map((p) => (
              <option key={p} value={p}>
                {POSITION_ICON[p]} {POSITION_TEXT[p]}
              </option>
            ))}
          </select>
        </label>
        <button className="btn">Ara</button>
      </form>
      <p className="px-1 text-sm text-gray-600" aria-live="polite">
        {list.length} oyuncu{q || pos ? ' bulundu' : ''}
        {(q || pos) && (
          <>
            {' · '}
            <Link href="/oyuncular" className="font-medium text-green-800 underline">
              Filtreyi temizle
            </Link>
          </>
        )}
      </p>
      {list.length === 0 ? (
        <EmptyState title="Oyuncu bulunamadı.">Farklı bir ad, lakap veya mevki deneyebilirsin.</EmptyState>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {list.map((p) => (
            <li key={p.id}>
              <Link href={`/oyuncular/${p.id}`} className="card-link flex items-center gap-3 p-3">
                <Avatar first={p.first_name} last={p.last_name} />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold break-words">
                    {p.first_name} {p.last_name}
                  </span>
                  {p.card?.nickname && <span className="block text-sm break-words text-gray-600">“{p.card.nickname}”</span>}
                  {p.card ? (
                    <CardMeta position={p.card.primary_position} jersey={p.card.jersey_number} />
                  ) : (
                    <span className="text-sm text-gray-400">Oyuncu kartı henüz oluşturulmadı.</span>
                  )}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
