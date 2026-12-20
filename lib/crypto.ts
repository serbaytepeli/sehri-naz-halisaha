import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export type Role = 'player' | 'admin';
/** f: admin oturumunda şifre hash'inin parmak izi (şifre değişince oturum geçersiz olur). */
export type TokenPayload = { r: Role; id?: number; f?: string; exp: number };
export type AdminRow = { id: number; password_hash: string; is_active: boolean };

/** Oturum süreleri (saniye). Oyuncu girişi doğrulamasız olduğu için kısa tutulur: haftalık maç için 30 gün yeterli. */
export const SESSION_MAX_AGE: Record<Role, number> = { player: 60 * 60 * 24 * 30, admin: 60 * 60 * 12 };

function hmac(data: string, secret: string): string {
  return createHmac('sha256', secret).update(data).digest('base64url');
}

export function safeEqual(a: string, b: string): boolean {
  const x = createHash('sha256').update(a).digest();
  const y = createHash('sha256').update(b).digest();
  return timingSafeEqual(x, y);
}

/** İmzalı, süreli oturum belirteci. */
export function signToken(payload: TokenPayload, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${hmac(body, secret)}`;
}

/** İmza, süre ve rol doğrulanır; oyuncu belirteci asla admin olarak kabul edilmez. */
export function verifyToken(token: string | undefined, role: Role, secret: string): TokenPayload | null {
  const [body, sig] = token?.split('.') ?? [];
  if (!body || !sig || !safeEqual(sig, hmac(body, secret))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString()) as TokenPayload;
    return p.r === role && p.exp > Date.now() ? p : null;
  } catch {
    return null;
  }
}

// scrypt ile şifre hash'i. Biçim: scrypt:<salt>:<hash> ("$" karakteri .env dosyalarında sorun çıkardığı için kullanılmaz).
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  return `scrypt:${salt.toString('base64url')}:${scryptSync(password, salt, 32).toString('base64url')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [alg, salt, hash] = stored.split(':');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const actual = scryptSync(password, Buffer.from(salt, 'base64url'), 32);
  const expected = Buffer.from(hash, 'base64url');
  return expected.length === actual.length && timingSafeEqual(actual, expected);
}

/** IP adresini saklamamak için kısa hash. */
export function hashKey(value: string, secret: string): string {
  return hmac(value, secret).slice(0, 22);
}

/** Şifre hash'ine bağlı kısa parmak izi; hash'in kendisi çereze yazılmaz. */
export function adminFingerprint(passwordHash: string, secret: string): string {
  return hmac(`admin:${passwordHash}`, secret).slice(0, 22);
}

// Kullanıcı bulunamazsa da scrypt çalışsın diye rastgele bir şifrenin hash'i (zamanlama farkı oluşmasın).
const DUMMY_HASH = 'scrypt:UdGWImoRokxMFUAflV_UKQ:RFGMqd-j6tJa6jMCl7fFmXa-IYnz3nXljQy4IzPR44U';

/** Giriş: kayıt var, aktif ve şifre doğru olmalı. */
export function checkAdminLogin(row: AdminRow | null, password: string): row is AdminRow {
  const passwordOk = verifyPassword(password, row?.password_hash ?? DUMMY_HASH);
  return row !== null && row.is_active && passwordOk;
}

/** Her admin isteğinde: oturumdaki admin hâlâ aktif ve şifresi değişmemiş olmalı. */
export function adminSessionValid(p: TokenPayload | null, row: AdminRow | null, secret: string): boolean {
  return (
    p !== null &&
    row !== null &&
    row.is_active === true &&
    p.id === row.id &&
    typeof p.f === 'string' &&
    safeEqual(p.f, adminFingerprint(row.password_hash, secret))
  );
}
