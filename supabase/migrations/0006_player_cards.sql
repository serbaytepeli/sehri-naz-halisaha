-- 0006: Oyuncu kartları, kendi değerlendirme puanları ve admin kalibrasyonu.
-- Yalnızca EKLER: iki yeni tablo, bir görünüm (view) ve dört yeni fonksiyon. Mevcut tablolara, fonksiyonlara ve verilere
-- dokunmaz; tekrar çalıştırılması güvenlidir. Kartı olmayan oyuncular geçerli kalır (kart isteğe bağlıdır).
-- Şu an yayında olan uygulama sürümü bu migration'dan sonra aynen çalışır (yeni nesneleri kullanmaz).
-- Uygulamanın yeni sürümü yayınlanmadan ÖNCE, 0007'den önce çalıştırılmalıdır.

-- 1) Oyuncu kartı: mevcut oyuncu kimliğini kullanır (ad, soyad, telefon tekrarlanmaz).
--    Genel ortalama (overall) saklanmaz: her gösterimde etkin puanlardan hesaplanır (lib/cards.ts).
--    version: iyimser kilit. Oyuncu kaydı ve admin kalibrasyonu her seferinde 1 artırır; eski ekran yeni veriyi ezemez.
--    completed_at: kart İLK kez tamamlandığında yazılır ("kart oluşturuldu" bildirimi yalnızca bir kez).
create table if not exists player_cards (
  player_id bigint primary key references players (id) on delete cascade,
  nickname text check (
    nickname is null
    or (char_length(nickname) between 1 and 25 and nickname = btrim(nickname) and nickname !~ '[<>[:cntrl:]]')
  ),
  -- Aynı numarayı birden fazla oyuncu kullanabilir (benzersizlik yok).
  jersey_number smallint check (jersey_number between 1 and 99),
  primary_position text check (primary_position in ('GK', 'DEF', 'MID', 'FWD', 'ALL')),
  secondary_position text check (secondary_position in ('GK', 'DEF', 'MID', 'FWD', 'ALL')),
  preferred_foot text check (preferred_foot in ('RIGHT', 'LEFT', 'BOTH')),
  version bigint not null default 0,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (secondary_position is null or secondary_position <> primary_position)
);

-- 2) Beceri puanları (1-10). Her beceri için oyuncunun kendi değeri ve isteğe bağlı admin değeri ayrı saklanır.
--    Etkin değer: admin değeri varsa o, yoksa oyuncunun değeri. Oyuncunun asıl değeri hiçbir zaman silinmez;
--    admin değeri kaldırılınca geri gelir. admin_by/admin_at: son admin değişikliğinin özel kaydı (yalnızca admin görür).
--    Kaleci ve saha oyuncusu becerileri ayrı satırlardır; mevki değişince diğer gruptaki puanlar kaybolmaz.
create table if not exists player_skills (
  player_id bigint not null references player_cards (player_id) on delete cascade,
  skill text not null check (skill in (
    'speed', 'shooting', 'passing', 'defending', 'attacking', 'stamina', 'technique',
    'reflexes', 'positioning', 'one_on_one', 'handling', 'distribution'
  )),
  self_value smallint check (self_value between 1 and 10),
  admin_value smallint check (admin_value between 1 and 10),
  admin_by bigint references admins (id) on delete set null,
  admin_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (player_id, skill)
);

-- RLS açık ve politika yok: anon/authenticated hiçbir satıra erişemez. Uygulama yalnızca sunucudan (service_role) bağlanır.
alter table player_cards enable row level security;
alter table player_skills enable row level security;
revoke all on player_cards, player_skills from public, anon, authenticated;
grant select, insert, update on player_cards, player_skills to service_role;

-- 3) Mevkiye göre değerlendirilen beceriler. Kaleci (GK) kaleci becerileriyle, diğer mevkiler saha becerileriyle.
create or replace function card_skills(p_primary text) returns text[] language sql immutable as $$
  select case when p_primary = 'GK'
    then array['reflexes', 'positioning', 'one_on_one', 'handling', 'distribution']
    else array['speed', 'shooting', 'passing', 'defending', 'attacking', 'stamina', 'technique']
  end
$$;

