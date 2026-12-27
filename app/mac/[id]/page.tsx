import Link from 'next/link';
import { notFound } from 'next/navigation';
import { setAttendance } from '@/app/actions';
import { Form } from '@/components/client';
import { MyMatchStats } from '@/components/match-stats';
import { ResultText, StatusBadge, TeamList } from '@/components/ui';
import { getMatch, getMatchStats, getOwnMatchStats } from '@/lib/queries';
import { requireViewer } from '@/lib/session';
import { formatDay, formatTime, formatWeekday, hasStarted, TEAM_TEXT, teamPlayers, type Team } from '@/lib/utils';

export default async function MatchPage({ params }: PageProps<'/mac/[id]'>) {
  const { playerId } = await requireViewer();
  const match = await getMatch(Number((await params).id));
  if (!match) notFound();
  const rows = match.match_players;
  const mine = rows.find((r) => r.player_id === playerId)?.team;
  // Buton yalnızca değiştirilebilir durumda gösterilir; asıl kontrol veritabanındadır (set_attendance).
  const editable = match.status === 'SCHEDULED' && !hasStarted(match.match_date);
  // Gol/asist yalnızca tamamlanmış (sonucu girilmiş) maçta. Oyuncunun kendi girişi: yalnızca Mavi/Turuncu oynadıysa.
  const completed = match.status === 'COMPLETED' && match.result !== null;
  const [stats, own] = completed
    ? await Promise.all([getMatchStats(match.id), playerId && (mine === 'BLUE' || mine === 'ORANGE') ? getOwnMatchStats(playerId, match.id) : []])
    : [undefined, []];
  const active = rows.filter((r) => r.team === 'BLUE' || r.team === 'ORANGE').length;

  return (
    <>
      <Link href="/" className="inline-flex min-h-11 items-center px-1 text-sm font-medium text-green-800 hover:underline">
        ‹ Maçlar
      </Link>
      <section className="card space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h1 className="text-xl font-bold">{formatDay(match.match_date)}</h1>
            <p className="text-gray-600">
              {formatWeekday(match.match_date)} · Saat {formatTime(match.match_date)}
            </p>
          </div>
          <StatusBadge status={match.status} />
        </div>
        {match.result && (
          <p className="rounded-xl bg-surface px-3 py-2 text-lg">
            <ResultText result={match.result} />
          </p>
        )}
        {match.status === 'CANCELLED' && <p className="rounded-xl bg-red-50 px-3 py-2 font-semibold text-red-700">Bu maç iptal edildi.</p>}
      </section>
      {mine && <Attendance matchId={match.id} version={match.roster_version} team={mine} editable={editable} />}
      {own[0] && (
        <section id="istatistiklerim" className="card scroll-mt-28 space-y-3" aria-labelledby="istatistiklerim-baslik">
          <h2 id="istatistiklerim-baslik" className="text-lg font-bold">
            Maç İstatistiklerim
          </h2>
          <MyMatchStats row={own[0]} />
        </section>
      )}
      {stats && (
        <p className="px-1 text-sm text-gray-600">
          İstatistik giren oyuncular: {stats.size}/{active}
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <TeamList title="Mavi Takım" players={teamPlayers(rows, 'BLUE')} color="blue" max={7} stats={stats} />
        <TeamList title="Turuncu Takım" players={teamPlayers(rows, 'ORANGE')} color="orange" max={7} stats={stats} />
      </div>
      <TeamList title="Yedekler" players={teamPlayers(rows, 'SUBSTITUTE')} color="gray" />
      {teamPlayers(rows, 'UNAVAILABLE').length > 0 && <TeamList title="Gelemeyecekler" players={teamPlayers(rows, 'UNAVAILABLE')} color="red" />}
    </>
  );
}

const MINE_STYLE: Record<Team, string> = {
  BLUE: 'bg-blue-600 text-white',
  ORANGE: 'bg-orange-600 text-white',
  SUBSTITUTE: 'bg-gray-700 text-white',
  UNAVAILABLE: 'bg-red-100 text-red-800',
};

/** Oyuncunun bu maçtaki durumu ve katılım bildirimi. */
function Attendance({ matchId, version, team, editable }: { matchId: number; version: number; team: Team; editable: boolean }) {
  const away = team === 'UNAVAILABLE';
  return (
    <section className="card space-y-3" aria-labelledby="durumum">
      <p className="flex flex-wrap items-center justify-between gap-2">
        <span id="durumum" className="font-semibold">
          Bu maçtaki durumun
        </span>
        <span className={`rounded-full px-3 py-1 text-sm font-bold ${MINE_STYLE[team]}`}>{TEAM_TEXT[team]}</span>
      </p>
      {editable ? (
        <Form
          action={setAttendance}
          confirm={away ? 'Bu maça tekrar katılabileceğini bildirmek istediğine emin misin? Yedek listesine ekleneceksin.' : 'Bu maça katılamayacağını bildirmek istediğine emin misin?'}
          className="space-y-2"
          // Paylaşım yalnızca "gelemeyeceğim" bildirimi kayıtlıyken ve kadro o andan beri değişmemişken görünür.
          share="WhatsApp'ta Paylaş"
          shareKey={away ? String(version) : undefined}
        >
          <input type="hidden" name="id" value={matchId} />
          <input type="hidden" name="available" value={away ? '1' : '0'} />
          {away ? (
            <button className="btn w-full">Tekrar katılabilirim</button>
          ) : (
            <button className="btn w-full bg-red-700 hover:bg-red-800">Bu maça gelemeyeceğim</button>
          )}
        </Form>
      ) : (
        <p className="text-sm text-gray-500">Bu maç için katılım durumu artık değiştirilemez.</p>
      )}
    </section>
  );
}
