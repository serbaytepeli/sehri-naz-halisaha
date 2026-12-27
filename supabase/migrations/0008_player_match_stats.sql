-- 0008: Oyuncu başına maç istatistikleri (gol ve asist), admin düzeltmeleri, gol ve asist krallığı.
-- Yalnızca EKLER: bir yeni tablo, iki görünüm (view) ve yeni fonksiyonlar. Mevcut tablolara, fonksiyonlara, görünümlere
-- (player_stats dahil) ve verilere dokunmaz; tekrar çalıştırılması güvenlidir. Hiçbir maç veya oyuncu için otomatik
-- (sıfır değerli) kayıt oluşturmaz. Şu an yayında olan uygulama sürümü (PR #9) bu migration'dan sonra aynen çalışır.
-- Uygulamanın yeni sürümü yayınlanmadan ÖNCE çalıştırılmalıdır.

-- 1) Maç başına oyuncu istatistiği. Kayıt yoksa VEYA kaydın etkin değerleri boşsa (admin sıfırlaması) = istatistik
--    girilmedi (0 gol 0 asist girilmesinden farklıdır).
--    player_*: oyuncunun girdiği değer. admin_*: isteğe bağlı admin düzeltmesi (varsa etkin değer odur; oyuncu bu alanı
--    değiştiremez). admin_by/admin_at: son admin işleminin özel kaydı (yalnızca admin ekranı okur).
--    version: iyimser kilit; her değişiklikte 1 artar, eski ekran yeni veriyi ezemez. Sıfırlama satırı SİLMEZ: değerleri
--    boşaltır ve sürümü artırır. Böylece sürüm numarası maç + oyuncu için asla yeniden kullanılmaz (ABA yok): sıfırlamadan
--    önce açılmış bir ekran, sıfırlamadan sonra yeniden girilen değerleri eski sürümüyle ezemez.
--    Üst sınır 30 (maç başına alan başına): stats_max() ve aşağıdaki kısıtlar; uygulamadaki STAT_MAX ile aynı olmalıdır.
--    Kayıt maç kadrosuna bağlı DEĞİLDİR: kadro düzeltmesinde silinmez, yalnızca uygunluk (tamamlanmış maç + Mavi/Turuncu)
--    sağlanmadığı sürece hiçbir toplama girmez; oyuncu tekrar takıma alınırsa yeniden sayılır. Başka oyuncuya aktarılmaz.
create table if not exists player_match_stats (
  match_id bigint not null references matches (id) on delete cascade,
  player_id bigint not null references players (id) on delete cascade,
  player_goals smallint check (player_goals between 0 and 30),
  player_assists smallint check (player_assists between 0 and 30),
  admin_goals smallint check (admin_goals between 0 and 30),
  admin_assists smallint check (admin_assists between 0 and 30),
  admin_by bigint references admins (id) on delete set null,
  admin_at timestamptz,
  version bigint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (match_id, player_id),
  -- Yarım kayıt yok: etkin gol ve etkin asist ya ikisi birden dolu (girildi) ya ikisi birden boş (sıfırlandı; bu durumda
  -- dört değer de boştur).
  check ((coalesce(admin_goals, player_goals) is null) = (coalesce(admin_assists, player_assists) is null))
);
create index if not exists player_match_stats_player_idx on player_match_stats (player_id);

-- RLS açık ve politika yok: anon/authenticated hiçbir satıra erişemez. Uygulama yalnızca sunucudan (service_role) bağlanır.
alter table player_match_stats enable row level security;
revoke all on player_match_stats from public, anon, authenticated;
grant select, insert, update, delete on player_match_stats to service_role;

-- 2) Üst sınır (tek yer; fonksiyonlar kullanır).
create or replace function stats_max() returns int language sql immutable as $$ select 30 $$;

-- 3) Uygunluk: sonucu girilmiş tamamlanmış maç + oyuncu Mavi veya Turuncu takımda (liderlik tablosuyla aynı kural,
--    player_stats). Yedek, gelemeyecek, iptal edilmiş veya planlanmış maç uygun değildir.
create or replace function stats_eligible(p_match bigint, p_player bigint) returns boolean language sql stable as $$
  select exists (
    select 1 from match_players mp join matches m on m.id = mp.match_id
    where mp.match_id = p_match and mp.player_id = p_player and mp.team in ('BLUE', 'ORANGE')
      and m.status = 'COMPLETED' and m.result is not null
  )
$$;

