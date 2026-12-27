import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CardMeta } from '@/components/cards';
import { overallRating, POSITION_ICON, POSITION_TEXT, POSITIONS, parsePosition } from '@/lib/cards';
import { listDirectory } from '@/lib/queries';
import { getViewer } from '@/lib/session';

const fold = (s: string) => s.toLocaleLowerCase('tr').trim();
const STATES = { '': 'Tümü', tamam: 'Kartı tamamlanmış', eksik: 'Kartı eksik / yok' } as const;

/** Admin: oyuncu kartları listesi (arama, mevki ve tamamlanma filtresi). Yalnızca adminler. */
export default async function AdminPlayersPage({ searchParams }: PageProps<'/admin/oyuncular'>) {
  if (!(await getViewer()).admin) redirect('/admin');
  const sp = await searchParams;
  const q = typeof sp.q === 'string' ? sp.q.slice(0, 50) : '';
  const pos = parsePosition(sp.mevki);
  const state = sp.durum === 'tamam' || sp.durum === 'eksik' ? sp.durum : '';
  const needle = fold(q);
  const list = (await listDirectory()).filter(
    (p) =>
      (!pos || p.card?.primary_position === pos) &&
      (!state || (state === 'tamam') === !!p.card?.completed) &&
      (!needle || fold(`${p.first_name} ${p.last_name}`).includes(needle) || (p.card?.nickname && fold(p.card.nickname).includes(needle))),
  );

  return (
    <>
      <Link href="/admin" className="inline-flex min-h-11 items-center px-1 text-sm font-medium text-green-800 hover:underline">
        ‹ Yönetim
      </Link>
      <h1 className="section-title text-xl">Oyuncu Kartları</h1>
      <form className="card grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]" role="search">
        <input name="q" defaultValue={q} maxLength={50} placeholder="Ad veya lakap ara" aria-label="Ad veya lakap ara" className="input" type="search" />
        <select name="mevki" defaultValue={pos ?? ''} aria-label="Mevki" className="input">
          <option value="">Tüm mevkiler</option>
          {POSITIONS.map((p) => (
            <option key={p} value={p}>
              {POSITION_ICON[p]} {POSITION_TEXT[p]}
            </option>
          ))}
        </select>
        <select name="durum" defaultValue={state} aria-label="Kart durumu" className="input">
          {Object.entries(STATES).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <button className="btn">Filtrele</button>
      </form>
      <p className="px-1 text-sm text-gray-600">{list.length} oyuncu</p>
      <ul className="card divide-y divide-gray-100 p-0">
        {list.map((p) => {
          const overall = p.card?.completed ? overallRating(p.card.primary_position, p.card.skills) : null;
          return (
            <li key={p.id} className="flex items-center gap-3 px-4 py-2.5">
              <span className="min-w-0 flex-1">
                <span className="block font-medium break-words">
                  {p.first_name} {p.last_name}
                </span>
                {p.card ? <CardMeta position={p.card.primary_position} jersey={p.card.jersey_number} /> : <span className="text-sm text-gray-400">Kart yok</span>}
              </span>
              {overall !== null && <span className="shrink-0 text-lg font-bold tabular-nums">{overall}</span>}
              {p.card ? (
                <Link href={`/admin/oyuncular/${p.id}`} className="btn-light shrink-0 px-3 text-sm">
                  Kalibre Et
                </Link>
              ) : (
                <Link href={`/oyuncular/${p.id}`} className="shrink-0 text-sm font-medium text-green-800 underline">
                  Profil
                </Link>
              )}
            </li>
          );
        })}
        {list.length === 0 && <li className="p-4 text-sm text-gray-500">Oyuncu bulunamadı.</li>}
      </ul>
    </>
  );
}
