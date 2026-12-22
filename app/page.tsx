import Link from 'next/link';
import { EmptyState, Jersey, MatchCard, Pitch, StatusBadge } from '@/components/ui';
import { listMatches, type MatchRow } from '@/lib/queries';
import { requireViewer } from '@/lib/session';
import { formatDay, formatTime, formatWeekday, teamCount } from '@/lib/utils';

export default async function HomePage() {
  await requireViewer();
  const { next, later, past } = await listMatches();

  return (
    <>
      {next ? <Hero match={next} /> : <EmptyState title="Henüz planlanmış bir maç yok.">Yeni maç oluşturulduğunda burada görünecek.</EmptyState>}

      {later.length > 0 && (
        <section className="space-y-2">
          <h2 className="section-title">Sonraki Maçlar</h2>
          {later.map((m) => (
            <MatchCard key={m.id} match={m} />
          ))}
        </section>
      )}

      <section className="space-y-2">
        <h2 className="section-title">Geçmiş Maçlar</h2>
        {past.length === 0 ? (
          <EmptyState title="Henüz geçmiş maç yok.">Oynanan ve iptal edilen maçlar burada listelenir.</EmptyState>
        ) : (
          past.map((m) => <MatchCard key={m.id} match={m} past />)
        )}
      </section>
    </>
  );
}

function Hero({ match }: { match: MatchRow }) {
  const cancelled = match.status === 'CANCELLED';
  return (
    <section className="card space-y-4 p-5" aria-labelledby="hero-title">
      <div className="flex items-center justify-between gap-2">
        <p id="hero-title" className="text-xs font-bold tracking-widest text-green-800">
          YAKLAŞAN MAÇ
        </p>
        <StatusBadge status={match.status} />
      </div>

      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div>
          <p className="text-2xl font-bold leading-tight">{formatDay(match.match_date)}</p>
          <p className="text-gray-600">{formatWeekday(match.match_date)}</p>
        </div>
        <p className="text-4xl font-extrabold leading-none text-green-800 tabular-nums">{formatTime(match.match_date)}</p>
      </div>

      {cancelled ? (
        <p className="rounded-xl bg-red-600 p-4 text-center text-lg font-bold text-white">Bu haftaki maç iptal edildi</p>
      ) : (
        <>
          <p className="rounded-xl bg-green-50 px-3 py-2 text-center font-semibold text-green-800">Maç oynanacak ✓</p>
          <Pitch />
          <div className="grid grid-cols-3 gap-2 text-center text-sm">
            <TeamCount color="blue" label="Mavi" value={`${teamCount(match, 'BLUE')}/7`} />
            <TeamCount color="gray" label="Yedek" value={String(teamCount(match, 'SUBSTITUTE'))} />
            <TeamCount color="orange" label="Turuncu" value={`${teamCount(match, 'ORANGE')}/7`} />
          </div>
        </>
      )}

      <Link href={`/mac/${match.id}`} className="btn w-full">
        Maç detayları
      </Link>
    </section>
  );
}

function TeamCount({ color, label, value }: { color: 'blue' | 'orange' | 'gray'; label: string; value: string }) {
  const style = { blue: 'bg-blue-50 text-blue-800', orange: 'bg-orange-50 text-orange-800', gray: 'bg-gray-100 text-gray-700' }[color];
  return (
    <div className={`flex flex-col items-center rounded-xl px-1 py-2 ${style}`}>
      <Jersey color={color} className="size-5" />
      <b className="text-lg tabular-nums">{value}</b>
      <span>{label}</span>
    </div>
  );
}
