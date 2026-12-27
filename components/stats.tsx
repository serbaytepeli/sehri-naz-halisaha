'use client';

import { useState, type ReactNode } from 'react';
import { saveMatchStats } from '@/app/actions';
import { Form } from '@/components/client';
import { parseStat, STAT_ERROR, STAT_MAX } from '@/lib/stats';

type Props = {
  matchId: number;
  version: number;
  goals: number | null;
  assists: number | null;
  goalsLocked: boolean;
  assistsLocked: boolean;
};

/**
 * Oyuncunun maç istatistiği girişi: büyük + / − düğmeleri ve doğrudan sayı girişi. Değer 0'ın altına ve üst sınırın
 * üstüne çıkamaz; geçersiz giriş istemcide de reddedilir (asıl kontrol sunucuda). Admin düzeltmesi olan alan salt okunur
 * ve açıklamasız görünür. Kayıt sırasında form kilitlenir (çift gönderim yok). Sürüm değişince form yeni değerlerle açılır.
 */
export function StatsEntry(props: Props) {
  // Form (ve başarı mesajı) kalıcıdır; yalnızca alanlar sürüm değişince yeni değerlerle yeniden kurulur.
  return (
    <Form action={saveMatchStats} className="space-y-3">
      <input type="hidden" name="match" value={props.matchId} />
      <input type="hidden" name="version" value={props.version} />
      <StatsFields key={props.version} {...props} />
    </Form>
  );
}

function StatsFields({ matchId, goals, assists, goalsLocked, assistsLocked }: Props) {
  const [g, setG] = useState(String(goals ?? 0));
  const [a, setA] = useState(String(assists ?? 0));
  const valid = parseStat(g) !== null && parseStat(a) !== null;
  return (
    <>
      <div className="grid gap-3 min-[400px]:grid-cols-2">
        <Stepper id={`gol-${matchId}`} name="goals" label="⚽ Gol Sayım" value={g} onChange={setG} locked={goalsLocked} />
        <Stepper id={`asist-${matchId}`} name="assists" label="👟 Asist Sayım" value={a} onChange={setA} locked={assistsLocked} />
      </div>
      {!valid && (
        <p className="text-sm font-medium text-red-600" role="alert">
          {STAT_ERROR}
        </p>
      )}
      {!(goalsLocked && assistsLocked) && (
        <button className="btn w-full" disabled={!valid}>
          İstatistiklerimi Kaydet
        </button>
      )}
    </>
  );
}

const STEP =
  'flex size-12 shrink-0 items-center justify-center rounded-xl bg-surface text-2xl font-bold text-green-800 ring-1 ring-gray-200 hover:bg-green-50 focus-visible:outline-2 focus-visible:outline-green-800 disabled:cursor-not-allowed disabled:opacity-40';

function Stepper({ id, name, label, value, onChange, locked }: { id: string; name: string; label: string; value: string; onChange: (v: string) => void; locked: boolean }) {
  const n = parseStat(value);
  if (locked) {
    return (
      <div className="rounded-xl border border-gray-200 p-3">
        <p className="text-sm font-semibold">{label}</p>
        <input type="hidden" name={name} value={value} />
        <p className="mt-1 text-center text-3xl font-bold tabular-nums text-gray-700">{value}</p>
      </div>
    );
  }
  const set = (v: number) => onChange(String(Math.min(STAT_MAX, Math.max(0, v))));
  return (
    <div className="rounded-xl border border-gray-200 p-3">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <div className="mt-1 flex items-center justify-between gap-2">
        <button type="button" className={STEP} aria-label={`${label}: bir azalt`} aria-controls={id} disabled={n === null || n <= 0} onClick={() => set((n ?? 0) - 1)}>
          −
        </button>
        <input
          id={id}
          name={name}
          type="number"
          inputMode="numeric"
          min={0}
          max={STAT_MAX}
          step={1}
          required
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={n === null}
          className="input h-12 w-16 min-w-0 px-1 text-center text-2xl font-bold tabular-nums"
        />
        <button type="button" className={STEP} aria-label={`${label}: bir artır`} aria-controls={id} disabled={n !== null && n >= STAT_MAX} onClick={() => set((n ?? 0) + 1)}>
          +
        </button>
      </div>
    </div>
  );
}

/**
 * Açılır satır: açık/kapalı durumu tarayıcıda tutulur. Kayıttan sonra sunucu yeniden çizdiğinde (ör. maç artık
 * "bekleyen" değil) kullanıcının açtığı satır kapanmaz ve başarı mesajı görünür kalır.
 */
export function Disclosure({ defaultOpen, className, summary, children }: { defaultOpen: boolean; className: string; summary: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className={className}>
      {summary}
      {children}
    </details>
  );
}
