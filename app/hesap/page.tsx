import { logout, playerLogin } from '@/app/actions';
import { Form } from '@/components/client';
import { db, must } from '@/lib/db';
import { fullName } from '@/lib/queries';
import { getViewer } from '@/lib/session';

export default async function AccountPage() {
  const viewer = await getViewer();

  if (viewer.playerId || viewer.admin) {
    const player: { first_name: string; last_name: string } | null = viewer.playerId
      ? must(await db().from('players').select('first_name, last_name').eq('id', viewer.playerId).maybeSingle())
      : null;
    return (
      <div className="card space-y-4">
        <h1 className="text-xl font-bold">Hesabım</h1>
        {player && <p>Hoş geldin, <strong>{fullName(player)}</strong>.</p>}
        {viewer.admin && <p className="text-sm text-gray-600">Admin olarak giriş yaptınız.</p>}
        <form action={logout}>
          <button className="btn-light w-full">Çıkış Yap</button>
        </form>
      </div>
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
