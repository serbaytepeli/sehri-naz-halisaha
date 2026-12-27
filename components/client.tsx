'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { startTransition, useActionState, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { State } from '@/app/actions';
import { BallIcon, ResultText, SettingsIcon, TrophyIcon, UserIcon, UsersIcon } from '@/components/ui';
import { canShareNatively, copyMessage, shareNatively } from '@/lib/clipboard';
import { canShare, isMobileDevice, isRosterExpired, isStaleRoster, ROSTER_TTL_MS, whatsappAppUrl, whatsappUrl } from '@/lib/share';
import { formatTime, resultBlockReason, rosterChanged, type Result, type Roster, type Team } from '@/lib/utils';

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

const SHARE_LINK =
  'inline-flex min-h-11 items-center justify-center rounded-xl bg-[#25D366] px-4 py-2 text-center text-sm font-semibold text-[#0b3d20] sm:flex-1 hover:bg-[#1ebe5b] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-800 disabled:cursor-wait disabled:opacity-60';

type Note = { tone: 'ok' | 'warn' | 'error'; msg: string };

/** Tarayıcı bilgisi: sunucuda ve ilk çizimde false (hidrasyon uyumsuzluğu olmaz), tarayıcıda gerçek değer. */
const noSubscribe = () => () => {};
const useBrowser = (read: () => boolean) => useSyncExternalStore(noSubscribe, read, () => false);
/** Saat yalnızca tıklama anında okunur (çizim sırasında değil). */
const expiredSince = (ts: number | undefined) => isRosterExpired(ts, Date.now());
const TONE = { ok: 'text-green-700', warn: 'text-amber-800', error: 'text-red-600' };

/**
 * WhatsApp paylaşımı: yalnızca kullanıcı tıklayınca WhatsApp açılır; grubu kullanıcı seçer. Gönderim garanti edilmez.
 * text: mesaj hazır (işlem yanıtından). load: mesaj tıklama anında sunucudan, en son kayıtlı veriden alınır.
 * currentKey: sayfadaki kadro sürümü; sayfada daha yeni bir kadro varsa hazırlanan mesaj tekrar kullanılmaz.
 * WhatsApp, kopyalama ve önizleme aynı hazırlanan metni kullanır.
 */
