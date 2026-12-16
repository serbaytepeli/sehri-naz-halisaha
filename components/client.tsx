'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { startTransition, useActionState, useState, type ReactNode } from 'react';
import type { State } from '@/app/actions';
import type { Team } from '@/lib/utils';

type Action = (state: State, fd: FormData) => Promise<State>;

/** Server action formu: bekleme durumu, hata/başarı mesajı ve isteğe bağlı onay. */
export function Form({ action, children, confirm, className }: { action: Action; children: ReactNode; confirm?: string; className?: string }) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form
      className={className}
      onSubmit={(e) => {
        // Formu React'in otomatik sıfırlamasından korumak için elle gönderilir (hata sonrası girilen bilgiler kaybolmaz).
        e.preventDefault();
        if (confirm && !window.confirm(confirm)) return;
        const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
        startTransition(() => formAction(fd));
      }}
    >
      <fieldset disabled={pending} className="contents">
        {children}
      </fieldset>
      {pending && <p className="w-full text-sm text-gray-500">İşleniyor…</p>}
      {!pending && state?.error && <p className="w-full text-sm font-medium text-red-600">{state.error}</p>}
      {!pending && state?.ok && <p className="w-full text-sm text-green-700">{state.ok}</p>}
    </form>
  );
}

export function Nav({ admin }: { admin: boolean }) {
  const path = usePathname();
  const items = [
    ['/', 'Maçlar', '⚽'],
    ['/liderlik', 'Liderlik', '🏆'],
    ['/hesap', 'Hesabım', '👤'],
    ...(admin ? [['/admin', 'Yönetim', '⚙️']] : []),
  ];
  return (
    <nav className="fixed inset-x-0 bottom-0 z-10 border-t border-gray-200 bg-white pb-[env(safe-area-inset-bottom)]">
      <div className="mx-auto flex max-w-xl">
        {items.map(([href, label, icon]) => {
          const active = href === '/' ? path === '/' || path.startsWith('/mac') : path.startsWith(href);
          return (
            <Link key={href} href={href} className={`flex flex-1 flex-col items-center py-2 text-xs ${active ? 'font-bold text-green-800' : 'text-gray-500'}`}>
              <span className="text-xl">{icon}</span>
              {label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

const OPTIONS: [Team | '', string, string][] = [
  ['', '—', 'bg-gray-600'],
  ['BLUE', 'Mavi', 'bg-blue-600'],
  ['ORANGE', 'Turuncu', 'bg-orange-500'],
  ['SUBSTITUTE', 'Yedek', 'bg-gray-600'],
];

type RosterProps = {
  matchId: number;
  completed: boolean;
  players: { id: number; name: string }[];
  initial: Record<number, Team>;
  action: Action;
};

export function RosterEditor({ matchId, completed, players, initial, action }: RosterProps) {
  const [teams, setTeams] = useState<Record<number, Team | ''>>(initial);
  const [query, setQuery] = useState('');
  const count = (t: Team) => Object.values(teams).filter((v) => v === t).length;
  const q = query.toLocaleLowerCase('tr');

  return (
    <Form
      action={action}
      className="space-y-3"
      confirm={completed ? 'Tamamlanmış maçın kadrosu düzeltilecek ve istatistikler yeniden hesaplanacak. Emin misiniz?' : undefined}
    >
      <input type="hidden" name="id" value={matchId} />
      {completed && <input type="hidden" name="correction" value="1" />}
      <div className="grid grid-cols-3 gap-2 text-center text-sm font-semibold">
        <span className="rounded bg-blue-100 py-1 text-blue-800">Mavi {count('BLUE')}/7</span>
        <span className="rounded bg-orange-100 py-1 text-orange-800">Turuncu {count('ORANGE')}/7</span>
        <span className="rounded bg-gray-100 py-1 text-gray-700">Yedek {count('SUBSTITUTE')}</span>
      </div>
      <input type="search" placeholder="Oyuncu ara…" value={query} onChange={(e) => setQuery(e.target.value)} className="input" />
      <ul className="divide-y divide-gray-100">
        {players.map((p) => (
          <li key={p.id} className={`py-2 ${p.name.toLocaleLowerCase('tr').includes(q) ? '' : 'hidden'}`}>
            <div className="mb-1 text-sm font-medium">{p.name}</div>
            <div className="grid grid-cols-4 gap-1">
              {OPTIONS.map(([value, label, color]) => {
                const checked = (teams[p.id] ?? '') === value;
                const full = (value === 'BLUE' || value === 'ORANGE') && !checked && count(value) >= 7;
                return (
                  <label key={value} className={`rounded py-2 text-center text-xs ${checked ? `${color} text-white` : 'bg-gray-100'} ${full ? 'opacity-40' : ''}`}>
                    <input
                      type="radio"
                      className="sr-only"
                      name={`t_${p.id}`}
                      value={value}
                      checked={checked}
                      disabled={full}
                      onChange={() => setTeams({ ...teams, [p.id]: value })}
                    />
                    {label}
                  </label>
                );
              })}
            </div>
          </li>
        ))}
      </ul>
      <button className="btn w-full">{completed ? 'Kadroyu Düzelt' : 'Kadroyu Kaydet'}</button>
    </Form>
  );
}
