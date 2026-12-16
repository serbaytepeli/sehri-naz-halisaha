import { db, must } from '@/lib/db';
import { fullName } from '@/lib/queries';
import { requireViewer } from '@/lib/session';
import { rankPlayers, winRate, type StatRow } from '@/lib/utils';

const MEDALS = ['🥇', '🥈', '🥉'];
const pct = (r: StatRow) => `%${Math.round(winRate(r))}`;

export default async function LeaderboardPage() {
  await requireViewer();
  const [stats, completed] = await Promise.all([
    db().from('player_stats').select('id, first_name, last_name, played, wins, draws, losses'),
    db().from('matches').select('id', { count: 'exact', head: true }).eq('status', 'COMPLETED'),
  ]);
  const rows = rankPlayers(must(stats));
  must(completed);
  // Kürsü: 2. - 1. - 3. sırasıyla
  const podium = [1, 0, 2].map((i) => rows[i]).filter((r) => r && r.played > 0);

  return (
    <>
      <h1 className="px-1 text-xl font-bold">Liderlik Tablosu</h1>
      <div className="grid grid-cols-2 gap-2 text-center">
        <div className="card">
          <b className="block text-2xl text-green-800">{rows.length}</b>
          <span className="text-sm text-gray-600">Kayıtlı oyuncu</span>
        </div>
        <div className="card">
          <b className="block text-2xl text-green-800">{completed.count ?? 0}</b>
          <span className="text-sm text-gray-600">Tamamlanan maç</span>
        </div>
      </div>

      {podium.length > 0 && (
        <section className="card flex items-end justify-center gap-2">
          {podium.map((r) => {
            const rank = rows.indexOf(r);
            const height = ['h-24', 'h-16', 'h-12'][rank];
            return (
              <div key={r.id} className="flex w-1/3 flex-col items-center text-center">
                <span className="text-3xl">{MEDALS[rank]}</span>
                <span className="text-sm font-semibold leading-tight">{fullName(r)}</span>
                <span className="text-xs text-gray-600">{r.wins} galibiyet</span>
                <div className={`mt-1 w-full rounded-t-lg ${rank === 0 ? 'bg-amber-400' : 'bg-green-800/80'} ${height}`} />
              </div>
            );
          })}
        </section>
      )}

      <section className="card overflow-x-auto p-0">
        {rows.length === 0 ? (
          <p className="p-4 text-gray-500">Henüz kayıtlı oyuncu yok.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-green-800 text-white">
              <tr>
                <th className="p-2 text-left">#</th>
                <th className="p-2 text-left">Oyuncu</th>
                <th className="p-2" title="Oynanan maç">O</th>
                <th className="p-2" title="Galibiyet">G</th>
                <th className="p-2" title="Beraberlik">B</th>
                <th className="p-2" title="Mağlubiyet">M</th>
                <th className="p-2" title="Galibiyet yüzdesi">%</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id} className={`border-t border-gray-100 ${i === 0 ? 'bg-amber-50' : ''}`}>
                  <td className="p-2 font-semibold">{(r.played > 0 && MEDALS[i]) || i + 1}</td>
                  <td className="p-2">{fullName(r)}</td>
                  <td className="p-2 text-center">{r.played}</td>
                  <td className="p-2 text-center font-bold text-green-800">{r.wins}</td>
                  <td className="p-2 text-center">{r.draws}</td>
                  <td className="p-2 text-center">{r.losses}</td>
                  <td className="p-2 text-center">{pct(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <p className="px-1 text-xs text-gray-500">O: Oynanan · G: Galibiyet · B: Beraberlik · M: Mağlubiyet · %: Galibiyet yüzdesi</p>
    </>
  );
}