-- 4) Herkese açık ETKİN istatistikler: yalnızca şu anda uygun olan, değeri olan kayıtlar (kadrodan çıkarılan oyuncunun,
--    tamamlanmış durumda olmayan maçın veya sıfırlanmış kayıt görünmez ama silinmez; toplamlara ve sayılara girmez). Oyuncunun düzeltilmiş asıl değeri, admin değeri,
--    kim/ne zaman bilgisi bu görünümde YOKTUR.
create or replace view match_stats_public with (security_invoker = true) as
select s.match_id, s.player_id,
       coalesce(s.admin_goals, s.player_goals)::int as goals,
       coalesce(s.admin_assists, s.player_assists)::int as assists
from player_match_stats s
join matches m on m.id = s.match_id and m.status = 'COMPLETED' and m.result is not null
join match_players mp on mp.match_id = s.match_id and mp.player_id = s.player_id and mp.team in ('BLUE', 'ORANGE')
where coalesce(s.admin_goals, s.player_goals) is not null;

-- 5) Oyuncu başına toplamlar (gol ve asist krallığı, oyuncu kartı). played: player_stats ile AYNI (değişmeden kullanılır).
--    submitted: istatistik girilmiş uygun maç sayısı. Girilmemiş maçlar için sıfır kayıt oluşturulmaz.
create or replace view player_goal_stats with (security_invoker = true) as
select ps.id, ps.first_name, ps.last_name, ps.played,
       coalesce(a.goals, 0)::int as goals,
       coalesce(a.assists, 0)::int as assists,
       coalesce(a.submitted, 0)::int as submitted
from player_stats ps
left join (
  select player_id, sum(goals) as goals, sum(assists) as assists, count(*) as submitted
  from match_stats_public group by player_id
) a on a.player_id = ps.id;

revoke all on match_stats_public, player_goal_stats from public, anon, authenticated;
grant select on match_stats_public, player_goal_stats to service_role;

-- 6) Oyuncunun kendi istatistiği. Oyuncu kimliği uygulamada imzalı oturumdan gelir (istemciden alınmaz).
--    - Maç satırı paylaşımlı kilitlenir: kadro/sonuç değişikliğiyle aynı anda uygunluk tutarlı kontrol edilir.
--    - Admin düzeltmesi olan alan değişmez (kilitli); diğer alan değişir.
--    - Değerler zaten aynıysa (ör. çift tıklama) hiçbir şey değişmez ve başarı döner (sürüm artmaz).
--    - Aksi halde sürüm eşleşmelidir (hiç kaydı olmayan maç için 0; sıfırlanmış kayıt için o kaydın güncel sürümü).
--    Dönüş: changed, created, version.
create or replace function save_match_stats(p_match bigint, p_player bigint, p_goals int, p_assists int, p_version bigint)
returns jsonb language plpgsql as $$
declare
  v_row player_match_stats;
begin
  if p_goals is null or p_assists is null or p_goals not between 0 and stats_max() or p_assists not between 0 and stats_max() then
    raise exception 'Gol ve asist 0 ile % arasında tam sayı olmalıdır.', stats_max();
  end if;
  perform 1 from matches where id = p_match for share;
  if not stats_eligible(p_match, p_player) then
    raise exception 'Bu maç için istatistik giremezsin. Yalnızca tamamlanmış maçlarda Mavi veya Turuncu takımda oynayan oyuncular istatistik girebilir.';
  end if;
  select * into v_row from player_match_stats where match_id = p_match and player_id = p_player for update;
  if v_row.match_id is null then
    if p_version <> 0 then
      raise exception 'Maç istatistiklerin başka bir işlemle güncellendi. Sayfayı yenileyip tekrar dene.';
    end if;
    insert into player_match_stats (match_id, player_id, player_goals, player_assists)
      values (p_match, p_player, p_goals, p_assists)
      on conflict (match_id, player_id) do nothing;
    if not found then
      raise exception 'Maç istatistiklerin başka bir işlemle güncellendi. Sayfayı yenileyip tekrar dene.';
    end if;
    return jsonb_build_object('changed', true, 'created', true, 'version', 1);
  end if;
  -- Kilitli alanlar hesaba katılmadan, değişecek bir şey yoksa (sıfırlanmış kayıtta değerler boş olduğu için hep değişir): aynı değerlerin tekrar kaydı (ör. çift gönderim).
  if (v_row.admin_goals is not null or v_row.player_goals is not distinct from p_goals)
     and (v_row.admin_assists is not null or v_row.player_assists is not distinct from p_assists) then
    return jsonb_build_object('changed', false, 'created', false, 'version', v_row.version);
  end if;
  if v_row.version is distinct from p_version then
    raise exception 'Maç istatistiklerin başka bir işlemle güncellendi. Sayfayı yenileyip tekrar dene.';
  end if;
  update player_match_stats set
    player_goals = case when admin_goals is null then p_goals else player_goals end,
    player_assists = case when admin_assists is null then p_assists else player_assists end,
    version = version + 1, updated_at = now()
  where match_id = p_match and player_id = p_player;
  return jsonb_build_object('changed', true, 'created', v_row.player_goals is null and v_row.admin_goals is null, 'version', v_row.version + 1);
