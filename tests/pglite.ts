// PR #9 veritabanı testleri için ortak kurulum: tüm migration'lar gömülü PostgreSQL (PGlite) üzerinde, Supabase'deki
// gibi rollerle ve yeni nesnelere otomatik yetki varsayımıyla (migration'lar bunu geri almalı). Gerçek veritabanına bağlanmaz.
import { PGlite } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'node:fs';

const DIR = new URL('../supabase/migrations/', import.meta.url);
export const FILES = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
export const SQL: Record<string, string> = Object.fromEntries(FILES.map((f) => [f, readFileSync(new URL(f, DIR), 'utf8')]));
export const HASH = `scrypt:${'a'.repeat(22)}:${'b'.repeat(43)}`;

export async function setup(files = FILES) {
  const pg = new PGlite();
  await pg.exec('create role anon; create role authenticated; create role service_role bypassrls;');
  await pg.exec(`alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`);
  for (const f of files) await pg.exec(SQL[f]);
  const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await pg.query<T>(sql, params)).rows[0];
  const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await pg.query<T>(sql, params)).rows;
  let n = 0;
  const players = (count: number) =>
    Promise.all(
      Array.from({ length: count }, () => {
        const i = n++;
        return one<{ id: number }>('select player_login($1, $2, $3) as id', ['Oyuncu', `No${i}`, `5350000${String(i).padStart(3, '0')}`]).then((r) => Number(r.id));
      }),
    );
  const admin = async (username: string) =>
    Number((await one<{ id: number }>('insert into admins (username, password_hash) values ($1, $2) returning id', [username, HASH])).id);
  const future = (days = 7) => new Date(Date.now() + days * 86_400_000).toISOString();
  const match = async (date = future()) => Number((await one<{ id: number }>('insert into matches (match_date) values ($1) returning id', [date])).id);
  const version = async (m: number) => Number((await one<{ v: number }>('select roster_version as v from matches where id = $1', [m])).v);
  return { pg, one, rows, players, admin, match, version, future };
}
export type Db = Awaited<ReturnType<typeof setup>>;
