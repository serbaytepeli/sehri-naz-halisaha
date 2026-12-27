import { correctMatchStats } from '@/app/actions';
import { Form } from '@/components/client';
import { StatsEntry } from '@/components/stats';
import { effectiveStat, locativeSuffix, outcomeText, perMatch, STAT_MAX, type AdminStatsRow, type OwnMatchStats } from '@/lib/stats';
import { formatDay, formatWeekday, fullName, TEAM_TEXT } from '@/lib/utils';

/** Kadro satırındaki etkin gol/asist. İstatistik girilmemişse yanıltıcı 0 yerine nötr "—". */
export function StatLine({ stats }: { stats: { goals: number; assists: number } | undefined }) {
  if (!stats) {
    return (
      <span className="shrink-0 text-sm text-gray-400" title="İstatistik girilmedi">
        <span aria-hidden="true">—</span>
        <span className="sr-only">İstatistik girilmedi</span>
      </span>
    );
  }
  return (
    <span className="shrink-0 whitespace-nowrap text-sm tabular-nums text-gray-700">
      <span aria-hidden="true">⚽ {stats.goals}</span>
      <span aria-hidden="true" className="ml-2">
        👟 {stats.assists}
      </span>
      <span className="sr-only">
        {stats.goals} gol, {stats.assists} asist
      </span>
    </span>
  );
}

/** Oyuncunun bir maçtaki istatistik girişi: tarih, takım ve sonuç başlığıyla. */
export function MyMatchStats({ row, heading = true }: { row: OwnMatchStats; heading?: boolean }) {
  return (
    <div className="space-y-3">
      {heading && (
        <div>
          <p className="font-semibold">
            {formatDay(row.match_date)} {formatWeekday(row.match_date)}
          </p>
          <p className="text-sm text-gray-600">
            {TEAM_TEXT[row.team]} · {outcomeText(row.team, row.result)}
          </p>
        </div>
      )}
      {!row.submitted && <p className="text-sm text-amber-800">Bu maç için henüz istatistik girmedin.</p>}
      <StatsEntry
        matchId={row.match_id}
        version={row.version}
        goals={row.goals}
        assists={row.assists}
        goalsLocked={row.goals_locked}
        assistsLocked={row.assists_locked}
      />
    </div>
  );
}

/** Oyuncu kartı: gol ve asist istatistikleri (beceri puanlarından tamamen ayrı; puanları etkilemez). */
export function GoalStats({ played, goals }: { played: number; goals: { goals: number; assists: number; submitted: number } }) {
  if (goals.submitted === 0) return <p className="text-sm text-gray-500">Henüz gol ve asist istatistiği girilmedi.</p>;
  const items: [string, string | number][] = [
    ['⚽ Toplam Gol', goals.goals],
    ['👟 Toplam Asist', goals.assists],
    ['🎯 Gol Katkısı', goals.goals + goals.assists],
    ['Maç Başına Gol', perMatch(goals.goals, played)],
    ['Maç Başına Asist', perMatch(goals.assists, played)],
  ];
  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {items.map(([label, value], i) => (
          <div key={label} className={`rounded-xl bg-surface px-3 py-2 ${i === 2 ? 'col-span-2 sm:col-span-1' : ''}`}>
            <dt className="text-xs text-gray-600">{label}</dt>
            <dd className="text-lg font-bold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {goals.submitted < played && (
        <p className="text-xs text-gray-500">
          {played} maçın {goals.submitted}
          {locativeSuffix(goals.submitted)} istatistik girildi. Ortalamalar oynanan tüm maçlara göre hesaplanır.
        </p>
      )}
    </div>
  );
}

/**
 * YALNIZCA ADMIN: tamamlanmış maçta oyuncu istatistikleri. Satır başına etkin değer; açınca oyuncunun değeri ve admin
 * düzeltmesi (boş = düzeltme yok, oyuncu düzenleyebilir; sayı = kilitli). Eksik istatistik admin tarafından girilebilir.
 */
