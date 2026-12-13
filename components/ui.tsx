import { RESULT_TEXT, STATUS_TEXT, type Result, type Status } from '@/lib/utils';

const STATUS_COLOR: Record<Status, string> = {
  SCHEDULED: 'bg-green-100 text-green-800',
  CANCELLED: 'bg-red-100 text-red-700',
  COMPLETED: 'bg-gray-200 text-gray-700',
};

export function StatusBadge({ status }: { status: Status }) {
  return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_COLOR[status]}`}>{STATUS_TEXT[status]}</span>;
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
