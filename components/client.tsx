'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { startTransition, useActionState, useState, type ReactNode } from 'react';
import type { State } from '@/app/actions';
import { BallIcon, ResultText, SettingsIcon, TrophyIcon, UserIcon } from '@/components/ui';
import { canShare, whatsappUrl } from '@/lib/share';
import { resultBlockReason, rosterChanged, type Result, type Roster, type Team } from '@/lib/utils';

type Action = (state: State, fd: FormData) => Promise<State>;

/**
 * Server action formu: bekleme durumunda tekrar gönderimi engeller, hata/başarı mesajı ve isteğe bağlı onay gösterir.
 * share/shareKey: işlem başarılıysa sunucunun ürettiği WhatsApp mesajı, yalnızca mesajın dayandığı kayıt
 * (state.share.key) sayfadaki güncel kayıtla (shareKey) aynıysa gösterilir. Kayıt değişince veya kaydedilmemiş
 * değişiklik varken (shareKey verilmez) paylaşım düğmesi kaybolur; eski bilgi paylaşılmaz.
 */
export function Form({
  action,
  children,
  confirm,
  className,
  share,
  shareKey,
}: {
  action: Action;
  children: ReactNode;
  confirm?: string;
  className?: string;
  share?: string;
  shareKey?: string;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form
      className={className}
      onSubmit={(e) => {
        // Formu React'in otomatik sıfırlamasından korumak için elle gönderilir (hata sonrası girilen bilgiler kaybolmaz).
        e.preventDefault();
        if (pending || (confirm && !window.confirm(confirm))) return;
        const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
        startTransition(() => formAction(fd));
      }}
    >
      <fieldset disabled={pending} className="contents">
        {children}
      </fieldset>
      <p role="status" aria-live="polite" className="col-span-full w-full text-sm empty:hidden">
        {pending ? (
          <span className="text-gray-500">İşleniyor…</span>
        ) : state?.error ? (
          <span className="font-medium text-red-600">{state.error}</span>
        ) : state?.ok ? (
          <span className="font-medium text-green-700">✓ {state.ok}</span>
        ) : null}
      </p>
      {!pending && share && state?.share && canShare(state.share, shareKey) && (
        <ShareBox key={state.share.text} label={share} text={state.share.text} />
      )}
    </form>
  );
}

/** WhatsApp paylaşımı: yalnızca kullanıcı tıklayınca WhatsApp açılır; grup kullanıcı tarafından seçilir. Gönderim garanti edilmez. */
function ShareBox({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  return (
    <div className="col-span-full w-full space-y-2 rounded-xl border border-green-200 bg-green-50 p-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        <a
          href={whatsappUrl(text)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center justify-center rounded-xl bg-[#25D366] px-4 py-2 text-center text-sm font-semibold text-[#0b3d20] sm:flex-1 hover:bg-[#1ebe5b] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-800"
        >
          {label}
        </a>
        <button
          type="button"
          className="btn-light text-sm sm:shrink-0"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              setCopied(true);
            } catch {
              setCopied(false);
            }
          }}
        >
          Mesajı Kopyala
        </button>
      </div>
      <p className="text-xs text-gray-600">WhatsApp açıldığında halısaha grubunu seçerek mesajı gönderebilirsin.</p>
      <p role="status" aria-live="polite" className="text-xs empty:hidden">
        {copied === true && <span className="font-medium text-green-700">Mesaj panoya kopyalandı.</span>}
        {copied === false && <span className="font-medium text-red-600">Mesaj kopyalanamadı. Aşağıdaki metni seçip elle kopyalayabilirsin.</span>}
      </p>
      <details open={copied === false} className="text-xs text-gray-700">
        <summary className="cursor-pointer select-none">Mesajı göster</summary>
        <pre className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-white p-2 font-sans">{text}</pre>
      </details>
    </div>
  );
}

const NAV = [
  { href: '/', label: 'Maçlar', Icon: BallIcon },
  { href: '/liderlik', label: 'Liderlik', Icon: TrophyIcon },
  { href: '/hesap', label: 'Hesabım', Icon: UserIcon },
  { href: '/admin', label: 'Yönetim', Icon: SettingsIcon },
];

