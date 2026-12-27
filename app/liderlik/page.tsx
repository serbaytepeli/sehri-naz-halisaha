import { PlayerLink } from '@/components/cards';
import { EmptyState } from '@/components/ui';
import { db, must } from '@/lib/db';
import { fullName, rankPlayers, winRateText, type StatRow } from '@/lib/utils';
import { requireViewer } from '@/lib/session';

const MEDALS = ['🥇', '🥈', '🥉'];
const COLUMNS = [
  ['O', 'Oynanan maç'],
  ['G', 'Galibiyet'],
  ['B', 'Beraberlik'],
  ['M', 'Mağlubiyet'],
  ['%', 'Galibiyet yüzdesi'],
] as const;
// Altın, gümüş, bronz
const PODIUM_STYLE = ['bg-amber-100 ring-amber-400', 'bg-slate-100 ring-slate-400', 'bg-orange-100 ring-orange-400'];
const PODIUM_ORDER = ['sm:order-2 sm:pb-5', 'sm:order-1', 'sm:order-3'];

export default async function LeaderboardPage() {
  await requireViewer();
  const [stats, completed] = await Promise.all([
    db().from('player_stats').select('id, first_name, last_name, played, wins, draws, losses'),
    db().from('matches').select('id', { count: 'exact', head: true }).eq('status', 'COMPLETED'),
  ]);
  const rows: StatRow[] = rankPlayers(must(stats));
  must(completed);
  const completedCount = completed.count ?? 0;
  // Kürsü yalnızca tamamlanmış maç oynamış oyuncularla
  const top = rows.slice(0, 3).filter((r) => r.played > 0);

  return (
    <>
      <h1 className="section-title text-xl">Liderlik Tablosu</h1>
      <div className="grid grid-cols-2 gap-2 text-center">
        <div className="card py-3">
          <b className="block text-2xl text-green-800 tabular-nums">{rows.length}</b>
          <span className="text-sm text-gray-600">Kayıtlı oyuncu</span>
        </div>
        <div className="card py-3">
          <b className="block text-2xl text-green-800 tabular-nums">{completedCount}</b>
          <span className="text-sm text-gray-600">Tamamlanan maç</span>
        </div>
      </div>

      {top.length > 0 ? (
        // Dar ekranda kompakt liste (1-2-3), geniş ekranda kürsü (2-1-3)
        <section aria-label="İlk üç" className="grid gap-2 sm:grid-cols-3 sm:items-end">
          {top.map((r, rank) => (
            <div
              key={r.id}
              className={`flex items-center gap-3 rounded-2xl px-3 py-2 ring-2 sm:flex-col sm:gap-1 sm:text-center ${PODIUM_STYLE[rank]} ${PODIUM_ORDER[rank]}`}
            >
              <span className="text-2xl leading-none" role="img" aria-label={`${rank + 1}. sıra`}>
                {MEDALS[rank]}
              </span>
              <p className="min-w-0 flex-1 text-sm font-semibold leading-tight">
                <PlayerLink id={r.id}>{fullName(r)}</PlayerLink>
              </p>
              <p className="shrink-0 text-xs text-gray-600">{r.wins} galibiyet</p>
            </div>
          ))}
        </section>
      ) : (
        completedCount === 0 && <EmptyState title="Henüz tamamlanan maç yok.">İlk maç sonucu girildiğinde sıralama burada oluşacak.</EmptyState>
      )}

      <section className="card overflow-hidden p-0">
        {rows.length === 0 ? (
          <p className="p-4 text-gray-500">Henüz kayıtlı oyuncu yok.</p>
        ) : (
          <table className="w-full table-fixed text-[13px] sm:text-sm">
            <thead className="bg-header text-white">
              <tr>
                <th scope="col" className="w-7 py-2 pl-2 text-left sm:w-10">#</th>
                <th scope="col" className="py-2 pl-1 text-left">Oyuncu</th>
                {COLUMNS.map(([abbr, title]) => (
                  <th key={abbr} scope="col" className={`py-2 text-center ${abbr === '%' ? 'w-10 pr-1 sm:w-14' : 'w-6 sm:w-10'}`}>
                    <abbr title={title} className="no-underline">
                      {abbr}
                    </abbr>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id} className={`border-t border-gray-100 ${i < 3 && r.played > 0 ? 'bg-amber-50/60' : ''}`}>
                  <td className="py-2.5 pl-2 font-semibold tabular-nums">{(r.played > 0 && MEDALS[i]) || i + 1}</td>
                  <td className="break-words py-2.5 pl-1 pr-1">
                    <PlayerLink id={r.id}>{fullName(r)}</PlayerLink>
                  </td>
                  <td className="text-center tabular-nums">{r.played}</td>
                  <td className="text-center font-bold text-green-800 tabular-nums">{r.wins}</td>
                  <td className="text-center tabular-nums">{r.draws}</td>
                  <td className="text-center tabular-nums">{r.losses}</td>
                  <td className="pr-1 text-center tabular-nums">{winRateText(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 px-1 text-xs text-gray-600 sm:grid-cols-5">
        {COLUMNS.map(([k, v]) => (
          <div key={k}>
            <dt className="inline font-bold">{k}:</dt> <dd className="inline">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="px-1 text-xs text-gray-500">Sıralama: galibiyet sayısı, ardından galibiyet yüzdesi. Hiç maç oynamamış oyuncular en sonda yer alır.</p>
    </>
  );
}