-- 4) Herkese açık kart: YALNIZCA etkin (son) puanlar. Oyuncunun asıl puanı, admin değeri, kimin/ne zaman kalibre ettiği
--    bu görünümde yoktur; genel sayfalar yalnızca bu görünümü okur. Telefon numarası da yoktur.
--    completed: mevki, ayak ve mevkinin tüm becerileri (etkin değer) dolu.
create or replace view player_cards_public with (security_invoker = true) as
select
  c.player_id,
  c.nickname,
  c.jersey_number,
  c.primary_position,
  c.secondary_position,
  c.preferred_foot,
  coalesce(
    (select jsonb_object_agg(s.skill, coalesce(s.admin_value, s.self_value))
     from player_skills s where s.player_id = c.player_id and coalesce(s.admin_value, s.self_value) is not null),
    '{}'::jsonb
  ) as skills,
  (
    c.primary_position is not null and c.preferred_foot is not null
    and (select count(*) from player_skills s
         where s.player_id = c.player_id and s.skill = any (card_skills(c.primary_position))
           and coalesce(s.admin_value, s.self_value) is not null) = cardinality(card_skills(c.primary_position))
  ) as completed
from player_cards c;

revoke all on player_cards_public from public, anon, authenticated;
grant select on player_cards_public to service_role;

-- 5) Oyuncunun kendi kartını kaydetmesi. Oyuncu kimliği uygulamada imzalı oturumdan gelir (istemciden alınmaz).
--    - Sürüm eşleşmezse (ör. arada admin kalibrasyonu yaptı) reddedilir; yeni kartta sürüm 0'dır.
--    - Yalnızca seçilen mevkinin becerileri yazılır; diğer gruptaki puanlar korunur.
--    - Admin değeri olan beceriye oyuncu yazamaz (değer sessizce korunur; doğrudan istekle de aşılamaz).
--    - p_skills: {"speed": 7, "passing": null, ...}; null = puan verilmedi. Bilinmeyen beceri veya geçersiz değer reddedilir.
--    Dönüş: created = kart bu kayıtla ilk kez tamamlandı (bildirim yalnızca o zaman), name, primary, jersey, version.
create or replace function save_player_card(
  p_player bigint, p_nickname text, p_jersey int, p_primary text, p_secondary text, p_foot text, p_skills jsonb, p_version bigint
) returns jsonb language plpgsql as $$
declare
  v_card player_cards;
  v_key text;
  v_val jsonb;
  v_int int;
  v_applicable text[];
  v_complete boolean;
  v_created boolean := false;
  v_name text;