end $$;

-- 7) Admin düzeltmesi: gol ve asist için admin değeri (null = düzeltme yok / kaldır), tek işlemde (atomik).
--    Eksik istatistik: kayıt yoksa admin oyuncu adına iki değeri birlikte girer (değerler kilitli olur).
--    p_reset: oyuncunun bu maçtaki gol/asist değerlerini (oyuncu ve admin) boşaltır, sürümü artırır; satır silinmez
--    (sürüm yeniden kullanılmaz). Kayıt "girilmedi" olur ve hiçbir toplama girmez; oyuncu tekrar girebilir. Zaten
--    sıfırlanmış kaydı tekrar sıfırlamak değişiklik yapmaz (eski sürümle bile). Uygulama onay ister.
--    Düzeltmesi kaldırılan alanda oyuncunun değeri yoksa (admin girmişse) kaldırma reddedilir; kayıt sıfırlanabilir.
--    Admin kimliği uygulamada sunucudaki admin oturumundan gelir. Dönüş: changed, version.
create or replace function correct_match_stats(
  p_match bigint, p_player bigint, p_admin bigint, p_goals int, p_assists int, p_reset boolean, p_version bigint
) returns jsonb language plpgsql as $$
declare
  v_row player_match_stats;
  v_empty boolean;
begin
  if (p_goals is not null and p_goals not between 0 and stats_max()) or (p_assists is not null and p_assists not between 0 and stats_max()) then
    raise exception 'Gol ve asist 0 ile % arasında tam sayı olmalıdır.', stats_max();
  end if;
  perform 1 from matches where id = p_match for share;
  if not stats_eligible(p_match, p_player) then
    raise exception 'Bu oyuncu bu maçta Mavi veya Turuncu takımda oynamadı ya da maç tamamlanmadı.';
  end if;
  select * into v_row from player_match_stats where match_id = p_match and player_id = p_player for update;
  if v_row.match_id is null then
    if p_version <> 0 then
      raise exception 'İstatistik başka bir işlemle güncellendi. Sayfayı yenileyip tekrar deneyin.';
    end if;
    if p_reset or (p_goals is null and p_assists is null) then
      return jsonb_build_object('changed', false, 'version', 0);
    end if;
    if p_goals is null or p_assists is null then
      raise exception 'İstatistiği girilmemiş oyuncu için gol ve asist birlikte girilmelidir.';
    end if;
    insert into player_match_stats (match_id, player_id, admin_goals, admin_assists, admin_by, admin_at)
      values (p_match, p_player, p_goals, p_assists, p_admin, now())
      on conflict (match_id, player_id) do nothing;
    if not found then
      raise exception 'İstatistik başka bir işlemle güncellendi. Sayfayı yenileyip tekrar deneyin.';
    end if;
    return jsonb_build_object('changed', true, 'version', 1);
  end if;
  v_empty := coalesce(v_row.admin_goals, v_row.player_goals) is null; -- sıfırlanmış kayıt
  if p_reset and v_empty then
    return jsonb_build_object('changed', false, 'version', v_row.version);
  end if;
  if v_row.version is distinct from p_version then
    raise exception 'İstatistik başka bir işlemle güncellendi. Sayfayı yenileyip tekrar deneyin.';
  end if;
  if p_reset then
    update player_match_stats set
      player_goals = null, player_assists = null, admin_goals = null, admin_assists = null,
      admin_by = p_admin, admin_at = now(), version = version + 1, updated_at = now()
    where match_id = p_match and player_id = p_player;
    return jsonb_build_object('changed', true, 'version', v_row.version + 1);
  end if;
  if v_empty then
    -- Sıfırlanmış kayıt = istatistik girilmemiş: admin iki değeri birlikte girer.
    if p_goals is null and p_assists is null then
      return jsonb_build_object('changed', false, 'version', v_row.version);
    end if;
    if p_goals is null or p_assists is null then
      raise exception 'İstatistiği girilmemiş oyuncu için gol ve asist birlikte girilmelidir.';
    end if;
  end if;
  if v_row.admin_goals is not distinct from p_goals and v_row.admin_assists is not distinct from p_assists then
    return jsonb_build_object('changed', false, 'version', v_row.version);
  end if;
  if (p_goals is null and v_row.player_goals is null) or (p_assists is null and v_row.player_assists is null) then
    raise exception 'Oyuncu bu değeri girmediği için düzeltme kaldırılamaz. Gerekirse oyuncunun istatistiğini sıfırlayın.';
  end if;
  update player_match_stats set
    admin_goals = p_goals, admin_assists = p_assists, admin_by = p_admin, admin_at = now(),
    version = version + 1, updated_at = now()
  where match_id = p_match and player_id = p_player;
  return jsonb_build_object('changed', true, 'version', v_row.version + 1);
