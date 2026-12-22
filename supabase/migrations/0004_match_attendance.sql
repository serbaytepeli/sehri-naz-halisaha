-- 0004: Katılım yönetimi (gelemeyecek oyuncular) ve önceki maçın kadrosunu kopyalama.
-- Mevcut oyuncu, maç ve kadro kayıtlarını değiştirmez; tekrar çalıştırılması güvenlidir.
-- Eski uygulama sürümüyle uyumludur: 5 parametreli save_roster aynı imzayla çalışmaya devam eder, ancak artık
-- gelemeyecek (UNAVAILABLE) kayıtlarını korur (bkz. 6. bölüm); eski sürüme geri dönülse bile bu bilgi kaybolmaz.
-- Uygulamanın yeni sürümü yayınlanmadan ÖNCE Supabase SQL Editor'da çalıştırılmalıdır.

-- 1) Dördüncü liste: UNAVAILABLE (gelemeyecek). Takım sınırına, yedeklere ve istatistiklere girmez:
--    check_team_size, set_result ve player_stats yalnızca BLUE/ORANGE (ve SUBSTITUTE) değerlerine bakar.
alter table match_players drop constraint if exists match_players_team_check;
alter table match_players add constraint match_players_team_check
  check (team in ('BLUE', 'ORANGE', 'SUBSTITUTE', 'UNAVAILABLE'));

-- 2) Kadro sürümü (iyimser kilit): her kadro/katılım değişikliğinde 1 artar.
--    Admin, ekranı açtığı sürümle kaydeder; arada değişmişse kayıt reddedilir (eski ekran yeni durumu ezemez).
alter table matches add column if not exists roster_version bigint not null default 0;

-- 3) Admin kadro kaydı: dört liste + sürüm kontrolü. Maç satırı kilitlenir; işlem atomiktir.
create or replace function save_roster(
  p_match bigint, p_blue bigint[], p_orange bigint[], p_subs bigint[], p_unavailable bigint[],
  p_correction boolean, p_version bigint
) returns void language plpgsql as $$
declare
  v_status text;
  v_version bigint;
  v_all bigint[] := coalesce(p_blue, '{}') || coalesce(p_orange, '{}') || coalesce(p_subs, '{}') || coalesce(p_unavailable, '{}');
begin
  select status, roster_version into v_status, v_version from matches where id = p_match for update;
  if v_status is null then
    raise exception 'Maç bulunamadı.';
  end if;
  if p_version is distinct from v_version then
    raise exception 'Maç kadrosu başka bir kullanıcı tarafından güncellendi. Lütfen güncel kadroyu kontrol edip tekrar deneyin.';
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
    union all select p_match, unnest(coalesce(p_subs, '{}')), 'SUBSTITUTE'
    union all select p_match, unnest(coalesce(p_unavailable, '{}')), 'UNAVAILABLE';
  update matches set roster_version = roster_version + 1 where id = p_match;
end $$;

-- 4) Oyuncunun kendi katılım durumu. Oyuncu kimliği sunucudaki oturumdan gelir (istemciden alınmaz).
--    Yalnızca başlamamış, planlanmış maçta ve kadrodaki oyuncu için. Gelemeyecek -> Yedek; takıma geri dönüş admin kararıdır.
--    Durum zaten istenen gibiyse hiçbir şey değişmez (tekrar gönderim güvenli). Yeni liste döner.
create or replace function set_attendance(p_match bigint, p_player bigint, p_available boolean)
returns text language plpgsql as $$
declare
  v_status text;
  v_date timestamptz;
  v_team text;
  v_new text;
begin
  if p_available is null then
    raise exception 'Geçersiz işlem.';
  end if;
  select status, match_date into v_status, v_date from matches where id = p_match for update;
  if v_status is null then
    raise exception 'Maç bulunamadı.';
  end if;
  if v_status = 'CANCELLED' then
    raise exception 'İptal edilmiş maç için katılım durumu değiştirilemez.';
  end if;
  if v_status = 'COMPLETED' then
    raise exception 'Tamamlanmış maç için katılım durumu değiştirilemez.';
  end if;
  if v_date <= now() then
    raise exception 'Maç başladığı için katılım durumu artık değiştirilemez.';
  end if;
  select team into v_team from match_players where match_id = p_match and player_id = p_player;
  if v_team is null then
    raise exception 'Bu maçın kadrosunda değilsin.';
  end if;
  v_new := case when not p_available then 'UNAVAILABLE' when v_team = 'UNAVAILABLE' then 'SUBSTITUTE' else v_team end;
  if v_new <> v_team then
    update match_players set team = v_new where match_id = p_match and player_id = p_player;
    update matches set roster_version = roster_version + 1 where id = p_match;
  end if;
  return v_new;
end $$;