begin
  select first_name || ' ' || last_name into v_name from players where id = p_player;
  if v_name is null then
    raise exception 'Oyuncu bulunamadı.';
  end if;
  if p_primary is null or p_foot is null then
    raise exception 'Mevki ve tercih edilen ayak seçilmelidir.';
  end if;
  if p_skills is null or jsonb_typeof(p_skills) <> 'object' then
    raise exception 'Geçersiz beceri puanları.';
  end if;
  insert into player_cards (player_id) values (p_player) on conflict (player_id) do nothing;
  select * into v_card from player_cards where player_id = p_player for update;
  if v_card.version is distinct from p_version then
    raise exception 'Oyuncu kartın başka bir işlemle güncellendi. Sayfayı yenileyip tekrar dene.';
  end if;

  update player_cards set
    nickname = p_nickname, jersey_number = p_jersey, primary_position = p_primary, secondary_position = p_secondary,
    preferred_foot = p_foot, version = version + 1, updated_at = now()
  where player_id = p_player;

  v_applicable := card_skills(p_primary);
  for v_key, v_val in select key, value from jsonb_each(p_skills) loop
    if v_key not in ('speed', 'shooting', 'passing', 'defending', 'attacking', 'stamina', 'technique',
                     'reflexes', 'positioning', 'one_on_one', 'handling', 'distribution') then
      raise exception 'Geçersiz beceri.';
    end if;
    if jsonb_typeof(v_val) = 'null' then
      v_int := null;
    elsif jsonb_typeof(v_val) = 'number' and (v_val #>> '{}') ~ '^([1-9]|10)$' then
      v_int := (v_val #>> '{}')::int;
    else
      raise exception 'Beceri puanları 1 ile 10 arasında tam sayı olmalıdır.';
    end if;
    continue when not (v_key = any (v_applicable)); -- diğer mevki grubunun puanları korunur
    insert into player_skills as s (player_id, skill, self_value) values (p_player, v_key, v_int)
    on conflict (player_id, skill) do update
      set self_value = excluded.self_value, updated_at = now()
      where s.admin_value is null; -- kalibre edilmiş beceriyi oyuncu değiştiremez
  end loop;

  select completed into v_complete from player_cards_public where player_id = p_player;
  if v_complete and v_card.completed_at is null then
    update player_cards set completed_at = now() where player_id = p_player;
    v_created := true;
  end if;
  return jsonb_build_object('created', v_created, 'name', v_name, 'primary', p_primary, 'jersey', p_jersey, 'version', v_card.version + 1);
end $$;

-- 6) Admin kalibrasyonu: tek tek beceri değeri verme/kaldırma veya tümünü sıfırlama, tek işlemde (atomik).
--    p_overrides: {"speed": 7, "shooting": null}; null = admin değerini kaldır (oyuncunun değeri geri gelir).
--    Admin kimliği uygulamada sunucudaki admin oturumundan gelir. Kartı olmayan oyuncu kalibre edilemez.
--    Oyuncunun asıl puanı hiçbir zaman değişmez. Kart oluşturuldu bildirimi tetiklenmez (completed_at'e dokunulmaz).
create or replace function calibrate_player_card(p_player bigint, p_admin bigint, p_overrides jsonb, p_reset boolean, p_version bigint)
returns jsonb language plpgsql as $$
declare
  v_card player_cards;
  v_key text;
  v_val jsonb;
  v_int int;
  v_changed int := 0;
  v_n int;
begin
  select * into v_card from player_cards where player_id = p_player for update;
  if v_card.player_id is null then
    raise exception 'Bu oyuncunun kartı henüz oluşturulmadı.';
  end if;
  if v_card.version is distinct from p_version then
    raise exception 'Oyuncu kartı başka bir işlemle güncellendi. Sayfayı yenileyip tekrar deneyin.';
  end if;
  if p_reset then
    update player_skills set admin_value = null, admin_by = p_admin, admin_at = now(), updated_at = now()
      where player_id = p_player and admin_value is not null;
    get diagnostics v_changed = row_count;
  else
    if p_overrides is null or jsonb_typeof(p_overrides) <> 'object' then
      raise exception 'Geçersiz kalibrasyon.';
    end if;
    for v_key, v_val in select key, value from jsonb_each(p_overrides) loop
      if v_key not in ('speed', 'shooting', 'passing', 'defending', 'attacking', 'stamina', 'technique',
                       'reflexes', 'positioning', 'one_on_one', 'handling', 'distribution') then
        raise exception 'Geçersiz beceri.';
      end if;
      if jsonb_typeof(v_val) = 'null' then
        v_int := null;
      elsif jsonb_typeof(v_val) = 'number' and (v_val #>> '{}') ~ '^([1-9]|10)$' then
        v_int := (v_val #>> '{}')::int;
      else
        raise exception 'Beceri puanları 1 ile 10 arasında tam sayı olmalıdır.';
      end if;
      -- Hiç kaydı olmayan beceride "kaldır" bir şey değiştirmez.
      continue when v_int is null and not exists (select 1 from player_skills where player_id = p_player and skill = v_key);
      insert into player_skills as s (player_id, skill, admin_value, admin_by, admin_at)
        values (p_player, v_key, v_int, p_admin, now())
      on conflict (player_id, skill) do update
        set admin_value = excluded.admin_value, admin_by = excluded.admin_by, admin_at = excluded.admin_at, updated_at = now()
        where s.admin_value is distinct from excluded.admin_value;
      get diagnostics v_n = row_count;
      v_changed := v_changed + v_n;
    end loop;
  end if;
  update player_cards set version = version + 1, updated_at = now() where player_id = p_player;
  return jsonb_build_object('changed', v_changed, 'version', v_card.version + 1);
end $$;

-- Yetkiler: yalnızca sunucu (service_role).
revoke execute on function
  card_skills(text),
  save_player_card(bigint, text, int, text, text, text, jsonb, bigint),
  calibrate_player_card(bigint, bigint, jsonb, boolean, bigint)
from public, anon, authenticated;
grant execute on function
  card_skills(text),
  save_player_card(bigint, text, int, text, text, text, jsonb, bigint),
  calibrate_player_card(bigint, bigint, jsonb, boolean, bigint)
to service_role;
