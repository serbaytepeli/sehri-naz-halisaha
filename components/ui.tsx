import Link from 'next/link';
import { formatDate, formatTime, RESULT_TEXT, STATUS_TEXT, type Result, type Status } from '@/lib/utils';

const STATUS_COLOR: Record<Status, string> = {
  SCHEDULED: 'bg-green-100 text-green-800',
  CANCELLED: 'bg-red-100 text-red-700',
  COMPLETED: 'bg-gray-200 text-gray-700',
};

export function StatusBadge({ status }: { status: Status }) {
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_COLOR[status]}`}>{STATUS_TEXT[status]}</span>;
}

export function ResultText({ result }: { result: Result }) {
  const color = { BLUE: 'text-blue-700', ORANGE: 'text-orange-600', DRAW: 'text-gray-700' }[result];
  return <span className={`font-semibold ${color}`}>{RESULT_TEXT[result]}</span>;
}

export function TeamList({ title, names, color }: { title: string; names: string[]; color: 'blue' | 'orange' | 'gray' }) {
  const style = {
    blue: 'border-blue-600 bg-blue-50 text-blue-800',
    orange: 'border-orange-500 bg-orange-50 text-orange-700',
    gray: 'border-gray-400 bg-white text-gray-700',
  }[color];
  return (
    <section className={`rounded-xl border-l-4 p-4 shadow-sm ${style}`}>
      <h2 className="mb-2 font-bold">
        {title} ({names.length})
      </h2>
      {names.length ? (
        <ol className="list-decimal space-y-1 pl-5 text-gray-900">
          {names.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-gray-500">Henüz oyuncu yok.</p>
      )}
    </section>
  );
}

/** Maç listesi kartı: tarih, saat ve sonuç ya da durum. */
export function MatchCard({ match: m, past }: { match: { id: number; match_date: string; status: Status; result: Result | null }; past?: boolean }) {
  return (
    <Link href={`/mac/${m.id}`} className="card flex items-center justify-between gap-2">
      <div>
        <p className="font-medium">
          {formatDate(m.match_date)} · {formatTime(m.match_date)}
        </p>
        <p className="text-sm">
          {m.result ? (
            <ResultText result={m.result} />
          ) : m.status === 'CANCELLED' ? (
            <span className="font-semibold text-red-600">İptal edildi</span>
          ) : past ? (
            <span className="text-gray-500">Sonuç bekleniyor</span>
          ) : (
            <span className="font-semibold text-green-800">Planlandı</span>
          )}
        </p>
      </div>
      <span className="text-sm text-green-800">Detay ›</span>
    </Link>
  );
}
