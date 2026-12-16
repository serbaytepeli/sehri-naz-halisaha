import Link from 'next/link';
import { MatchCard, StatusBadge } from '@/components/ui';
import { listMatches, teamCount } from '@/lib/queries';
import { requireViewer } from '@/lib/session';
import { formatDate, formatTime } from '@/lib/utils';

export default async function HomePage() {
  await requireViewer();
  const { next: upcoming, later, past } = await listMatches();

  return (
    <>
      <section className="card space-y-3">
        <h1 className="text-lg font-bold">Gelecek Maç</h1>
        {!upcoming ? (
          <p className="text-gray-500">Henüz planlanmış bir maç yok.</p>
        ) : upcoming.status === 'CANCELLED' ? (
          <>
            <p className="rounded-lg bg-red-600 p-4 text-center text-lg font-bold text-white">Bu haftaki maç iptal edildi</p>
            <div className="flex items-center justify-between gap-2 text-gray-600">
              <span>
                {formatDate(upcoming.match_date)} · {formatTime(upcoming.match_date)}
              </span>
              <StatusBadge status={upcoming.status} />
            </div>
            <Link href={`/mac/${upcoming.id}`} className="btn-light block">
              Maç Detayı
            </Link>
          </>
        ) : (
          <>
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-lg font-semibold">{formatDate(upcoming.match_date)}</p>
                <p className="text-3xl font-bold text-green-800">{formatTime(upcoming.match_date)}</p>
              </div>
              <StatusBadge status={upcoming.status} />
            </div>
            <p className="rounded-lg bg-green-50 p-2 text-center font-semibold text-green-800">Maç oynanacak ✅</p>
            <div className="grid grid-cols-3 gap-2 text-center text-sm">
              <div className="rounded-lg bg-blue-50 p-2 text-blue-800">
                <b className="block text-xl">{teamCount(upcoming, 'BLUE')}/7</b>Mavi
              </div>
              <div className="rounded-lg bg-orange-50 p-2 text-orange-700">
                <b className="block text-xl">{teamCount(upcoming, 'ORANGE')}/7</b>Turuncu
              </div>
              <div className="rounded-lg bg-gray-100 p-2 text-gray-700">
                <b className="block text-xl">{teamCount(upcoming, 'SUBSTITUTE')}</b>Yedek
              </div>
            </div>
            <Link href={`/mac/${upcoming.id}`} className="btn block">
              Takımları Gör
            </Link>
          </>
        )}
      </section>

      {later.length > 0 && (
        <section className="space-y-2">
          <h2 className="px-1 text-lg font-bold">Sonraki Maçlar</h2>
          {later.map((m) => (
            <MatchCard key={m.id} match={m} />
          ))}
        </section>
      )}

      <section className="space-y-2">
        <h2 className="px-1 text-lg font-bold">Geçmiş Maçlar</h2>
        {past.length === 0 && <p className="card text-gray-500">Henüz geçmiş maç yok.</p>}
        {past.map((m) => (
          <MatchCard key={m.id} match={m} past />
        ))}
      </section>
    </>
  );
}