/** Üst yatay menü: dört öğe her ekran genişliğinde görünür. */
export function Nav() {
  const path = usePathname();
  return (
    <nav aria-label="Ana menü" className="grid grid-cols-4 gap-1 pb-2">
      {NAV.map(({ href, label, Icon }) => {
        const active = href === '/' ? path === '/' || path.startsWith('/mac') : path.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? 'page' : undefined}
            className={`flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-xs font-medium sm:flex-row sm:gap-2 sm:text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
              active ? 'bg-white text-green-900' : 'text-white/80 hover:bg-white/10 hover:text-white'
            }`}
          >
            <Icon className="size-5 shrink-0" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

/* ---------- Admin: kadro ve sonuç ---------- */

const OPTIONS: [Team | '', string, string][] = [
  ['', '—', 'bg-gray-700'],
  ['BLUE', 'Mavi', 'bg-blue-600'],
  ['ORANGE', 'Turuncu', 'bg-orange-600'],
  ['SUBSTITUTE', 'Yedek', 'bg-gray-700'],
  ['UNAVAILABLE', 'Gelemez', 'bg-red-700'],
];

const GROUPS: [Team | '', string, string][] = [
  ['BLUE', 'Mavi Takım', 'border-blue-600 bg-blue-50 text-blue-800'],
  ['ORANGE', 'Turuncu Takım', 'border-orange-600 bg-orange-50 text-orange-800'],
  ['SUBSTITUTE', 'Yedekler', 'border-gray-400 bg-gray-50 text-gray-800'],
  ['UNAVAILABLE', 'Gelemeyecekler', 'border-red-300 bg-red-50 text-red-800'],
  ['', 'Kadroda olmayan aktif oyuncular', 'border-gray-200 bg-white text-gray-600'],
];

type MatchToolsProps = {
  matchId: number;
  /** Kadro sürümü: ekran açıldıktan sonra kadro değiştiyse kayıt veritabanında reddedilir. */
  version: number;
  completed: boolean;
  cancelled: boolean;
  started: boolean;
  result: Result | null;
  players: { id: number; name: string }[];
  initial: Record<number, Team>;
  saveRoster: Action;
  setResult: Action;
};

/** Sonuç ve kadro yönetimi. Sonuç butonları kayıtlı kadroya ve maç saatine göre açılır; asıl kontrol veritabanındadır. */
export function MatchTools({ matchId, version, completed, cancelled, started, result, players, initial, saveRoster, setResult }: MatchToolsProps) {
  const [teams, setTeams] = useState<Roster>(initial);
  // Sunucudaki kayıtlı kadro değiştiğinde (kayıt sonrası revalidation, başka sekme/admin) ekrandaki kadro ona eşitlenir.
  // Effect veya yeniden mount yok: React'in "render sırasında state ayarlama" kalıbı; başarı mesajı korunur.
  const [saved, setSaved] = useState<Roster>(initial);
  if (rosterChanged(saved, initial)) {
    setSaved(initial);
    setTeams(initial);
  }
  const [query, setQuery] = useState('');
  const count = (t: Team) => Object.values(teams).filter((v) => v === t).length;
  const dirty = rosterChanged(saved, teams);
  const blocked = resultBlockReason({ cancelled, started }, saved, teams);
  const q = query.trim().toLocaleLowerCase('tr');
  // "Gelemeyecek" bildirmiş oyuncuyu başka listeye alırken admin onaylar.
  const overridden = players.filter((p) => saved[p.id] === 'UNAVAILABLE' && teams[p.id] !== 'UNAVAILABLE').map((p) => p.name);
  const confirmSave = [
    overridden.length ? `Gelemeyeceğini bildiren oyuncunun durumu değiştirilecek: ${overridden.join(', ')}.` : '',
    completed ? 'Tamamlanmış maçın kadrosu düzeltilecek ve istatistikler yeniden hesaplanacak.' : '',
  ].filter(Boolean);

  return (
    <>
      {!cancelled && (
        <div className="space-y-2">
          <h3 className="font-semibold">{completed ? 'Sonucu Düzelt' : 'Maç Sonucu'}</h3>
          {result && (
            <p className="text-sm">
              Kayıtlı sonuç: <ResultText result={result} />
            </p>
          )}
          <Form
            action={setResult}
            confirm={completed ? 'Maç sonucu değiştirilecek. Emin misiniz?' : 'Sonuç kaydedilecek. Emin misiniz?'}
            className="grid grid-cols-3 gap-2"
            share="Maç Sonucunu WhatsApp'ta Paylaş"
            shareKey={result ?? undefined}
          >
            <input type="hidden" name="id" value={matchId} />
            {(
              [
                ['BLUE', 'Mavi Kazandı', 'bg-blue-600'],
                ['DRAW', 'Beraberlik', 'bg-gray-700'],
                ['ORANGE', 'Turuncu Kazandı', 'bg-orange-600'],
              ] as const
            ).map(([value, label, color]) => (
              <button
                key={value}
                name="result"
                value={value}
                disabled={!!blocked}
                className={`min-h-11 rounded-xl px-1 py-2 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gray-900 disabled:cursor-not-allowed disabled:opacity-40 ${color}`}
              >
                {label}
              </button>
            ))}
            {blocked && <p className="col-span-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{blocked}</p>}
          </Form>
        </div>
      )}

      <div className="space-y-3">
        <h3 className="font-semibold">{completed ? 'Kadro Düzeltme' : 'Takımlar ve Yedekler'}</h3>
        {completed && <p className="text-sm text-gray-600">Bu maç tamamlandı. Kadro değişikliği istatistikleri yeniden hesaplar; her iki takımda 7 oyuncu kalmalıdır.</p>}
        <Form
          action={saveRoster}
          className="space-y-3"
          confirm={confirmSave.length ? `${confirmSave.join(' ')} Emin misiniz?` : undefined}
          share="Kadroları WhatsApp'ta Paylaş"
          // Kayıtlı ve hâlâ geçerli kadro: kaydedilmemiş değişiklik, iptal, başlama veya tamamlanma durumunda paylaşım gizlenir.
          shareKey={dirty || completed || cancelled || started ? undefined : String(version)}
        >
          <input type="hidden" name="id" value={matchId} />
          <input type="hidden" name="version" value={version} />
          {completed && <input type="hidden" name="correction" value="1" />}
          <div className="grid grid-cols-2 gap-2 text-center text-sm font-semibold sm:grid-cols-4">
            <span className="rounded-xl bg-blue-600 py-2 text-white tabular-nums">Mavi {count('BLUE')}/7</span>
            <span className="rounded-xl bg-orange-600 py-2 text-white tabular-nums">Turuncu {count('ORANGE')}/7</span>
            <span className="rounded-xl bg-gray-700 py-2 text-white tabular-nums">Yedek {count('SUBSTITUTE')}</span>
            <span className="rounded-xl bg-red-100 py-2 text-red-800 tabular-nums">Gelemeyecek {count('UNAVAILABLE')}</span>
          </div>
          <input type="search" aria-label="Oyuncu ara" placeholder="Oyuncu ara…" value={query} onChange={(e) => setQuery(e.target.value)} className="input" />
          {GROUPS.map(([group, title, style]) => {
            const members = players.filter((p) => (teams[p.id] ?? '') === group);
            const empty = (group === 'BLUE' || group === 'ORANGE') && !cancelled ? 7 - members.length : 0;
            return (
              <fieldset key={group} className={`rounded-xl border-l-4 px-3 py-2 ${style}`}>
                <legend className="sr-only">{title}</legend>
                <p className="flex justify-between text-sm font-bold" aria-hidden="true">
                  <span>{title}</span>
                  <span className="tabular-nums">{group === 'BLUE' || group === 'ORANGE' ? `${members.length}/7` : members.length}</span>
                </p>
                {empty > 0 && <p className="my-1 rounded-lg bg-amber-50 px-2 py-1 text-xs font-medium text-amber-800">{empty} boş yer</p>}
                {members.length === 0 && <p className="py-1 text-xs text-gray-500">Oyuncu yok.</p>}
                <ul className="divide-y divide-black/5">
                  {members.map((p) => (
                    <li key={p.id} className={`py-2 ${p.name.toLocaleLowerCase('tr').includes(q) ? '' : 'hidden'}`}>
                      <div className="mb-1 break-words text-sm font-medium text-gray-900">{p.name}</div>
                      <div className="grid grid-cols-[1.75rem_repeat(4,minmax(0,1fr))] gap-0.5 sm:grid-cols-5 sm:gap-1" role="radiogroup" aria-label={`${p.name} için liste`}>
                        {OPTIONS.map(([value, label, color]) => {
                          const checked = (teams[p.id] ?? '') === value;
                          const full = (value === 'BLUE' || value === 'ORANGE') && !checked && count(value) >= 7;
                          return (
                            <label
                              key={value}
                              className={`flex min-h-10 cursor-pointer items-center justify-center rounded-lg text-[11px] font-medium tracking-tight sm:text-xs sm:tracking-normal has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-gray-900 ${
                                checked ? `${color} text-white` : 'bg-white text-gray-700 ring-1 ring-gray-200'
                              } ${full ? 'cursor-not-allowed opacity-40' : ''}`}
                            >
                              <input
                                type="radio"
                                className="sr-only"
                                name={`t_${p.id}`}
                                value={value}
                                checked={checked}
                                disabled={full}
                                onChange={() => setTeams({ ...teams, [p.id]: value })}
                              />
                              {value ? label : <span aria-label="Kadroda değil">—</span>}
                            </label>
                          );
                        })}
                      </div>
                    </li>
                  ))}
                </ul>
              </fieldset>
            );
          })}
          {dirty && <p className="text-sm font-medium text-amber-700">Kaydedilmemiş değişiklikler var.</p>}
          <button className="btn w-full" disabled={!dirty}>
            {completed ? 'Kadroyu Düzelt' : 'Kadroyu Kaydet'}
          </button>
        </Form>
      </div>
    </>
  );
}