-- 5) Maç oluşturma; istenirse önceki maçın kadrosu aynı işlemde (atomik) kopyalanır.
--    Kaynak: yeni maçtan önceki en son TAMAMLANMIŞ maç. Kopyalanan: aktif oyuncuların Mavi/Turuncu/Yedek atamaları.
--    Gelemeyecekler, pasifler, sonuç ve durum kopyalanmaz.
--    Önizlemedeki kaynak (id + sürüm) ve kopyalanacak oyuncu listesi aynen eşleşmelidir; arada bir oyuncu pasif/aktif
--    yapıldıysa (sürüm değişmeden uygun oyuncular değişir) reddedilir. Kontrol edilen liste aynen kopyalanır.
-- Bu PR'ın önceki taslağındaki 3 parametreli sürüm uygulanmışsa kaldırılır (yoksa bir şey yapmaz).
drop function if exists create_match(timestamptz, bigint, bigint);
create or replace function create_match(p_date timestamptz, p_copy_from bigint, p_source_version bigint, p_source_players bigint[])
returns bigint language plpgsql as $$
declare
  v_id bigint;
  v_source bigint;
  v_version bigint;
  v_players bigint[];
begin
  if p_date is null then
    raise exception 'Geçerli bir tarih ve saat girin.';
  end if;
  if p_copy_from is not null then
    select id, roster_version into v_source, v_version from matches
      where status = 'COMPLETED' and match_date < p_date
      order by match_date desc limit 1
      for share;
    if v_source is distinct from p_copy_from or v_version is distinct from p_source_version then
      raise exception 'Kopyalanacak önceki maç değişti veya seçilen tarihe uymuyor. Güncel önizlemeyi kontrol edip tekrar deneyin.';
    end if;
    select coalesce(array_agg(mp.player_id order by mp.player_id), '{}') into v_players
      from match_players mp join players p on p.id = mp.player_id
      where mp.match_id = v_source and mp.team in ('BLUE', 'ORANGE', 'SUBSTITUTE') and p.is_active;
    if p_source_players is null
       or v_players is distinct from (select coalesce(array_agg(x order by x), '{}') from unnest(p_source_players) x) then
      raise exception 'Kopyalanacak oyuncu listesi değişti (ör. bir oyuncu aktif veya pasif yapıldı). Güncel önizlemeyi kontrol edip tekrar deneyin.';
    end if;
  end if;
  insert into matches (match_date) values (p_date) returning id into v_id;
  if v_source is not null then
    insert into match_players (match_id, player_id, team)
      select v_id, mp.player_id, mp.team
      from match_players mp
      where mp.match_id = v_source and mp.player_id = any (v_players)
      order by mp.id;
  end if;
  return v_id;
end $$;

-- 6) Eski (5 parametreli) kadro kaydı: önceki uygulama sürümü ve geri dönüş (rollback) için korunur.
--    İmza ve kurallar aynıdır; farklar yalnızca gelemeyecek bilgisini korumak içindir:
--    - Maç satırı yeni fonksiyonla aynı şekilde (FOR UPDATE) kilitlenir.
--    - UNAVAILABLE kayıtları silinmez. Eski arayüz bu oyuncuları göstermez ve formda göndermez, bu yüzden korunurlar.
--    - Gelemeyecek bir oyuncu bu kayıtla bir takıma veya yedeğe alınmak istenirse (ör. oyuncu bildirimden önce açılmış
--      eski bir ekran) bilgi kaybolmasın diye işlem reddedilir.
--    - Kadro gerçekten değiştiyse roster_version 1 artar (yeni sürümde açık ekranlar eskiyi fark eder).
create or replace function save_roster(p_match bigint, p_blue bigint[], p_orange bigint[], p_subs bigint[], p_correction boolean)
returns void language plpgsql as $$
declare
  v_status text;
  v_before text;
  v_after text;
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
  if exists (select 1 from match_players where match_id = p_match and team = 'UNAVAILABLE' and player_id = any (v_all)) then
    raise exception 'Bu kayıt, maça gelemeyeceğini bildiren bir oyuncuyu takıma veya yedeğe alıyor. Oyuncunun bildirimi korunması için kadro kaydedilmedi. Sayfayı yenileyip tekrar deneyin.';
  end if;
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

  select string_agg(player_id || ':' || team, ',' order by player_id) into v_before from match_players where match_id = p_match;
  delete from match_players where match_id = p_match and team <> 'UNAVAILABLE';
  insert into match_players (match_id, player_id, team)
    select p_match, unnest(coalesce(p_blue, '{}')), 'BLUE'
    union all select p_match, unnest(coalesce(p_orange, '{}')), 'ORANGE'
    union all select p_match, unnest(coalesce(p_subs, '{}')), 'SUBSTITUTE';
  select string_agg(player_id || ':' || team, ',' order by player_id) into v_after from match_players where match_id = p_match;
  if v_before is distinct from v_after then
    update matches set roster_version = roster_version + 1 where id = p_match;
  else
    update matches set updated_at = now() where id = p_match; -- önceki davranış korunur
  end if;
end $$;

-- Yetkiler: yeni fonksiyonları yalnızca service_role (sunucu) çalıştırabilir.
revoke execute on function
  save_roster(bigint, bigint[], bigint[], bigint[], bigint[], boolean, bigint),
  set_attendance(bigint, bigint, boolean),
  create_match(timestamptz, bigint, bigint, bigint[]),
  save_roster(bigint, bigint[], bigint[], bigint[], boolean)
from public, anon, authenticated;
grant execute on function
  save_roster(bigint, bigint[], bigint[], bigint[], bigint[], boolean, bigint),
  set_attendance(bigint, bigint, boolean),
  create_match(timestamptz, bigint, bigint, bigint[]),
  save_roster(bigint, bigint[], bigint[], bigint[], boolean)
to service_role;
