import Link from 'next/link';
import type { ReactNode } from 'react';
import { CardMeta } from '@/components/cards';
import { StatLine } from '@/components/match-stats';
import { formatDay, formatTime, formatWeekday, RESULT_TEXT, STATUS_TEXT, type Result, type RosterPlayer, type Status } from '@/lib/utils';

/* ---------- İkonlar (satır içi SVG, harici bağımlılık yok) ---------- */

function Svg({ children, className = 'size-5' }: { children: ReactNode; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      {children}
    </svg>
  );
}

export const BallIcon = ({ className }: { className?: string }) => (
  <Svg className={className}>
    <circle cx="12" cy="12" r="9" />
    <path d="m12 7 3.5 2.5-1.3 4H9.8l-1.3-4z" />
    <path d="M12 3v4m3.5 2.5 5-1.5m-6.3 5.5 2.8 4m-7.2-4-2.8 4m1.5-8-5-1.5" />
  </Svg>
);

export const TrophyIcon = ({ className }: { className?: string }) => (
  <Svg className={className}>
    <path d="M8 21h8m-4-4v4M7 4h10v5a5 5 0 0 1-10 0z" />
    <path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3" />
  </Svg>
);

export const UserIcon = ({ className }: { className?: string }) => (
  <Svg className={className}>
    <circle cx="12" cy="8" r="4" />
    <path d="M4 21a8 8 0 0 1 16 0" />
  </Svg>
);

export const UsersIcon = ({ className }: { className?: string }) => (
  <Svg className={className}>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7m2.5 8.5a6.5 6.5 0 0 0-3-5.5" />
  </Svg>
);

export const SettingsIcon = ({ className }: { className?: string }) => (
  <Svg className={className}>
    <path d="M4 6h9m4 0h3M4 12h3m4 0h9M4 18h11m4 0h1" />
    <circle cx="15" cy="6" r="2" />
    <circle cx="9" cy="12" r="2" />
    <circle cx="17" cy="18" r="2" />
  </Svg>
);

const ChevronIcon = () => (
  <Svg className="size-5 shrink-0 text-gray-400">
    <path d="m9 6 6 6-6 6" />
  </Svg>
);

const JERSEY = 'M8 2 3 5l2 5 3-1v12h8V9l3 1 2-5-5-3a4 4 0 0 1-8 0z';

export function Jersey({ color, className = 'size-6' }: { color: 'blue' | 'orange' | 'gray'; className?: string }) {
  const fill = { blue: '#2563eb', orange: '#ea580c', gray: '#6b7280' }[color];
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path d={JERSEY} fill={fill} stroke="#fff" strokeWidth="1" strokeLinejoin="round" />
    </svg>
  );
}

/** Sade halısaha çizimi: solda mavi, sağda turuncu forma. */
export function Pitch() {
  return (
    <svg viewBox="0 0 320 130" className="h-auto w-full rounded-xl" aria-hidden="true">
      <rect width="320" height="130" fill="#166534" />
      {[0, 2, 4, 6].map((i) => (
        <rect key={i} x={i * 40} width="40" height="130" fill="#15803d" />
      ))}
      <g fill="none" stroke="#fff" strokeOpacity=".75" strokeWidth="2">
        <rect x="8" y="8" width="304" height="114" rx="2" />
        <path d="M160 8v114" />
        <circle cx="160" cy="65" r="20" />
        <rect x="8" y="37" width="34" height="56" />
        <rect x="278" y="37" width="34" height="56" />
      </g>
      <circle cx="160" cy="65" r="3" fill="#fff" />
      <path d={JERSEY} transform="translate(66 37) scale(2.4)" fill="#2563eb" stroke="#fff" strokeWidth=".6" strokeLinejoin="round" />
      <path d={JERSEY} transform="translate(196 37) scale(2.4)" fill="#ea580c" stroke="#fff" strokeWidth=".6" strokeLinejoin="round" />
    </svg>
  );
}

/* ---------- Durum ve sonuç ---------- */

const STATUS_COLOR: Record<Status, string> = {
  SCHEDULED: 'bg-green-100 text-green-800',
  CANCELLED: 'bg-red-100 text-red-700',
  COMPLETED: 'bg-gray-200 text-gray-700',
};

