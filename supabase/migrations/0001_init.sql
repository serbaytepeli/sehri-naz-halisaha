-- Şehri Naz Halısaha Grubu - ilk şema
-- Supabase SQL Editor'da bir kez çalıştırılır.

create table players (
  id bigint generated always as identity primary key,
  first_name text not null check (char_length(first_name) between 1 and 50),
  last_name text not null check (char_length(last_name) between 1 and 50),
  phone text not null unique check (phone ~ '^5[0-9]{9}$'),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table matches (
  id bigint generated always as identity primary key,
  match_date timestamptz not null unique,
  status text not null default 'SCHEDULED' check (status in ('SCHEDULED', 'CANCELLED', 'COMPLETED')),
  result text check (result in ('BLUE', 'ORANGE', 'DRAW')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Sonuç yalnızca tamamlanmış maçta bulunur.
  check ((status = 'COMPLETED') = (result is not null))
);

create table match_players (
  id bigint generated always as identity primary key,
  match_id bigint not null references matches (id) on delete cascade,
  player_id bigint not null references players (id),
  team text not null check (team in ('BLUE', 'ORANGE', 'SUBSTITUTE')),
  unique (match_id, player_id)
);
create index match_players_player_idx on match_players (player_id);

-- Giriş denemelerini sınırlamak için yardımcı tablo (serverless ortamda kalıcı sayaç).
create table rate_limits (
  key text primary key,
  hits int not null,
  window_start timestamptz not null
);

-- RLS açık, hiç politika yok: anon/authenticated istemciler tablolara erişemez.
-- Uygulama yalnızca sunucu tarafında service role ile bağlanır.
alter table players enable row level security;
alter table matches enable row level security;
alter table match_players enable row level security;
alter table rate_limits enable row level security;

-- updated_at otomatik güncellenir.
create function touch_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;
create trigger matches_touch before update on matches for each row execute function touch_updated_at();

-- Takım başına en fazla 7 oyuncu. Maç satırı kilitlenir, böylece eşzamanlı eklemeler sıraya girer.
create function check_team_size() returns trigger language plpgsql as $$
begin
  if new.team in ('BLUE', 'ORANGE') then
    perform 1 from matches where id = new.match_id for update;
    if (select count(*) from match_players where match_id = new.match_id and team = new.team) > 7 then
      raise exception 'Bir takımda en fazla 7 oyuncu olabilir.';
    end if;
  end if;
  return null;
end $$;
create trigger match_players_team_size after insert or update on match_players
  for each row execute function check_team_size();

-- Kayıt / giriş: telefon yoksa kayıt açar, varsa ad-soyad eşleşmesini kontrol eder.
create function player_login(p_first text, p_last text, p_phone text) returns bigint
language plpgsql as $$
declare
  v players;
begin
  insert into players (first_name, last_name, phone) values (p_first, p_last, p_phone)
  on conflict (phone) do nothing
  returning * into v;
  if v.id is not null then
    return v.id;
  end if;
  select * into v from players where phone = p_phone;
  if v.first_name = p_first and v.last_name = p_last then
    return v.id;
  end if;
  raise exception 'Bu telefon numarası farklı bir ad soyad ile kayıtlı. Bilgilerinizi kontrol edin.';
end $$;

-- Kadroyu tek seferde, atomik olarak kaydeder.
-- Tamamlanmış maçın kadrosu yalnızca p_correction = true ile değiştirilebilir.
create function save_roster(p_match bigint, p_blue bigint[], p_orange bigint[], p_subs bigint[], p_correction boolean)
returns void language plpgsql as $$
declare
  v_status text;
  v_all bigint[] := coalesce(p_blue, '{}') || coalesce(p_orange, '{}') || coalesce(p_subs, '{}');
begin
  select status into v_status from matches where id = p_match for update;
  if v_status is null then
    raise exception 'Maç bulunamadı.';
  end if;
  if v_status = 'COMPLETED' and not p_correction then
    raise exception 'Tamamlanmış maçın kadrosu yalnızca düzeltme işlemiyle değiştirilebilir.';
  end if;
  if cardinality(v_all) <> (select count(distinct x) from unnest(v_all) x) then
    raise exception 'Bir oyuncu aynı maçta yalnızca bir listede bulunabilir.';
  end if;
  -- Kadroya yeni eklenen oyuncu aktif olmalı; zaten kadroda olan pasif oyuncular (geçmiş kayıtlar) korunur.
  if exists (
    select 1 from players p
    where p.id = any (v_all) and not p.is_active
      and not exists (select 1 from match_players mp where mp.match_id = p_match and mp.player_id = p.id)
  ) then
    raise exception 'Pasif oyuncu kadroya eklenemez.';
  end if;
  if cardinality(coalesce(p_blue, '{}')) > 7 or cardinality(coalesce(p_orange, '{}')) > 7 then
    raise exception 'Bir takımda en fazla 7 oyuncu olabilir.';
  end if;
  if v_status = 'COMPLETED' and (cardinality(coalesce(p_blue, '{}')) <> 7 or cardinality(coalesce(p_orange, '{}')) <> 7) then
    raise exception 'Tamamlanmış maçta her iki takımda da 7 oyuncu olmalıdır.';
  end if;

  delete from match_players where match_id = p_match;
  insert into match_players (match_id, player_id, team)
    select p_match, unnest(coalesce(p_blue, '{}')), 'BLUE'
    union all select p_match, unnest(coalesce(p_orange, '{}')), 'ORANGE'
    union all select p_match, unnest(coalesce(p_subs, '{}')), 'SUBSTITUTE';
  update matches set updated_at = now() where id = p_match;
end $$;

-- Sonucu girer veya düzeltir. İstatistikler bu tablolardan hesaplandığı için tekrar kayıt mükerrer sayım yapmaz.
create function set_result(p_match bigint, p_result text) returns void
language plpgsql as $$
declare
  v_status text;
begin
  select status into v_status from matches where id = p_match for update;
  if v_status is null then
    raise exception 'Maç bulunamadı.';
  end if;
  if v_status = 'CANCELLED' then
    raise exception 'İptal edilmiş maça sonuç girilemez.';
  end if;
  if (select count(*) from match_players where match_id = p_match and team = 'BLUE') <> 7
     or (select count(*) from match_players where match_id = p_match and team = 'ORANGE') <> 7 then
    raise exception 'Sonuç girmek için her iki takımda da 7 oyuncu olmalıdır.';
  end if;
  update matches set status = 'COMPLETED', result = p_result where id = p_match;
end $$;

-- Basit, kalıcı hız sınırı. İzin verilirse true döner.
create function hit_rate_limit(p_key text, p_max int, p_window_seconds int) returns boolean
language plpgsql as $$
declare
  v_hits int;
begin
  delete from rate_limits where window_start < now() - interval '1 day';
  insert into rate_limits as r (key, hits, window_start) values (p_key, 1, now())
  on conflict (key) do update set
    hits = case when r.window_start < now() - make_interval(secs => p_window_seconds) then 1 else r.hits + 1 end,
    window_start = case when r.window_start < now() - make_interval(secs => p_window_seconds) then now() else r.window_start end
  returning hits into v_hits;
  return v_hits <= p_max;
end $$;

-- Liderlik tablosu: yalnızca COMPLETED maçlardaki asıl kadrolar (BLUE/ORANGE) sayılır.
-- Planlanmış/iptal edilmiş maçlar ve yedekler alt sorguya hiç girmez.
create view player_stats with (security_invoker = true) as
select
  p.id,
  p.first_name,
  p.last_name,
  count(g.match_id)::int as played,
  (count(*) filter (where g.result = g.team))::int as wins,
  (count(*) filter (where g.result = 'DRAW'))::int as draws,
  (count(*) filter (where g.result <> 'DRAW' and g.result <> g.team))::int as losses
from players p
left join (
  select mp.player_id, mp.match_id, mp.team, m.result
  from match_players mp
  join matches m on m.id = mp.match_id
  where m.status = 'COMPLETED' and mp.team in ('BLUE', 'ORANGE')
) g on g.player_id = p.id
group by p.id;

-- Yetkiler: yalnızca service_role (sunucu) erişebilir.
revoke all on players, matches, match_players, rate_limits, player_stats from anon, authenticated;
revoke execute on function touch_updated_at(), check_team_size(), player_login(text, text, text),
  save_roster(bigint, bigint[], bigint[], bigint[], boolean), set_result(bigint, text),
  hit_rate_limit(text, int, int) from public, anon, authenticated;
grant select, insert, update, delete on players, matches, match_players, rate_limits to service_role;
grant select on player_stats to service_role;
grant execute on function player_login(text, text, text), save_roster(bigint, bigint[], bigint[], bigint[], boolean),
  set_result(bigint, text), hit_rate_limit(text, int, int) to service_role;
