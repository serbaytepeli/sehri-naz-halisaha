import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ResultText, StatusBadge, TeamList } from '@/components/ui';
import { getMatch, teamNames } from '@/lib/queries';
import { requireViewer } from '@/lib/session';
import { formatDay, formatTime, formatWeekday } from '@/lib/utils';

export default async function MatchPage({ params }: PageProps<'/mac/[id]'>) {
  await requireViewer();
  const match = await getMatch(Number((await params).id));
  if (!match) notFound();
  const rows = match.match_players;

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
      <div className="grid gap-4 sm:grid-cols-2">
        <TeamList title="Mavi Takım" names={teamNames(rows, 'BLUE')} color="blue" max={7} />
        <TeamList title="Turuncu Takım" names={teamNames(rows, 'ORANGE')} color="orange" max={7} />
      </div>
      <TeamList title="Yedekler" names={teamNames(rows, 'SUBSTITUTE')} color="gray" />
    </>
  );
}
