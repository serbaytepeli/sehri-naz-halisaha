import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { CalibrationEditor } from '@/components/card-editor';
import { CardHeader } from '@/components/cards';
import { getCalibration } from '@/lib/queries';
import { getViewer } from '@/lib/session';
import { formatDate } from '@/lib/utils';

/**
 * Admin kalibrasyonu: oyuncunun kendi değeri, admin değeri ve etkin değer. Bu bilgiler yalnızca bu admin sayfasında
 * gösterilir; herkese açık kartta yalnızca etkin değerler görünür.
 */
export default async function CalibrationPage({ params }: PageProps<'/admin/oyuncular/[id]'>) {
  if (!(await getViewer()).admin) redirect('/admin');
  const c = await getCalibration(Number((await params).id));
  if (!c) notFound();
  const position = c.card.primary_position;
  const last = c.skills.map((s) => s.admin_at).filter((x): x is string => !!x).sort().at(-1);

  return (
    <>
      <Link href="/admin/oyuncular" className="inline-flex min-h-11 items-center px-1 text-sm font-medium text-green-800 hover:underline">
        ‹ Oyuncu Kartları
      </Link>
      <CardHeader first={c.first_name} last={c.last_name} card={c.card} />
      <section className="card space-y-3">
        <h2 className="font-bold">Kalibrasyon</h2>
        <p className="text-sm text-gray-600">
          Bir beceriye değer verirseniz kartta o değer görünür ve oyuncu bu beceriyi değiştiremez. “—” seçip kaydederseniz oyuncunun kendi değeri geri gelir.
        </p>
        {last && <p className="text-xs text-gray-500">Son kalibrasyon: {formatDate(last)}</p>}
        {position ? (
          <CalibrationEditor
            playerId={c.id}
            first={c.first_name}
            last={c.last_name}
            version={c.version}
            position={position}
            rows={c.skills.map(({ skill, self, admin }) => ({ skill, self, admin }))}
          />
        ) : (
          <p className="text-sm text-gray-500">Oyuncu henüz mevki seçmedi.</p>
        )}
      </section>
    </>
  );
}
