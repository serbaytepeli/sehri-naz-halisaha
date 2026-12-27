import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CardHeader, FormRow, SkillBars, StatsGrid } from '@/components/cards';
import { GoalStats } from '@/components/match-stats';
import { getPlayerProfile } from '@/lib/queries';
import { requireViewer } from '@/lib/session';

/**
 * Oyuncu kartı: herkes (oyuncunun kendisi dahil) aynı etkin puanları ve aynı genel ortalamayı görür.
 * Kalibrasyon bilgisi bu sayfaya hiç gelmez (player_cards_public).
 */
export default async function PlayerPage({ params }: PageProps<'/oyuncular/[id]'>) {
  const { playerId } = await requireViewer();
  const p = await getPlayerProfile(Number((await params).id));
  if (!p) notFound();
  const card = p.card;
  const mine = playerId === p.id;

  return (
    <>
      <Link href="/oyuncular" className="inline-flex min-h-11 items-center px-1 text-sm font-medium text-green-800 hover:underline">
        ‹ Oyuncular
      </Link>
      <CardHeader first={p.first_name} last={p.last_name} card={card} />
      {card?.primary_position ? (
        <section className="card space-y-3" aria-labelledby="beceriler">
          <h2 id="beceriler" className="font-bold">
            Beceriler
          </h2>
          <SkillBars position={card.primary_position} values={card.skills} />
          {!card.completed && <p className="text-sm text-gray-500">Kart henüz tamamlanmadı; genel ortalama tüm beceriler girildiğinde görünür.</p>}
        </section>
      ) : (
        <section className="card space-y-2 text-center">
          <p className="text-gray-600">Oyuncu kartı henüz oluşturulmadı.</p>
          {mine && (
            <Link href="/hesap#oyuncu-karti" className="btn">
              Oyuncu Kartımı Oluştur
            </Link>
          )}
        </section>
      )}
      <section className="card space-y-3" aria-labelledby="istatistik">
        <h2 id="istatistik" className="font-bold">
          İstatistikler
        </h2>
        {p.stats.played ? (
          <StatsGrid stats={p.stats} />
        ) : (
          <p className="text-sm text-gray-500">Henüz tamamlanan bir maçta oynamadı. İlk maçtan sonra istatistikler burada görünecek.</p>
        )}
        <div>
          <h3 className="mb-1.5 text-sm font-semibold text-gray-700">Son 5 Maç</h3>
          <FormRow form={p.form} />
        </div>
      </section>
      {/* Maç istatistikleri beceri puanlarından ayrıdır: gol/asist genel ortalamayı veya becerileri değiştirmez. */}
      <section className="card space-y-3" aria-labelledby="gol-asist">
        <h2 id="gol-asist" className="font-bold">
          Gol ve Asist İstatistikleri
        </h2>
        <GoalStats played={p.stats.played} goals={p.goals} />
        {mine && (
          <Link href="/hesap#mac-istatistikleri" className="inline-block text-sm font-medium text-green-800 underline">
            Maç istatistiklerimi gir veya düzenle
          </Link>
        )}
      </section>
      {mine && card?.primary_position && (
        <Link href="/hesap#oyuncu-karti" className="btn-light w-full">
          Kartımı Düzenle
        </Link>
      )}
    </>
  );
}