export function AdminStats({ matchId, rows }: { matchId: number; rows: AdminStatsRow[] }) {
  const submitted = rows.filter((r) => effectiveStat(r.player_goals, r.admin_goals) !== null).length;
  return (
    <section id="istatistikler" className="scroll-mt-28 space-y-2" aria-labelledby="istatistik-baslik">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="istatistik-baslik" className="font-bold">
          Oyuncu İstatistikleri
        </h3>
        <span className="text-sm text-gray-600">
          İstatistik giren oyuncular: {submitted}/{rows.length}
        </span>
      </div>
      <p className="text-xs text-gray-500">
        Düzeltme girilen değer kartta ve sıralamalarda kullanılır ve oyuncu o değeri değiştiremez. Boş bırakılırsa oyuncunun girdiği değer geçerli olur.
      </p>
      <div className="grid grid-cols-[1fr_3rem_3rem] gap-x-2 border-b border-gray-200 px-2 pb-1 text-xs font-semibold text-gray-600">
        <span>Oyuncu</span>
        <span className="text-center">Gol</span>
        <span className="text-center">Asist</span>
      </div>
      <ul className="divide-y divide-gray-100">
        {rows.map((r) => (
          <AdminStatsRowView key={r.player_id} matchId={matchId} row={r} />
        ))}
      </ul>
    </section>
  );
}

function AdminStatsRowView({ matchId, row: r }: { matchId: number; row: AdminStatsRow }) {
  const g = effectiveStat(r.player_goals, r.admin_goals);
  const a = effectiveStat(r.player_assists, r.admin_assists);
  const missing = g === null; // kayıt yok veya sıfırlanmış
  const name = fullName(r);
  return (
    <li>
      <details className="group">
        <summary className="grid min-h-11 cursor-pointer list-none grid-cols-[1fr_3rem_3rem] items-center gap-x-2 rounded-lg px-2 py-1.5 hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-green-800">
          <span className="min-w-0 break-words">
            <span className={`mr-1.5 inline-block size-2.5 rounded-full ${r.team === 'BLUE' ? 'bg-blue-600' : 'bg-orange-600'}`} aria-hidden="true" />
            <span className="sr-only">{TEAM_TEXT[r.team]}: </span>
            {name}
            {(r.admin_goals !== null || r.admin_assists !== null) && <span className="ml-1 text-xs text-gray-500">(düzeltildi)</span>}
          </span>
          <span className="text-center tabular-nums">{g ?? '-'}</span>
          <span className="text-center tabular-nums">{a ?? '-'}</span>
        </summary>
        <div className="space-y-3 rounded-xl bg-surface p-3">
          <p className="text-sm text-gray-700">
            Oyuncunun girdiği: {missing || r.player_goals === null ? 'girilmedi' : `${r.player_goals} gol, ${r.player_assists} asist`}
          </p>
          <Form action={correctMatchStats} className="space-y-2">
            <input type="hidden" name="id" value={matchId} />
            <input type="hidden" name="player" value={r.player_id} />
            <input type="hidden" name="version" value={r.version} />
            {/* Satır ve form kalıcıdır (açık kalır, mesaj görünür); alanlar yalnızca sürüm değişince yeni değerlerle kurulur. */}
            <div key={r.version} className="grid grid-cols-2 gap-2">
              <OverrideInput label="Gol düzeltmesi" name="goals" value={r.admin_goals} playerName={name} />
              <OverrideInput label="Asist düzeltmesi" name="assists" value={r.admin_assists} playerName={name} />
            </div>
            <p className="text-xs text-gray-500">{missing ? 'Oyuncu adına girmek için iki değeri de yazın.' : 'Düzeltmeyi kaldırmak için alanı boşaltıp kaydedin.'}</p>
            <button className="btn w-full">Kaydet</button>
          </Form>
          <Form
            action={correctMatchStats}
            confirm={`${name} adlı oyuncunun bu maçtaki gol ve asist kaydı sıfırlanacak (girilmedi görünecek). Oyuncu tekrar girebilir. Emin misiniz?`}
          >
            <input type="hidden" name="id" value={matchId} />
            <input type="hidden" name="player" value={r.player_id} />
            <input type="hidden" name="version" value={r.version} />
            <input type="hidden" name="reset" value="1" />
            <button className="btn-light w-full" disabled={missing}>
              İstatistiği Sıfırla
            </button>
          </Form>
        </div>
      </details>
    </li>
  );
}

function OverrideInput({ label, name, value, playerName }: { label: string; name: string; value: number | null; playerName: string }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      <input
        name={name}
        type="number"
        inputMode="numeric"
        min={0}
        max={STAT_MAX}
        step={1}
        defaultValue={value ?? ''}
        placeholder="—"
        aria-label={`${playerName}: ${label}`}
        className="input text-center tabular-nums"
      />
    </label>
  );
}
