import Link from 'next/link';
import {
  adminLogin,
  createMatch,
  pushStatus,
  removePushSubscription,
  saveNotificationPrefs,
  savePushSubscription,
  saveRoster,
  sendTestPush,
  setMatchStatus,
  setResult,
  shareRoster,
  togglePlayer,
  updateMatchDate,
} from '@/app/actions';
import { Form, MatchTools } from '@/components/client';
import { AdminStats } from '@/components/match-stats';
import { NotificationPrefs, PushSettings } from '@/components/push';
import { ResultText, StatusBadge } from '@/components/ui';
import { db, must } from '@/lib/db';
import { getPushConfig } from '@/lib/notify';
import { getCopySource, getMatch, getMatchStatsAdmin, getNotificationPrefs } from '@/lib/queries';
import type { AdminStatsRow } from '@/lib/stats';
import { getViewer } from '@/lib/session';
import { formatDate, formatDay, formatTime, fromLocalInput, fullName, hasStarted, nextWednesday, toLocalInput, type Result, type Status, type Team } from '@/lib/utils';

type Player = { id: number; first_name: string; last_name: string; is_active: boolean };

export default async function AdminPage({ searchParams }: PageProps<'/admin'>) {
  const viewer = await getViewer();
  if (!viewer.admin || !viewer.adminId) return <AdminLogin />;

  const selectedId = Number((await searchParams).mac);
  const [matches, players, selected]: [{ id: number; match_date: string; status: Status; result: Result | null }[], Player[], Awaited<ReturnType<typeof getMatch>>] =
    await Promise.all([
      db().from('matches').select('id, match_date, status, result').order('match_date', { ascending: false }).then(must),
      db().from('players').select('id, first_name, last_name, is_active').then(must),
      selectedId ? getMatch(selectedId) : null,
    ]);
  const [prefs, stats] = await Promise.all([
    getNotificationPrefs(viewer.adminId),
    // Oyuncu istatistikleri yalnızca tamamlanmış maçta (tek ifade: değerler ve sürüm aynı anlık görüntüden).
    selected?.status === 'COMPLETED' ? getMatchStatsAdmin(selected.id) : null,
  ]);
  players.sort((a, b) => fullName(a).localeCompare(fullName(b), 'tr'));
  // Varsayılan: maçı olmayan ilk çarşamba 22.00 (tek tuşla yeni maç).
  const taken = new Set(matches.map((m) => toLocalInput(new Date(m.match_date))));
  let defaultDate = nextWednesday();
  while (taken.has(defaultDate)) defaultDate = nextWednesday(fromLocalInput(defaultDate)!);
  const source = await getCopySource(fromLocalInput(defaultDate)!.toISOString());

  return (
    <>
      <h1 className="section-title text-xl">Yönetim Paneli</h1>
      <Link href="/admin/oyuncular" className="card-link flex items-center justify-between gap-2">
        <span>
          <span className="block font-bold">Oyuncu Kartları ve Kalibrasyon</span>
          <span className="block text-sm text-gray-600">Kartları görüntüle, beceri değerlerini kalibre et.</span>
        </span>
        <span aria-hidden="true" className="text-gray-400">›</span>
      </Link>

      <section className="card space-y-3">
        <h2 className="font-bold">Yeni Maç Oluştur</h2>
        <p className="text-sm text-gray-600">Varsayılan: maçı olmayan ilk çarşamba, 22.00 (İstanbul saati).</p>
        <Form action={createMatch} className="flex flex-wrap gap-2">
          <input
            key={defaultDate}
            type="datetime-local"
            name="match_date"
            aria-label="Yeni maç tarihi ve saati (İstanbul)"
            required
            defaultValue={defaultDate}
            className="input flex-1 basis-48"
          />
          <button className="btn">Maç Oluştur</button>
          {source && (
            // Kaynak değişince (ör. kayıt reddedildikten sonra) önizleme ve kutu yenilenir; formun mesajı korunur.
            <label key={`${source.id}-${source.version}-${source.players.join()}`} className="flex w-full cursor-pointer items-start gap-3 rounded-xl border border-gray-200 bg-surface p-3">
              <input type="checkbox" name="copy" value="1" defaultChecked className="mt-1 size-5 shrink-0 accent-green-800" />
              <input type="hidden" name="source" value={source.id} />
              <input type="hidden" name="source_version" value={source.version} />
              <input type="hidden" name="source_players" value={source.players.join(',')} />
              <span className="min-w-0 text-sm">
                <span className="block font-semibold">Önceki maçın kadrosunu kopyala</span>
                <span className="block text-gray-600">
                  Kaynak: {formatDay(source.date)} · {formatTime(source.date)}
                </span>
                <span className="mt-1 flex flex-wrap gap-1.5 text-xs font-semibold">
                  <span className="rounded-full bg-blue-100 px-2 py-0.5 text-blue-800">Mavi {source.blue}</span>
                  <span className="rounded-full bg-orange-100 px-2 py-0.5 text-orange-800">Turuncu {source.orange}</span>
                  <span className="rounded-full bg-gray-200 px-2 py-0.5 text-gray-700">Yedek {source.subs}</span>
                  <span className="rounded-full bg-green-100 px-2 py-0.5 text-green-800">Toplam {source.total} oyuncu</span>
                </span>
                <span className="mt-1 block text-xs text-gray-500">Gelemeyecekler, pasif oyuncular ve maç sonucu kopyalanmaz.</span>
              </span>
            </label>
          )}
        </Form>
      </section>

      {selected && <MatchEditor match={selected} players={players} stats={stats} />}

      <section className="card space-y-2">
        <h2 className="font-bold">Maçlar</h2>
        {matches.length === 0 && <p className="text-sm text-gray-500">Henüz maç yok. Yukarıdan ilk maçı oluşturabilirsiniz.</p>}
        {matches.map((m) => (
          <Link
            key={m.id}
            href={`/admin?mac=${m.id}#secili`}
            aria-current={m.id === selected?.id ? 'true' : undefined}
            className={`flex min-h-11 items-center justify-between gap-2 rounded-xl border p-3 hover:bg-gray-50 focus-visible:outline-2 focus-visible:outline-green-800 ${m.id === selected?.id ? 'border-green-800 bg-green-50' : 'border-gray-200'}`}
          >
            <span>
              <span className="block text-sm font-medium">
                {formatDate(m.match_date)} · {formatTime(m.match_date)}
              </span>
              {m.result && (
                <span className="text-xs">
                  <ResultText result={m.result} />
                </span>
              )}
            </span>
            <StatusBadge status={m.status} />
          </Link>
        ))}
      </section>

      <section className="card space-y-2">
        <h2 className="font-bold">
          Oyuncu Havuzu ({players.filter((p) => p.is_active).length} aktif / {players.length})
        </h2>
        {players.length === 0 && <p className="text-sm text-gray-500">Henüz kayıtlı oyuncu yok.</p>}
        {players.map((p) => (
          <Form key={p.id} action={togglePlayer} className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 py-1">
            <input type="hidden" name="id" value={p.id} />
            <input type="hidden" name="active" value={p.is_active ? '0' : '1'} />
            <span className={`min-w-0 break-words ${p.is_active ? '' : 'text-gray-400 line-through'}`}>{fullName(p)}</span>
            <button className={`min-h-11 min-w-20 rounded-xl px-3 py-2 text-sm font-semibold ${p.is_active ? 'bg-green-100 text-green-800' : 'bg-gray-200 text-gray-600'}`}>
              {p.is_active ? 'Aktif' : 'Pasif'}
            </button>
          </Form>
        ))}
      </section>

      {/* Yalnızca açık anahtar istemciye verilir; özel anahtar sunucuda kalır. */}
      <PushSettings
        publicKey={getPushConfig()?.publicKey ?? null}
        save={savePushSubscription}
        remove={removePushSubscription}
        status={pushStatus}
        test={sendTestPush}
      />
      <NotificationPrefs initial={prefs} save={saveNotificationPrefs} />
    </>
  );
}

