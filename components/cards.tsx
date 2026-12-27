import Link from 'next/link';
import {
  FOOT_TEXT,
  FORM_TEXT,
  initials,
  overallRating,
  POSITION_ICON,
  POSITION_TEXT,
  SKILL_TEXT,
  skillsFor,
  type FormLetter,
  type Position,
  type PublicCard,
  type SkillValues,
} from '@/lib/cards';
import { winRateText } from '@/lib/utils';

/* Oyuncu kartı bileşenleri (sunucu bileşenleri). Yalnızca herkese açık, etkin puanlar gösterilir: kalibrasyon
   bilgisi (asıl değer, admin değeri, kim/ne zaman) bu bileşenlere hiç verilmez. Tüm kartlar puandan bağımsız aynı görünür. */

/** Mevki etiketi: "🧤 Kaleci". */
export function PositionTag({ position, short }: { position: Position; short?: boolean }) {
  return (
    <span className="whitespace-nowrap">
      <span aria-hidden="true">{POSITION_ICON[position]}</span> {short ? '' : POSITION_TEXT[position]}
      {short && <span className="sr-only">{POSITION_TEXT[position]}</span>}
    </span>
  );
}

/** Oyuncu adı bağlantısı (kart sayfasına). */
export function PlayerLink({ id, children, className = '' }: { id: number; children: React.ReactNode; className?: string }) {
  return (
    <Link href={`/oyuncular/${id}`} className={`min-w-0 break-words underline-offset-2 hover:underline focus-visible:underline ${className}`}>
      {children}
    </Link>
  );
}

/** Baş harf avatarı (fotoğraf yok). */
export function Avatar({ first, last, size = 'md' }: { first: string; last: string; size?: 'sm' | 'md' | 'lg' }) {
  const cls = { sm: 'size-10 text-sm', md: 'size-12 text-base', lg: 'size-20 text-2xl' }[size];
  return (
    <span aria-hidden="true" className={`grid shrink-0 place-items-center rounded-full bg-gradient-to-br from-emerald-200 to-lime-100 font-black tracking-wide text-header ring-2 ring-white/70 ${cls}`}>
      {initials(first, last)}
    </span>
  );
}

/** Genel ortalama rozeti (aynı tasarım, puandan bağımsız renk). Eksik kartta gösterilmez. */
function Overall({ value }: { value: number }) {
  return (
    <div className="flex shrink-0 flex-col items-center rounded-2xl bg-white/10 px-3 py-2 ring-1 ring-white/25">
      <span className="text-4xl leading-none font-black tabular-nums sm:text-5xl">{value}</span>
      <span className="mt-1 text-[11px] font-semibold tracking-widest text-lime-200 uppercase">Genel</span>
    </div>
  );
}

