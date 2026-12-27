import Link from 'next/link';
import { PlayerLink } from '@/components/cards';
import { EmptyState } from '@/components/ui';
import { db, must } from '@/lib/db';
import { fullName, rankPlayers, winRateText, type StatRow } from '@/lib/utils';
import { listGoalStats } from '@/lib/queries';
import { requireViewer } from '@/lib/session';
import { perMatch, rankBy } from '@/lib/stats';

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

const TABS = [
  ['genel', '🏆 Genel Klasman', '/liderlik'],
  ['gol', '⚽ Gol Krallığı', '/liderlik?tab=gol'],
  ['asist', '👟 Asist Krallığı', '/liderlik?tab=asist'],
] as const;
type Tab = (typeof TABS)[number][0];

/** Liderlik: üç sekme (adres çubuğunda ?tab=gol / ?tab=asist). Varsayılan Genel Klasman (önceki tablo, değişmedi). */
export default async function LeaderboardPage({ searchParams }: PageProps<'/liderlik'>) {
  await requireViewer();
  const raw = (await searchParams).tab;
  const tab: Tab = raw === 'gol' || raw === 'asist' ? raw : 'genel';
  return (
    <>
      <h1 className="section-title text-xl">Liderlik Tablosu</h1>
      <nav aria-label="Liderlik sekmeleri" className="grid grid-cols-3 gap-1 rounded-2xl bg-white p-1 shadow-sm ring-1 ring-gray-200">
        {TABS.map(([key, label, href]) => (
          <Link
            key={key}
            href={href}
            aria-current={tab === key ? 'page' : undefined}
            className={`flex min-h-11 items-center justify-center rounded-xl px-1 text-center text-xs font-semibold leading-tight min-[360px]:text-sm ${
              tab === key ? 'bg-header text-white' : 'text-gray-700 hover:bg-gray-100'
            } focus-visible:outline-2 focus-visible:outline-green-800`}
          >
            {label}
          </Link>
        ))}
      </nav>
      {tab === 'genel' ? <General /> : <Scorers kind={tab === 'gol' ? 'goals' : 'assists'} />}
    </>
  );
}

async function General() {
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

const KIND = {
  goals: { title: 'Gol', avg: 'Gol ortalaması (maç başına)', empty: 'Henüz gol istatistiği bulunmuyor.', unit: 'gol' },
  assists: { title: 'Asist', avg: 'Asist ortalaması (maç başına)', empty: 'Henüz asist istatistiği bulunmuyor.', unit: 'asist' },
} as const;

/**
 * Gol / asist krallığı: tüm zamanlar, yalnızca uygun maçlardaki (tamamlanmış, Mavi/Turuncu) ETKİN değerler.
 * Yalnızca toplamı en az 1 olan oyuncular. Eşit toplam = aynı sıra (1, 2, 2, 4). Maç = Genel Klasman ile aynı (player_stats).
 * Ortalama = toplam / oynanan tüm maçlar (istatistik girilmemiş maçlar dahil). Tek sorgu.
 */
async function Scorers({ kind }: { kind: 'goals' | 'assists' }) {
  const rows = rankBy(await listGoalStats(), kind);
  const k = KIND[kind];
  const missing = rows.some((r) => r.submitted < r.played); // listelenen oyuncularda eksik maç var mı
  if (rows.length === 0) return <EmptyState title={k.empty}>Oyuncular tamamlanan maçlar için Hesabım sayfasından istatistik girebilir.</EmptyState>;
  return (
    <>
      <section className="card overflow-hidden p-0">
        <table className="w-full table-fixed text-[13px] sm:text-sm">
          <caption className="sr-only">{kind === 'goals' ? 'Gol Krallığı' : 'Asist Krallığı'}</caption>
          <thead className="bg-header text-white">
            <tr>
              <th scope="col" className="w-9 py-2 pl-2 text-left sm:w-12">
                Sıra
              </th>
              <th scope="col" className="py-2 pl-1 text-left">
                Oyuncu
              </th>
              <th scope="col" className="w-9 py-2 text-center sm:w-12">
                Maç
              </th>
              <th scope="col" className="w-10 py-2 text-center sm:w-12">
                {k.title}
              </th>
              <th scope="col" className="w-11 py-2 pr-2 text-center sm:w-14">
                <abbr title={k.avg} className="no-underline">
                  Ort.
                </abbr>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={`border-t border-gray-100 ${r.rank <= 3 ? 'bg-amber-50/60' : ''}`}>
                <td className="py-2.5 pl-2 font-semibold tabular-nums">
                  {r.rank <= 3 ? (
                    <span role="img" aria-label={`${r.rank}. sıra`}>
                      {MEDALS[r.rank - 1]}
                    </span>
                  ) : (
                    r.rank
                  )}
                </td>
                <td className="break-words py-2.5 pl-1 pr-1">
                  <PlayerLink id={r.id}>{fullName(r)}</PlayerLink>
                </td>
                <td className="text-center tabular-nums">{r.played}</td>
                <td className="text-center font-bold text-green-800 tabular-nums">{r[kind]}</td>
                <td className="pr-2 text-center tabular-nums">{perMatch(r[kind], r.played)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <p className="px-1 text-xs text-gray-500">
        Sıralama: toplam {k.unit} sayısı; eşit toplamdaki oyuncular aynı sırayı paylaşır. Ort.: toplam {k.unit} / oynanan maç.
        {missing && ' Toplamlar girilen istatistiklere göre hesaplanır; ortalamalar istatistik girilmemiş maçlar dahil oynanan tüm maçlara göre hesaplanır.'}
      </p>
    </>
  );
}
