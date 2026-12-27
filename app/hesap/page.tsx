import Link from 'next/link';
import { logout, playerLogin } from '@/app/actions';
import { CardEditor } from '@/components/card-editor';
import { Form } from '@/components/client';
import { MyMatchStats } from '@/components/match-stats';
import { Disclosure } from '@/components/stats';
import { LogoutButton } from '@/components/push';
import { overallRating } from '@/lib/cards';
import { db, must } from '@/lib/db';
import { getOwnCard, getOwnMatchStats } from '@/lib/queries';
import { outcomeText, type OwnMatchStats } from '@/lib/stats';
import { formatDay, formatWeekday, fullName, TEAM_TEXT } from '@/lib/utils';
import { getViewer } from '@/lib/session';

export default async function AccountPage() {
  const viewer = await getViewer();

  if (viewer.playerId || viewer.admin) {
    const player: { first_name: string; last_name: string } | null = viewer.playerId
      ? must(await db().from('players').select('first_name, last_name').eq('id', viewer.playerId).maybeSingle())
      : null;
    const [card, matchStats] = viewer.playerId ? await Promise.all([getOwnCard(viewer.playerId), getOwnMatchStats(viewer.playerId)]) : [null, []];
    const complete = card?.primary_position && card.preferred_foot && overallRating(card.primary_position, card.values) !== null;
    return (
      <>
        <div className="card space-y-4">
          <h1 className="text-xl font-bold">Hesabım</h1>
          {player && (
            <p>
              Hoş geldin, <strong>{fullName(player)}</strong>.
            </p>
          )}
          {viewer.admin && <p className="text-sm text-gray-600">Admin olarak giriş yaptınız.</p>}
          {viewer.playerId && (
            <Link href={`/oyuncular/${viewer.playerId}`} className="inline-block font-medium text-green-800 underline">
              Oyuncu kartımı görüntüle
            </Link>
          )}
          <LogoutButton logout={logout} />
        </div>
        {player && card && viewer.playerId && (
          <section id="oyuncu-karti" className="card scroll-mt-28 space-y-4" aria-labelledby="kart-baslik">
            <h2 id="kart-baslik" className="text-lg font-bold">
              Oyuncu Kartım
            </h2>
            {!complete && (
              <div className="rounded-xl bg-lime-50 p-3 ring-1 ring-lime-300">
                <p className="font-bold">⚽ Oyuncu kartını tamamla!</p>
                <p className="text-sm text-gray-700">Daha dengeli takımlar oluşturabilmemiz için oyun özelliklerini belirle.</p>
                {!card.primary_position && (
                  <a href="#kart-formu" className="btn mt-2 w-full sm:w-auto">
                    Oyuncu Kartımı Oluştur
                  </a>
                )}
              </div>
            )}
            <div id="kart-formu" className="scroll-mt-28">
              <CardEditor
                first={player.first_name}
                last={player.last_name}
                nickname={card.nickname}
                jersey={card.jersey_number}
                primary={card.primary_position}
                secondary={card.secondary_position}
                foot={card.preferred_foot}
                version={card.version}
                values={card.values}
                locked={card.locked}
              />
            </div>
          </section>
        )}
        {player && matchStats.length > 0 && <MatchStatsSection rows={matchStats} />}
      </>
    );
  }

  return (
    <div className="card space-y-4">
      <div>
        <h1 className="text-xl font-bold">Giriş Yap / Kayıt Ol</h1>
        <p className="text-sm text-gray-600">İlk kez giriyorsanız kaydınız otomatik oluşturulur.</p>
      </div>
      <Form action={playerLogin} className="space-y-3">
        <label className="block">
          <span className="label">Ad</span>
          <input name="first_name" required maxLength={50} autoComplete="given-name" className="input" />
        </label>
        <label className="block">
          <span className="label">Soyad</span>
          <input name="last_name" required maxLength={50} autoComplete="family-name" className="input" />
        </label>
        <label className="block">
          <span className="label">Telefon numarası</span>
          <input name="phone" type="tel" required maxLength={20} placeholder="05XX XXX XX XX" autoComplete="tel" className="input" />
        </label>
        <button className="btn w-full">Giriş Yap / Kayıt Ol</button>
      </Form>
      <p className="text-xs text-gray-500">
        Telefon numaranız yalnızca sizi tanımak ve aynı kişinin iki kez kayıt olmasını önlemek için saklanır. Diğer oyunculara gösterilmez.
      </p>
    </div>
  );
}

/**
 * Oyuncunun istatistik girebileceği maçlar (tamamlanmış, Mavi/Turuncu oynadığı). Girilmemiş maçlar vurgulanır ve
 * hatırlatma gösterilir; ilk eksik maç açık gelir. Hiçbir şeyi engellemez, otomatik açılan pencere yoktur.
 */
function MatchStatsSection({ rows }: { rows: OwnMatchStats[] }) {
  const pending = rows.filter((r) => !r.submitted);
  return (
    <section id="mac-istatistikleri" className="card scroll-mt-28 space-y-3" aria-labelledby="mac-istatistik-baslik">
      <h2 id="mac-istatistik-baslik" className="text-lg font-bold">
        Maç İstatistiklerim
      </h2>
      {pending.length > 0 && (
        <div className="rounded-xl bg-lime-50 p-3 ring-1 ring-lime-300">
          <p className="font-bold">⚽ Henüz istatistiklerini girmediğin maçlar var.</p>
          <p className="text-sm text-gray-700">İstatistik bekleyen maç: {pending.length}</p>
          <a href={`#mac-${pending[0].match_id}`} className="btn mt-2 w-full sm:w-auto">
            İstatistiklerimi Gir
          </a>
        </div>
      )}
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.match_id} id={`mac-${r.match_id}`} className="scroll-mt-28">
            <Disclosure
              defaultOpen={r === pending[0]}
              className={`group rounded-xl border ${r.submitted ? 'border-gray-200' : 'border-amber-300 bg-amber-50/50'}`}
              summary={
              <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 focus-visible:outline-2 focus-visible:outline-green-800">
                <span className="min-w-0">
                  <span className="block font-semibold">
                    {formatDay(r.match_date)} {formatWeekday(r.match_date)}
                  </span>
                  <span className="block text-sm text-gray-600">
                    {TEAM_TEXT[r.team]} · {outcomeText(r.team, r.result)}
                  </span>
                </span>
                <span className="flex items-center gap-2 text-sm">
                  {r.submitted ? (
                    <>
                      <span className="tabular-nums">
                        ⚽ {r.goals} · 👟 {r.assists}
                      </span>
                      <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-800">Kaydedildi</span>
                      <span className="font-semibold text-green-800 group-open:hidden">Düzenle</span>
                    </>
                  ) : (
                    <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900">İstatistik Gir</span>
                  )}
                </span>
              </summary>
              }
            >
              <div className="border-t border-gray-100 p-3">
                <MyMatchStats row={r} heading={false} />
              </div>
            </Disclosure>
          </li>
        ))}
      </ul>
    </section>
  );
}