export function StatusBadge({ status }: { status: Status }) {
  return <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_COLOR[status]}`}>{STATUS_TEXT[status]}</span>;
}

const RESULT_COLOR: Record<Result, string> = { BLUE: 'text-blue-700', ORANGE: 'text-orange-700', DRAW: 'text-gray-700' };

export function ResultText({ result }: { result: Result }) {
  return <span className={`font-semibold ${RESULT_COLOR[result]}`}>{RESULT_TEXT[result]}</span>;
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="card text-center">
      <BallIcon className="mx-auto mb-2 size-8 text-gray-300" />
      <p className="font-semibold text-gray-700">{title}</p>
      {children && <p className="mt-1 text-sm text-gray-500">{children}</p>}
    </div>
  );
}

/* ---------- Takım listesi ---------- */

const TEAM_STYLE = {
  blue: { box: 'border-blue-600', head: 'bg-blue-600 text-white' },
  orange: { box: 'border-orange-600', head: 'bg-orange-600 text-white' },
  gray: { box: 'border-gray-300', head: 'bg-gray-100 text-gray-800' },
  red: { box: 'border-red-200', head: 'bg-red-50 text-red-800' },
};

/**
 * Takım listesi: oyuncu adı kart sayfasına bağlanır; kartı varsa mevki simgesi ve forma numarası yazılır (yer tutucu yok).
 * stats verilirse (yalnızca tamamlanmış maçta) her oyuncunun etkin gol/asisti; girilmemişse nötr "—".
 */
export function TeamList({
  title,
  players,
  color,
  max,
  stats,
}: {
  title: string;
  players: RosterPlayer[];
  color: 'blue' | 'orange' | 'gray' | 'red';
  max?: number;
  stats?: Map<number, { goals: number; assists: number }>;
}) {
  const style = TEAM_STYLE[color];
  return (
    <section className={`overflow-hidden rounded-2xl border-2 bg-white shadow-sm ${style.box}`}>
      <h2 className={`flex items-center justify-between gap-2 px-4 py-2.5 font-bold ${style.head}`}>
        <span className="flex items-center gap-2">
          {color !== 'red' && <Jersey color={color} className="size-5" />}
          {title}
        </span>
        <span className="text-sm font-semibold tabular-nums">{max ? `${players.length}/${max}` : players.length}</span>
      </h2>
      {players.length ? (
        <ol className="divide-y divide-gray-100">
          {players.map((p, i) => (
            <li key={p.id} className="flex items-center gap-3 px-4 py-2.5">
              <span className="w-5 shrink-0 text-right text-sm tabular-nums text-gray-400">{i + 1}</span>
              <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
                <Link href={`/oyuncular/${p.id}`} className="min-w-0 break-words underline-offset-2 hover:underline">
                  {p.name}
                </Link>
                <CardMeta position={p.position} jersey={p.jersey} />
              </span>
              {stats && <StatLine stats={stats.get(p.id)} />}
            </li>
          ))}
        </ol>
      ) : (
        <p className="px-4 py-4 text-sm text-gray-500">{color === 'gray' ? 'Yedek oyuncu yok.' : 'Bu takıma henüz oyuncu eklenmedi.'}</p>
      )}
    </section>
  );
}

/* ---------- Maç kartı ---------- */

/** Maç listesi kartı: tarih, saat, durum ve sonuç. Kartın tamamı tıklanabilir. */
export function MatchCard({ match: m, past }: { match: { id: number; match_date: string; status: Status; result: Result | null }; past?: boolean }) {
  const [day, month] = formatDay(m.match_date).split(' ');
  return (
    <Link href={`/mac/${m.id}`} className="card-link flex items-center gap-3">
      <span className="flex w-14 shrink-0 flex-col items-center rounded-xl bg-surface py-1.5 text-green-800">
        <span className="text-xl font-bold leading-none tabular-nums">{day}</span>
        <span className="text-xs font-medium">{month}</span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-gray-600">
          {formatWeekday(m.match_date)} · {formatTime(m.match_date)}
        </span>
        <span className="mt-0.5 block text-sm">
          {m.result ? (
            <ResultText result={m.result} />
          ) : m.status === 'SCHEDULED' && past ? (
            <span className="text-gray-500">Sonuç bekleniyor</span>
          ) : (
            <StatusBadge status={m.status} />
          )}
        </span>
      </span>
      <ChevronIcon />
    </Link>
  );
}