end $$;

-- 8) TUTARLI okuma (tek SQL ifadesi = tek anlık görüntü): değerler, kilitler ve sürüm aynı kayıttan gelir.
--    a) Oyuncunun kendi istatistik ekranı: uygun maçları (en yeniden eskiye), takımı, sonucu, ETKİN değerleri, hangi
--       alanların kilitli olduğunu ve sürümü döndürür. p_match verilirse yalnızca o maç. Oyuncunun düzeltilmiş asıl
--       değeri, admin değeri, kim/ne zaman bilgisi döndürülmez.
create or replace function player_match_stats_editor(p_player bigint, p_match bigint default null) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'match_id', m.id,
      'match_date', m.match_date,
      'team', mp.team,
      'result', m.result,
      'submitted', coalesce(s.admin_goals, s.player_goals) is not null,
      'goals', coalesce(s.admin_goals, s.player_goals),
      'assists', coalesce(s.admin_assists, s.player_assists),
      'goals_locked', s.admin_goals is not null,
      'assists_locked', s.admin_assists is not null,
      'version', coalesce(s.version, 0)
    ) order by m.match_date desc), '[]'::jsonb)
  from match_players mp
  join matches m on m.id = mp.match_id and m.status = 'COMPLETED' and m.result is not null
  left join player_match_stats s on s.match_id = mp.match_id and s.player_id = mp.player_id
  where mp.player_id = p_player and mp.team in ('BLUE', 'ORANGE') and (p_match is null or m.id = p_match)
$$;

--    b) YALNIZCA ADMIN (uygulama admin oturumunu doğruladıktan sonra çağırır): maçtaki Mavi/Turuncu oyuncular, oyuncunun
--       değerleri, admin değerleri, admin_at ve sürüm. Telefon numarası yoktur.
create or replace function match_stats_admin(p_match bigint) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'player_id', p.id,
      'first_name', p.first_name,
      'last_name', p.last_name,
      'team', mp.team,
      'player_goals', s.player_goals,
      'player_assists', s.player_assists,
      'admin_goals', s.admin_goals,
      'admin_assists', s.admin_assists,
      'admin_at', s.admin_at,
      'version', coalesce(s.version, 0)
    ) order by mp.team, p.first_name, p.last_name), '[]'::jsonb)
  from match_players mp
  join matches m on m.id = mp.match_id and m.status = 'COMPLETED' and m.result is not null
  join players p on p.id = mp.player_id
  left join player_match_stats s on s.match_id = mp.match_id and s.player_id = mp.player_id
  where mp.match_id = p_match and mp.team in ('BLUE', 'ORANGE')
$$;

-- Yetkiler: yalnızca sunucu (service_role).
revoke execute on function
  stats_max(),
  stats_eligible(bigint, bigint),
  save_match_stats(bigint, bigint, int, int, bigint),
  correct_match_stats(bigint, bigint, bigint, int, int, boolean, bigint),
  player_match_stats_editor(bigint, bigint),
  match_stats_admin(bigint)
from public, anon, authenticated;
grant execute on function
  stats_max(),
  stats_eligible(bigint, bigint),
  save_match_stats(bigint, bigint, int, int, bigint),
  correct_match_stats(bigint, bigint, bigint, int, int, boolean, bigint),
  player_match_stats_editor(bigint, bigint),
  match_stats_admin(bigint)
to service_role;