function ShareBox({ label, text, load, currentKey }: { label: string; text?: string; load?: () => Promise<State>; currentKey?: string }) {
  // ts: kadro mesajının hazırlandığı an (yalnızca sunucudan hazırlanan kadro mesajında; hazır mesajlar süresiz).
  const [prepared, setPrepared] = useState<{ text: string; key?: string; at?: string; ts?: number } | null>(text ? { text } : null);
  const [note, setNote] = useState<Note | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const stale = !!load && isStaleRoster(prepared?.key, currentKey);
  // Mobilde WhatsApp uygulaması doğrudan açılır (whatsapp://); masaüstünde wa.me (WhatsApp Web/Desktop) aynı kalır.
  const mobile = useBrowser(() => isMobileDevice(navigator));
  const native = useBrowser(() => canShareNatively('x'));
  const ready = prepared && !stale ? prepared.text : null; // WhatsApp, paylaşım menüsü, kopyalama ve önizleme aynı metin

  /** Mesaj kaynağı: hazır metin veya sunucudan en son kayıtlı veriyle üretilen mesaj (eski mesaj kullanılmaz). */
  const source = () =>
    load
      ? load().then(
          (r) => {
            if (!r?.share) throw new Error(r?.error ?? 'Sayfayı yenileyip tekrar deneyin.');
            return r.share;
          },
          () => {
            throw new Error('Sunucuya ulaşılamadı. Bağlantını kontrol edip tekrar dene.');
          },
        )
      : Promise.resolve({ text: text!, key: undefined });
  const keep = (share: { text: string; key?: string }) =>
    setPrepared({ ...share, ...(load && { at: formatTime(new Date()), ts: Date.now() }) });

  /** Süresi dolan kadro mesajı bırakılır: "Kadroları WhatsApp'ta Paylaş" geri gelir, sonraki dokunuş güncel kadroyu alır. */
  const expire = () => {
    setPrepared(null);
    setCopyFailed(false);
    setNote({ tone: 'warn', msg: 'Hazırlanan kadro mesajı artık güncel olmayabilir. Güncel kadro için tekrar "Kadroları WhatsApp\'ta Paylaş"a dokun.' });
  };
  /** Dokunma anında kontrol (telefonlar arka planda zamanlayıcıyı durdurabilir). Süresi dolduysa işlem yapılmaz. */
  const expiredNow = () => expiredSince(prepared?.ts);

  // Kadro mesajı: 60 sn sonra veya uygulamaya arka plandan dönünce geçersiz. Süren işlem (hazırlama, kopyalama,
  // paylaşım menüsü) bölünmez; bitince kontrol edilir. Bu etki yalnızca mesajı bırakır, hiçbir şey açmaz.
  const ts = prepared?.ts;
  useEffect(() => {
    if (ts === undefined) return;
    const old = () => setPrepared((p) => (p && p.ts === ts ? { ...p, ts: 0 } : p)); // arka plandan dönüş: süresi dolmuş say
    const onShow = (e: Event) => {
      if (document.visibilityState === 'visible' || (e as PageTransitionEvent).persisted) old();
    };
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('pageshow', onShow);
    const timer = busy ? undefined : setTimeout(expire, Math.max(0, ts + ROSTER_TTL_MS - Date.now()));
    return () => {
      document.removeEventListener('visibilitychange', onShow);
      window.removeEventListener('pageshow', onShow);
      clearTimeout(timer);
    };
  }, [ts, busy]);
  const failed = (e: Error) => {
    setPrepared(null);
    setNote({ tone: 'error', msg: `Mesaj hazırlanamadı: ${e.message}` });
  };

  /** Kopyalama: copyMessage bu satırda, tıklama içinde senkron başlar (Safari kullanıcı etkinleştirmesi korunur). */
  const copy = (from: string | Promise<{ text: string; key?: string }>, retry = false) => {
    const result = copyMessage(typeof from === 'string' ? from : from.then((s) => s.text));
    setBusy(true);
    setNote(null);
    result
      .then(async (r) => {
        if (r.status === 'prepare-failed') {
          setPrepared(null);
          setCopyFailed(false);
          return setNote({
            tone: 'error',
            msg: `Mesaj hazırlanamadı: ${r.error}`,
          });
        }
        if (typeof from !== 'string') keep(await from);
        setCopyFailed(r.status !== 'copied');
        setNote(
          r.status === 'copied'
            ? { tone: 'ok', msg: '✓ Mesaj panoya kopyalandı.' }
            : retry
              ? {
                  tone: 'error',
                  msg: 'Mesaj yine panoya kopyalanamadı. Aşağıdaki metni seçip elle kopyalayabilirsin.',
                }
              : {
                  tone: 'warn',
                  msg: 'Mesaj hazırlandı ancak panoya otomatik kopyalanamadı. "Hazırlanan Mesajı Kopyala" ile tekrar dene veya aşağıdaki metni seçip elle kopyala.',
                },
        );
      })
      .finally(() => setBusy(false));
  };

  /** Masaüstü kadro: sekme tıklama anında açılır (açılır pencere engeline takılmaz), mesaj gelince wa.me adresine gider. */
  const shareDesktop = () => {
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    setBusy(true);
    setNote(null);
    source()
      .then((share) => {
        keep(share);
        setCopyFailed(false);
        if (tab) tab.location.href = whatsappUrl(share.text);
        else
          setNote({
            tone: 'warn',
            msg: 'WhatsApp açılamadı. Mesajı kopyalayıp gruba yapıştırabilirsin.',
          });
      })
      .catch((e: Error) => {
        tab?.close();
        failed(e);
      })
      .finally(() => setBusy(false));
  };

  /**
   * Mobil kadro, 1. adım: en son kayıtlı kadro sunucudan alınır. Sunucu yanıtından sonra uygulama açmak tarayıcının
   * kullanıcı etkinleştirmesini aşabileceği için (Safari) uygulama 2. adımda, kullanıcının dokunduğu bağlantıyla açılır.
   */
  const prepareMobile = () => {
    setBusy(true);
    setNote(null);
    source()
      .then((share) => {
        keep(share);
        setCopyFailed(false);
        setNote({
          tone: 'ok',
          msg: 'Mesaj hazır. "WhatsApp Uygulamasında Aç" ile WhatsApp\'ı aç.',
        });
      })
      .catch(failed)
      .finally(() => setBusy(false));
  };

  /** Sistemin paylaşım menüsü: tıklama içinde senkron açılır; kullanıcı kapatırsa hata gösterilmez. */
  const shareOther = (msg: string) => {
    const result = shareNatively(msg);
    setBusy(true);
    setNote(null);
    result
      .then((r) => {
        if (r === 'failed' || r === 'unsupported')
          setNote({
            tone: 'warn',
            msg: 'Paylaşım menüsü açılamadı. "WhatsApp\'ta Paylaş" veya "Mesajı Kopyala" ile devam edebilirsin.',
          });
      })
      .finally(() => setBusy(false));
  };

  const appLink = (msg: string, children: ReactNode) => (
    // Kullanıcının dokunduğu düz bağlantı: yeni sekme açılmaz, uygulama doğrudan açılır. Hazırlanırken tıklanamaz.
    // Kadro mesajının süresi dolduysa dokunma iptal edilir ve düğme geri gelir (eski kadro gönderilmez).
    <a
      href={whatsappAppUrl(msg)}
      aria-disabled={busy}
      className={`${SHARE_LINK} ${busy ? 'pointer-events-none opacity-60' : ''}`}
      onClick={(e) => {
        if (expiredNow()) {
          e.preventDefault();
          expire();
        }
      }}
    >
      {children}
    </a>
  );

  let primary: ReactNode;
  if (!load)
    primary = mobile ? (
      appLink(text!, label)
    ) : (
      <a href={whatsappUrl(text!)} target="_blank" rel="noopener noreferrer" className={SHARE_LINK}>
        {label}
      </a>
    );
  else if (mobile && ready) primary = appLink(ready, 'WhatsApp Uygulamasında Aç');
  else
    primary = (
      <button type="button" disabled={busy} className={SHARE_LINK} onClick={mobile ? prepareMobile : shareDesktop}>
        {busy ? 'Hazırlanıyor…' : label}
      </button>
    );

  return (
    <div className="col-span-full w-full space-y-2 rounded-xl border border-green-200 bg-green-50 p-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        {primary}
        <button type="button" disabled={busy} className="btn-light text-sm sm:shrink-0" onClick={() => copy(load ? source() : text!)}>
          Mesajı Kopyala
        </button>
      </div>
      {mobile && native && ready && (
        <button type="button" disabled={busy} className="btn-light w-full text-sm" onClick={() => (expiredNow() ? expire() : shareOther(ready))}>
          Diğer Uygulamalarla Paylaş
        </button>
      )}
      <p className="text-xs text-gray-600">WhatsApp açıldığında halısaha grubunu seçerek mesajı gönderebilirsin.</p>
      <p role="status" aria-live="polite" className="text-xs empty:hidden">
        {busy ? (
          <span className="text-gray-500">Mesaj hazırlanıyor…</span>
        ) : stale ? (
          <span className={`font-medium ${TONE.warn}`}>Kadro bu arada değişti. Güncel mesaj için tekrar paylaş veya kopyala.</span>
        ) : (
          note && <span className={`font-medium ${TONE[note.tone]}`}>{note.msg}</span>
        )}
      </p>
      {prepared && !stale && (
        <details open={copyFailed} className="text-xs text-gray-700">
          <summary className="cursor-pointer select-none">{copyFailed ? 'Hazırlanan mesaj (panoya kopyalanmadı)' : 'Mesajı göster'}</summary>
          {prepared.at && <p className="mt-1 text-gray-500">Saat {prepared.at} itibarıyla kayıtlı kadrodan hazırlandı.</p>}
          <textarea
            readOnly
            aria-label="Hazırlanan mesaj"
            value={prepared.text}
            rows={Math.min(12, prepared.text.split('\n').length)}
            onFocus={(e) => e.currentTarget.select()}
            className="mt-2 w-full resize-y rounded-lg border border-gray-200 bg-white p-2 font-sans text-xs"
          />
          {copyFailed && (
            <button type="button" disabled={busy} className="btn-light mt-2 w-full text-sm" onClick={() => (expiredNow() ? expire() : copy(prepared.text, true))}>
              Hazırlanan Mesajı Kopyala
            </button>
          )}
        </details>
      )}
    </div>
  );
}

