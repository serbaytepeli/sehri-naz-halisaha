import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { hashKey, signToken, verifyToken, type Role } from '@/lib/crypto';

const COOKIE: Record<Role, string> = { player: 'oturum', admin: 'yonetici' };
const MAX_AGE: Record<Role, number> = { player: 60 * 60 * 24 * 365, admin: 60 * 60 * 12 };

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error('SESSION_SECRET en az 32 karakter olmalıdır.');
  return s;
}

export async function setSession(role: Role, id?: number) {
  const exp = Date.now() + MAX_AGE[role] * 1000;
  (await cookies()).set(COOKIE[role], signToken({ r: role, id, exp }, secret()), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: MAX_AGE[role],
  });
}

export async function clearSessions() {
  const c = await cookies();
  c.delete(COOKIE.player);
  c.delete(COOKIE.admin);
}

export async function getViewer() {
  const c = await cookies();
  const player = verifyToken(c.get(COOKIE.player)?.value, 'player', secret());
  const admin = verifyToken(c.get(COOKIE.admin)?.value, 'admin', secret());
  return { playerId: player?.id ?? null, admin: admin !== null };
}

/** Oyuncu veya admin girişi yoksa giriş sayfasına yönlendirir. */
export async function requireViewer() {
  const v = await getViewer();
  if (!v.playerId && !v.admin) redirect('/hesap');
  return v;
}

/** Hız sınırı anahtarı için IP'nin hash'i (IP saklanmaz). */
export async function clientKey(prefix: string): Promise<string> {
  const h = await headers();
  const ip = h.get('x-forwarded-for')?.split(',')[0].trim() || h.get('x-real-ip') || 'bilinmiyor';
  return `${prefix}:${hashKey(ip, secret())}`;
}
