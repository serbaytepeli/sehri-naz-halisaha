-- PR #3: Birden fazla admin. Yalnızca yeni tablo ekler; mevcut tablolara ve verilere dokunmaz.
-- Adminler Supabase SQL Editor'dan yönetilir (README §7). Uygulama tabloyu yalnızca okur.

create table if not exists admins (
  id bigint generated always as identity primary key,
  username text not null unique
    check (username = btrim(username) and char_length(username) between 1 and 64),
  -- Yalnızca `npm run hash-password` çıktısı kabul edilir; düz şifre kaydedilemez.
  password_hash text not null
    check (password_hash ~ '^scrypt:[A-Za-z0-9_-]{16,}:[A-Za-z0-9_-]{32,}$'),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- RLS açık ve politika yok: anon/authenticated istemciler hiçbir satıra erişemez.
alter table admins enable row level security;
revoke all on admins from public, anon, authenticated;
-- Sunucu (service_role) yalnızca okur; ekleme/güncelleme SQL Editor'dan yapılır.
revoke all on admins from service_role;
grant select on admins to service_role;