const NAV = [
  { href: '/', label: 'Maçlar', Icon: BallIcon },
  { href: '/liderlik', label: 'Liderlik', Icon: TrophyIcon },
  { href: '/oyuncular', label: 'Oyuncular', Icon: UsersIcon },
  { href: '/hesap', label: 'Hesabım', Icon: UserIcon },
  { href: '/admin', label: 'Yönetim', Icon: SettingsIcon },
];

/** Üst yatay menü: beş öğe her ekran genişliğinde (320 px dahil) görünür. */
export function Nav() {
  const path = usePathname();
  return (
    <nav aria-label="Ana menü" className="grid grid-cols-5 gap-0.5 pb-2 sm:gap-1">
      {NAV.map(({ href, label, Icon }) => {
        const active = href === '/' ? path === '/' || path.startsWith('/mac') : path.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? 'page' : undefined}
            className={`flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl px-0.5 py-1.5 text-[11px] font-medium min-[360px]:text-xs sm:flex-row sm:gap-2 sm:text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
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
  /** Kadro paylaşım mesajı: tıklama anında en son kayıtlı kadrodan (admin). */
  shareRoster: (matchId: number) => Promise<State>;
};

/** Sonuç ve kadro yönetimi. Sonuç butonları kayıtlı kadroya ve maç saatine göre açılır; asıl kontrol veritabanındadır. */
export function MatchTools({ matchId, version, completed, cancelled, started, result, players, initial, saveRoster, setResult, shareRoster }: MatchToolsProps) {
  const [teams, setTeams] = useState<Roster>(initial);
  // Sunucudaki kayıtlı kadro değiştiğinde (kayıt sonrası revalidation, başka sekme/admin) ekrandaki kadro ona eşitlenir.
  // Effect veya yeniden mount yok: React'in "render sırasında state ayarlama" kalıbı; başarı mesajı korunur.
  const [saved, setSaved] = useState<Roster>(initial);
  if (rosterChanged(saved, initial)) {
    setSaved(initial);
    setTeams(initial);
  }
  const [query, setQuery] = useState('');
  // Son kadro kaydı başarısız olduysa (ör. eski sürüm) kadro paylaşımı, yeni bir başarılı kayda kadar gizlenir.
  const [saveFailed, setSaveFailed] = useState(false);
  const save: Action = async (state, fd) => {
    const r = await saveRoster(state, fd);
    setSaveFailed(!!r?.error);
    return r;
  };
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
          action={save}
          className="space-y-3"
          confirm={confirmSave.length ? `${confirmSave.join(' ')} Emin misiniz?` : undefined}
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
        {/* Kayıtlı kadro (eksik veya boş da olabilir) paylaşılabilir; kaydedilmemiş değişiklik, başarısız kayıt,
            iptal, başlamış veya tamamlanmış maçta gizlenir. Mesaj tıklama anında sunucuda güncel kadrodan üretilir. */}
        {!dirty && !saveFailed && !completed && !cancelled && !started && (
          <ShareBox label="Kadroları WhatsApp'ta Paylaş" load={() => shareRoster(matchId)} currentKey={String(version)} />
        )}
      </div>
    </>
  );
}
