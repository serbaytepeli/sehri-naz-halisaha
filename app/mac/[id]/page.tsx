import { notFound } from 'next/navigation';
import { ResultText, StatusBadge, TeamList } from '@/components/ui';
import { getMatch, teamNames } from '@/lib/queries';
import { requireViewer } from '@/lib/session';
import { formatDate, formatTime } from '@/lib/utils';

export default async function MatchPage({ params }: PageProps<'/mac/[id]'>) {
  await requireViewer();
  const match = await getMatch(Number((await params).id));
  if (!match) notFound();
  const rows = match.match_players;

  return (
    <>
      <section className="card space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold">{formatDate(match.match_date)}</h1>
            <p className="text-gray-600">Saat {formatTime(match.match_date)}</p>
          </div>
          <StatusBadge status={match.status} />
        </div>
        {match.result && (
          <p className="text-lg">
            <ResultText result={match.result} />
          </p>
        )}
        {match.status === 'CANCELLED' && <p className="font-semibold text-red-600">Bu maç iptal edildi.</p>}
      </section>
      <TeamList title="Mavi Takım" names={teamNames(rows, 'BLUE')} color="blue" />
      <TeamList title="Turuncu Takım" names={teamNames(rows, 'ORANGE')} color="orange" />
      <TeamList title="Yedekler" names={teamNames(rows, 'SUBSTITUTE')} color="gray" />
    </>
  );
}
