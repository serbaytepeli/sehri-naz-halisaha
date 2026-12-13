import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient | undefined;

/** Yalnızca sunucu tarafında kullanılır; service role anahtarı istemciye gönderilmez. */
export function db(): SupabaseClient {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('SUPABASE_URL ve SUPABASE_SERVICE_ROLE_KEY tanımlanmalıdır.');
  client ??= createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}

/** Kullanıcıya gösterilebilecek hata. */
export class UserError extends Error {}

/** Supabase yanıtındaki hatayı fırlatır; veritabanının Türkçe iş kuralı mesajları kullanıcıya iletilir. */
export function must<T>(res: { data: T | null; error: { code?: string; message: string } | null }): T {
  const e = res.error;
  if (!e) return res.data as T; // .maybeSingle() sorgularında null olabilir
  if (e.code === 'P0001') throw new UserError(e.message);
  if (e.code === '23505') throw new UserError('Bu tarih ve saatte zaten bir maç var.');
  console.error('Veritabanı hatası, kod:', e.code); // mesaj loglanmaz: kişisel veri içerebilir
  throw new Error('db');
}

export function errorMessage(e: unknown): string {
  return e instanceof UserError ? e.message : 'Bir hata oluştu. Lütfen tekrar deneyin.';
}