/** Beceri çubukları (yatay). Yalnızca mevkiye ait beceriler; puan verilmemiş beceri "—". */
export function SkillBars({ position, values }: { position: Position; values: SkillValues }) {
  return (
    <ul className="space-y-2.5">
      {skillsFor(position).map((skill) => {
        const v = values[skill] ?? null;
        return (
          <li key={skill}>
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span className="font-medium text-gray-700">{SKILL_TEXT[skill]}</span>
              <span className="font-bold tabular-nums text-gray-900">{v ?? '—'}</span>
            </div>
            <div
              className="mt-1 h-2 overflow-hidden rounded-full bg-gray-100"
              role="meter"
              aria-label={SKILL_TEXT[skill]}
              aria-valuemin={1}
              aria-valuemax={10}
              aria-valuenow={v ?? undefined}
              aria-valuetext={v ? `${v} / 10` : 'Puan verilmedi'}
            >
              <div className="h-full rounded-full bg-gradient-to-r from-emerald-600 to-lime-500" style={{ width: `${(v ?? 0) * 10}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

const FORM_STYLE: Record<FormLetter, string> = {
  G: 'bg-emerald-600 text-white',
  B: 'bg-amber-400 text-amber-950',
  M: 'bg-gray-500 text-white',
};

/** Son 5 maç: renkli harf + ekran okuyucu metni. */
export function FormRow({ form }: { form: FormLetter[] }) {
  if (!form.length) return <p className="text-sm text-gray-500">Henüz sonuçlanmış maçı yok.</p>;
  return (
    <ol className="flex flex-wrap gap-1.5" aria-label="Son 5 maç, en yeniden eskiye">
      {form.map((f, i) => (
        <li key={i} title={FORM_TEXT[f]} className={`grid size-8 place-items-center rounded-lg text-sm font-bold ${FORM_STYLE[f]}`}>
          <span aria-hidden="true">{f}</span>
          <span className="sr-only">{FORM_TEXT[f]}</span>
        </li>
      ))}
    </ol>
  );
}

/** Kartın üst bölümü: ad, lakap, forma, mevkiler, ayak, genel ortalama. Önizlemede de kullanılır. */
export function CardHeader({ first, last, card }: { first: string; last: string; card: Omit<PublicCard, 'player_id' | 'completed'> | null }) {
  const overall = card ? overallRating(card.primary_position, card.skills) : null;
  const showOverall = overall !== null && !!card?.preferred_foot;
  return (
    <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-header via-emerald-900 to-emerald-700 p-4 text-white shadow-md">
      {/* Saha çizgileri (dekoratif) */}
      <svg aria-hidden="true" viewBox="0 0 200 120" className="pointer-events-none absolute inset-0 h-full w-full opacity-10" preserveAspectRatio="none">
        <rect x="6" y="6" width="188" height="108" fill="none" stroke="#fff" strokeWidth="1.5" />
        <line x1="100" y1="6" x2="100" y2="114" stroke="#fff" strokeWidth="1.5" />
        <circle cx="100" cy="60" r="18" fill="none" stroke="#fff" strokeWidth="1.5" />
      </svg>
      <div className="relative flex items-start gap-3">
        <Avatar first={first} last={last} size="lg" />
        <div className="min-w-0 flex-1">
          <h1 className="text-xl leading-tight font-extrabold break-words">
            {first} {last}
          </h1>
          {card?.nickname && <p className="mt-0.5 break-words text-lime-200">“{card.nickname}”</p>}
          {card?.jersey_number && (
            <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-white/15 px-2 py-0.5 text-sm font-bold tabular-nums">
              <span aria-hidden="true">#</span>
              <span className="sr-only">Forma numarası</span>
              {card.jersey_number}
            </p>
          )}
        </div>
        {showOverall && <Overall value={overall} />}
      </div>
      {card?.primary_position && (
        <dl className="relative mt-3 grid grid-cols-2 gap-2 text-sm">
          <div className="min-w-0 rounded-xl bg-white/10 px-2.5 py-1.5">
            <dt className="text-[11px] text-white/70">Mevki</dt>
            <dd className="font-semibold">
              <PositionTag position={card.primary_position} />
            </dd>
          </div>
          <div className="min-w-0 rounded-xl bg-white/10 px-2.5 py-1.5">
            <dt className="text-[11px] text-white/70">Ayak</dt>
            <dd className="font-semibold">{card.preferred_foot ? FOOT_TEXT[card.preferred_foot] : '—'}</dd>
          </div>
          {card.secondary_position && (
            <div className="col-span-2 min-w-0 rounded-xl bg-white/10 px-2.5 py-1.5">
              <dt className="text-[11px] text-white/70">Alternatif mevki</dt>
              <dd className="font-semibold">
                <PositionTag position={card.secondary_position} />
              </dd>
            </div>
          )}
        </dl>
      )}
    </div>
  );
}

/** İstatistikler (player_stats ile aynı kural). Maç yoksa sıfıra bölme olmadan "—". */
export function StatsGrid({ stats }: { stats: { played: number; wins: number; draws: number; losses: number } }) {
  const items: [string, string | number][] = [
    ['Oynadığı Maç', stats.played],
    ['Galibiyet', stats.wins],
    ['Beraberlik', stats.draws],
    ['Mağlubiyet', stats.losses],
    ['Galibiyet Oranı', stats.played ? winRateText({ id: 0, first_name: '', last_name: '', ...stats }) : '—'],
  ];
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
      {items.map(([label, value], i) => (
        <div key={label} className={`rounded-xl bg-surface px-3 py-2 ${i === 4 ? 'col-span-2 sm:col-span-1' : ''}`}>
          <dt className="text-xs text-gray-600">{label}</dt>
          <dd className="text-lg font-bold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Rehber/kadro satırındaki kısa bilgi: "🧤 Kaleci · #1". Kartı olmayan oyuncuda hiçbir şey yazılmaz. */
export function CardMeta({ position, jersey }: { position: string | null; jersey: number | null }) {
  const pos = position && position in POSITION_TEXT ? (position as Position) : null;
  if (!pos && !jersey) return null;
  return (
    <span className="text-sm text-gray-500">
      {pos && <PositionTag position={pos} />}
      {pos && jersey ? ' · ' : ''}
      {jersey ? <span className="tabular-nums">#{jersey}</span> : null}
    </span>
  );
}
