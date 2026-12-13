import Link from 'next/link';
import { adminLogin, createMatch, saveRoster, setMatchStatus, setResult, togglePlayer, updateMatchDate } from '@/app/actions';
import { Form, RosterEditor } from '@/components/client';
import { ResultText, StatusBadge } from '@/components/ui';
import { db, must } from '@/lib/db';
import { fullName, getMatch } from '@/lib/queries';
import { getViewer } from '@/lib/session';
import { formatDate, formatTime, fromLocalInput, nextWednesday, toLocalInput, type Result, type Status, type Team } from '@/lib/utils';

type Player = { id: number; first_name: string; last_name: string; is_active: boolean };

export default async function AdminPage({ searchParams }: PageProps<'/admin'>) {
  if (!(await getViewer()).admin) return <AdminLogin />;

  const selectedId = Number((await searchParams).mac);
  const [matches, players, selected]: [{ id: number; match_date: string; status: Status; result: Result | null }[], Player[], Awaited<ReturnType<typeof getMatch>>] =
    await Promise.all([
      db().from('matches').select('id, match_date, status, result').order('match_date', { ascending: false }).then(must),
      db().from('players').select('id, first_name, last_name, is_active').then(must),
      selectedId ? getMatch(selectedId) : null,
    ]);
  players.sort((a, b) => fullName(a).localeCompare(fullName(b), 'tr'));
  // Varsayılan: maçı olmayan ilk çarşamba 22.00 (tek tuşla yeni maç).
  const taken = new Set(matches.map((m) => toLocalInput(new Date(m.match_date))));
  let defaultDate = nextWednesday();
  while (taken.has(defaultDate)) defaultDate = nextWednesday(fromLocalInput(defaultDate)!);

  return (
    <>
      <h1 className="px-1 text-xl font-bold">Yönetim Paneli</h1>

      <section className="card space-y-3">
        <h2 className="font-bold">Yeni Maç Oluştur</h2>
        <Form action={createMatch} className="flex flex-wrap gap-2">
          <input key={defaultDate} type="datetime-local" name="match_date" required defaultValue={defaultDate} className="input flex-1" />
          <button className="btn">Maç Oluştur</button>
        </Form>
      </section>

      {selected && <MatchEditor match={selected} players={players} />}

      <section className="card space-y-2">
        <h2 className="font-bold">Maçlar</h2>
        {matches.length === 0 && <p className="text-sm text-gray-500">Henüz maç yok.</p>}
        {matches.map((m) => (
          <Link
            key={m.id}
            href={`/admin?mac=${m.id}`}
            className={`flex items-center justify-between gap-2 rounded-lg border p-3 ${m.id === selected?.id ? 'border-green-800 bg-green-50' : 'border-gray-200'}`}
          >
            <span>
              <span className="block text-sm font-medium">
                {formatDate(m.match_date)} {formatTime(m.match_date)}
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
            <span className={p.is_active ? '' : 'text-gray-400 line-through'}>{fullName(p)}</span>
            <button className={`rounded-lg px-3 py-2 text-sm font-semibold ${p.is_active ? 'bg-green-100 text-green-800' : 'bg-gray-200 text-gray-600'}`}>
              {p.is_active ? 'Aktif' : 'Pasif'}
            </button>
          </Form>
        ))}
      </section>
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

function MatchEditor({ match, players }: { match: NonNullable<Awaited<ReturnType<typeof getMatch>>>; players: Player[] }) {
  const completed = match.status === 'COMPLETED';
  const inRoster = new Set(match.match_players.map((r) => r.player_id));
  const initial = Object.fromEntries(match.match_players.map((r) => [r.player_id, r.team])) as Record<number, Team>;
  // Kadrodakiler önce, sonra aktif oyuncular; pasif oyuncular yalnızca kadrodaysa listelenir.
  const pool = players
    .filter((p) => p.is_active || inRoster.has(p.id))
    .sort((a, b) => Number(inRoster.has(b.id)) - Number(inRoster.has(a.id)))
    .map((p) => ({ id: p.id, name: fullName(p) }));

  return (
    <section className="card space-y-4 border-2 border-green-800">
      <div className="flex items-start justify-between gap-2">
        <h2 className="font-bold">
          Seçili Maç: {formatDate(match.match_date)} {formatTime(match.match_date)}
        </h2>
        <StatusBadge status={match.status} />
      </div>

      <Form action={updateMatchDate} className="flex flex-wrap gap-2">
        <input type="hidden" name="id" value={match.id} />
        <input type="datetime-local" name="match_date" required defaultValue={toLocalInput(new Date(match.match_date))} className="input flex-1" />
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
            <button className="w-full rounded-lg bg-red-600 px-4 py-3 font-semibold text-white">Maçı İptal Et</button>
          ) : (
            <button className="btn w-full">Maçı Tekrar Planla</button>
          )}
        </Form>
      )}

      {match.status !== 'CANCELLED' && (
        <div className="space-y-2">
          <h3 className="font-semibold">{completed ? 'Sonucu Düzelt' : 'Maç Sonucu'}</h3>
          {match.result && (
            <p className="text-sm">
              Mevcut sonuç: <ResultText result={match.result} />
            </p>
          )}
          <Form action={setResult} confirm={completed ? 'Maç sonucu değiştirilecek. Emin misiniz?' : 'Sonuç kaydedilecek. Emin misiniz?'} className="grid grid-cols-3 gap-2">
            <input type="hidden" name="id" value={match.id} />
            <button name="result" value="BLUE" className="rounded-lg bg-blue-600 px-2 py-3 text-sm font-semibold text-white">Mavi Kazandı</button>
            <button name="result" value="DRAW" className="rounded-lg bg-gray-600 px-2 py-3 text-sm font-semibold text-white">Beraberlik</button>
            <button name="result" value="ORANGE" className="rounded-lg bg-orange-500 px-2 py-3 text-sm font-semibold text-white">Turuncu Kazandı</button>
          </Form>
        </div>
      )}

      <div className="space-y-2">
        <h3 className="font-semibold">{completed ? 'Kadro Düzeltme' : 'Takımlar ve Yedekler'}</h3>
        {completed && <p className="text-sm text-gray-600">Bu maç tamamlandı. Kadro değişikliği istatistikleri yeniden hesaplar; her iki takımda 7 oyuncu kalmalıdır.</p>}
        <RosterEditor key={match.id} matchId={match.id} completed={completed} players={pool} initial={initial} action={saveRoster} />
      </div>
    </section>
  );
}
