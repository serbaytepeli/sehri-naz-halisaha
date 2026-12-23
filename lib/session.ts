import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import {
  adminFingerprint,
  adminSessionValid,
  hashKey,
  safeEqual,
  SESSION_MAX_AGE,
  signToken,
  verifyToken,
  type AdminRow,
  type Role,
} from '@/lib/crypto';
import { db, must } from '@/lib/db';

const COOKIE: Record<Role, string> = { player: 'oturum', admin: 'yonetici' };

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error('SESSION_SECRET en az 32 karakter olmalıdır.');
  return s;
}

/** Admin oturumu için id ve şifre hash'i verilir; parmak izi şifre değişince oturumu geçersiz kılar. */
export async function setSession(role: Role, id?: number, passwordHash?: string) {
  const exp = Date.now() + SESSION_MAX_AGE[role] * 1000;
  const f = passwordHash ? adminFingerprint(passwordHash, secret()) : undefined;
  (await cookies()).set(COOKIE[role], signToken({ r: role, id, f, exp }, secret()), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_MAX_AGE[role],
  });
}

export async function clearSessions() {
  const c = await cookies();
  c.delete(COOKIE.player);
  c.delete(COOKIE.admin);
  c.delete(DEVICE);
}

/**
 * Bu cihazın bildirim aboneliği (push_subscriptions.id), imzalı ve httpOnly çerezde. Çıkışta bu cihazın aboneliğini
 * silmek için kullanılır (paylaşılan cihazda çıkış yapan adminin bildirimleri o cihaza gelmeye devam etmez).
 * İmza sayesinde çerez değiştirilerek başka bir aboneliğin id'si verilemez.
 */
const DEVICE = 'bildirim';
const deviceSig = (id: number) => hashKey(`push:${id}`, secret());

export async function setDeviceSubscription(id: number) {
  (await cookies()).set(DEVICE, `${id}.${deviceSig(id)}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24 * 400,
  });
}

export async function deviceSubscription(): Promise<number | null> {
  const [id, sig] = ((await cookies()).get(DEVICE)?.value ?? '').split('.');
  const n = Number(id);
  return Number.isSafeInteger(n) && n > 0 && typeof sig === 'string' && safeEqual(sig, deviceSig(n)) ? n : null;
}

/** Admin oturumu her istekte veritabanından doğrulanır: hesap aktif ve şifre değişmemiş olmalı. Geçerliyse admin id'si. */
async function adminValid(token: string | undefined): Promise<number | null> {
  const p = verifyToken(token, 'admin', secret());
  if (!p || typeof p.id !== 'number') return null; // admin id'si olmayan eski oturumlar yeniden giriş ister
  try {
    const row = must<AdminRow | null>(
      await db().from('admins').select('id, password_hash, is_active').eq('id', p.id).maybeSingle(),
    );
    return adminSessionValid(p, row, secret()) ? p.id : null;
  } catch {
    return null; // doğrulanamazsa yetki verilmez
  }
}

export const getViewer = cache(async () => {
  const c = await cookies();
  const player = verifyToken(c.get(COOKIE.player)?.value, 'player', secret());
  const adminId = await adminValid(c.get(COOKIE.admin)?.value);
  return { playerId: player?.id ?? null, admin: adminId !== null, adminId };
});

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