function AdminLogin() {
  return (
    <div className="card space-y-4">
      <h1 className="text-xl font-bold">Admin Girişi</h1>
      <Form action={adminLogin} className="space-y-3">
        <label className="block">
          <span className="label">Kullanıcı adı</span>
          <input name="username" required autoComplete="username" className="input" />
        </label>
        <label className="block">
          <span className="label">Şifre</span>
          <input name="password" type="password" required autoComplete="current-password" className="input" />
        </label>
        <button className="btn w-full">Giriş Yap</button>
      </Form>
    </div>
  );
}

function MatchEditor({ match, players, stats }: { match: NonNullable<Awaited<ReturnType<typeof getMatch>>>; players: Player[]; stats: AdminStatsRow[] | null }) {
  const completed = match.status === 'COMPLETED';
  const inRoster = new Set(match.match_players.map((r) => r.player_id));
  const initial = Object.fromEntries(match.match_players.map((r) => [r.player_id, r.team])) as Record<number, Team>;
  // Pasif oyuncular yalnızca zaten kadrodaysa listelenir (yeni kadroya eklenemezler).
  const pool = players.filter((p) => p.is_active || inRoster.has(p.id)).map((p) => ({ id: p.id, name: fullName(p) }));

  return (
    <section id="secili" className="card space-y-5 ring-2 ring-green-800">
      <div className="flex items-start justify-between gap-2">
        <h2 className="font-bold">
          Seçili Maç: {formatDate(match.match_date)} · {formatTime(match.match_date)}
        </h2>
        <StatusBadge status={match.status} />
      </div>

      <Form action={updateMatchDate} className="flex flex-wrap gap-2">
        <input type="hidden" name="id" value={match.id} />
        <input
          type="datetime-local"
          name="match_date"
          aria-label="Maç tarihi ve saati (İstanbul)"
          required
          defaultValue={toLocalInput(new Date(match.match_date))}
          className="input flex-1 basis-48"
        />
        <button className="btn-light">Tarihi Güncelle</button>
      </Form>

      {!completed && (
        <Form
          action={setMatchStatus}
          confirm={match.status === 'SCHEDULED' ? 'Maç iptal edilecek. Emin misiniz?' : undefined}
        >
          <input type="hidden" name="id" value={match.id} />
          <input type="hidden" name="status" value={match.status === 'SCHEDULED' ? 'CANCELLED' : 'SCHEDULED'} />
          {match.status === 'SCHEDULED' ? (
            <button className="btn w-full bg-red-600 hover:bg-red-700">Maçı İptal Et</button>
          ) : (
            <button className="btn w-full">Maçı Tekrar Planla</button>
          )}
        </Form>
      )}

      <MatchTools
        key={match.id}
        matchId={match.id}
        version={match.roster_version}
        completed={completed}
        cancelled={match.status === 'CANCELLED'}
        started={hasStarted(match.match_date)}
        result={match.result}
        players={pool}
        initial={initial}
        saveRoster={saveRoster}
        shareRoster={shareRoster}
        setResult={setResult}
      />
      {stats && <AdminStats matchId={match.id} rows={stats} />}
    </section>
  );
}
