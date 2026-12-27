-- 0007: Genişletilmiş admin bildirimleri: olay fonksiyonları, admin bildirim tercihleri ve kadro tamamlanma işareti.
-- Yalnızca EKLER: iki yeni tablo ve yeni fonksiyonlar. Mevcut tablolara, fonksiyonlara ve verilere dokunmaz
-- (0005'teki fonksiyonlar aynen kalır; yayındaki sürüm onları kullanmaya devam eder). Tekrar çalıştırılması güvenlidir.
-- 0006'dan SONRA ve uygulamanın yeni sürümü yayınlanmadan ÖNCE çalıştırılmalıdır.
--
-- Tekilleştirme (aynı olay için tek bildirim): her olay fonksiyonu maç satırını kilitler (mevcut fonksiyonların kullandığı
-- kilit), mevcut iş fonksiyonunu AYNI işlemde çağırır ve işlemden hemen önceki/sonraki kayıtlı durumu döndürür. Bildirim
-- yalnızca bu iki durum arasındaki gerçek farktan üretilir: tekrar gönderim, değişmeyen kayıt, eşzamanlı ikinci istek
-- veya reddedilen/geri alınan işlem yeni bir fark üretmez, dolayısıyla bildirim de üretmez.

-- 1) Admin bildirim tercihleri (kategori başına açık/kapalı). Satırı olmayan admin için tüm kategoriler açıktır
--    (mevcut adminler için varsayılan). Tercihler admin hesabına aittir; o adminin tüm cihazlarında aynı uygulanır.
--    Cihaz abonelikleri (push_subscriptions) ayrıdır: kategori kapatmak abonelik silmez.
create table if not exists admin_notification_prefs (
  admin_id bigint primary key references admins (id) on delete cascade,
  registrations boolean not null default true, -- Yeni oyuncu kayıtları
  attendance boolean not null default true,    -- Oyuncu katılım değişiklikleri
  substitutes boolean not null default true,   -- Yedek liste hareketleri
  roster boolean not null default true,        -- Kadro eksilmesi ve tamamlanması
  matches boolean not null default true,       -- Maç oluşturma ve iptal
  results boolean not null default true,       -- Maç sonuçları
  cards boolean not null default true,         -- Oyuncu kartı oluşturma
  updated_at timestamptz not null default now()
);

-- 2) Kadronun en az bir kez 7+7 olduğu maçlar: "Kadrolar yeniden tamamlandı" ile ilk tamamlanmayı ayırmak için.
--    Yalnızca yeni olay fonksiyonları yazar; maç satırına dokunulmaz (updated_at değişmez).
create table if not exists match_roster_marks (
  match_id bigint primary key references matches (id) on delete cascade,
  completed_at timestamptz not null default now()
);

alter table admin_notification_prefs enable row level security;
alter table match_roster_marks enable row level security;
revoke all on admin_notification_prefs, match_roster_marks from public, anon, authenticated;
grant select, insert, update on admin_notification_prefs to service_role;
grant select, insert on match_roster_marks to service_role;

-- Mevcut maçlardan şu anda 7+7 olanlar işaretlenir (yalnızca yeni tabloya ekler; mevcut veriler değişmez).
insert into match_roster_marks (match_id)
select m.id from matches m
where (select count(*) from match_players where match_id = m.id and team = 'BLUE') = 7
  and (select count(*) from match_players where match_id = m.id and team = 'ORANGE') = 7
on conflict (match_id) do nothing;

-- 3) Kadro durumu: kayıtlı Mavi/Turuncu/Yedek sayıları (gelemeyecekler sayılmaz), sürüm, durum, tarih.
create or replace function roster_state(p_match bigint) returns jsonb language sql stable as $$
  select jsonb_build_object(
    'blue', (select count(*) from match_players where match_id = m.id and team = 'BLUE'),
    'orange', (select count(*) from match_players where match_id = m.id and team = 'ORANGE'),
    'subs', (select count(*) from match_players where match_id = m.id and team = 'SUBSTITUTE'),
    'version', m.roster_version,
    'status', m.status,
    'upcoming', m.match_date > now(),
    'date', m.match_date
  )
  from matches m where m.id = p_match
$$;

-- Kadro 7+7 olduysa işaretler. Dönüş: bu işlemden önce işaretli miydi.
create or replace function mark_roster_complete(p_match bigint, p_state jsonb) returns boolean language plpgsql as $$
declare
  v_marked boolean;
begin
  v_marked := exists (select 1 from match_roster_marks where match_id = p_match);
  if (p_state->>'blue')::int >= 7 and (p_state->>'orange')::int >= 7 then
    insert into match_roster_marks (match_id) values (p_match) on conflict (match_id) do nothing;
  end if;
  return v_marked;
end $$;

-- 4) Admin kadro kaydı + değişen oyuncular. Mevcut 7 parametreli save_roster'ı AYNI işlemde ve aynı kilitle çağırır.
--    moves: listesi gerçekten değişen oyuncular [{name, from, to}] (null = kadroda değil). Telefon okunmaz.
create or replace function save_roster_change(
  p_match bigint, p_blue bigint[], p_orange bigint[], p_subs bigint[], p_unavailable bigint[],
  p_correction boolean, p_version bigint
) returns jsonb language plpgsql as $$
declare
  v_before jsonb;
  v_teams jsonb;
  v_after jsonb;
  v_moves jsonb;
  v_marked boolean;
begin
  perform 1 from matches where id = p_match for update;
  v_before := roster_state(p_match);
  v_teams := (select coalesce(jsonb_object_agg(player_id::text, team), '{}'::jsonb) from match_players where match_id = p_match);
  perform save_roster(p_match, p_blue, p_orange, p_subs, p_unavailable, p_correction, p_version);
  v_after := roster_state(p_match);
  with b as (select key::bigint as pid, value as team from jsonb_each_text(v_teams)),
       a as (select player_id as pid, team from match_players where match_id = p_match),
       d as (select coalesce(a.pid, b.pid) as pid, b.team as f, a.team as t from a full join b on a.pid = b.pid
             where a.team is distinct from b.team)
  select coalesce(jsonb_agg(jsonb_build_object('name', p.first_name || ' ' || p.last_name, 'from', d.f, 'to', d.t)
                            order by p.first_name, p.last_name, p.id), '[]'::jsonb)
    into v_moves from d join players p on p.id = d.pid;
  v_marked := mark_roster_complete(p_match, v_after);
  return jsonb_build_object('before', v_before, 'after', v_after, 'moves', v_moves, 'completed_before', v_marked);
end $$;

-- 5) Oyuncunun katılım bildirimi + önceki liste, önceki/sonraki durum. Mevcut set_attendance'ı AYNI işlemde çağırır.
--    Tekrar gönderimde from = team olur (yeni olay yok). Ad yalnızca liste gerçekten değiştiyse döner.
create or replace function set_attendance_change(p_match bigint, p_player bigint, p_available boolean)
returns jsonb language plpgsql as $$
declare
  v_from text;
  v_before jsonb;
  v_team text;
  v_name text;
begin
  perform 1 from matches where id = p_match for update;
  select team into v_from from match_players where match_id = p_match and player_id = p_player;
  v_before := roster_state(p_match);
  v_team := set_attendance(p_match, p_player, p_available);
  if v_team is distinct from v_from then
    select first_name || ' ' || last_name into v_name from players where id = p_player;
  end if;
  return jsonb_build_object('team', v_team, 'from', v_from, 'name', v_name, 'before', v_before, 'after', roster_state(p_match));
end $$;

-- 6) Maç oluşturma (isteğe bağlı kadro kopyalama) + yeni maçın kadro durumu. Mevcut create_match'i AYNI işlemde çağırır.
create or replace function create_match_change(p_date timestamptz, p_copy_from bigint, p_source_version bigint, p_source_players bigint[])
returns jsonb language plpgsql as $$
declare
  v_id bigint;
  v_after jsonb;
begin
  v_id := create_match(p_date, p_copy_from, p_source_version, p_source_players);
  v_after := roster_state(v_id);
  perform mark_roster_complete(v_id, v_after);
  return jsonb_build_object('id', v_id, 'after', v_after);
end $$;

-- 7) Maç durumu (iptal / yeniden planlama). Yalnızca beklenen durumdan geçiş yapılır; aynı istek ikinci kez gelirse
--    hiçbir şey değişmez ve changed = false döner (tekrar bildirim yok).
create or replace function set_match_status_change(p_match bigint, p_from text, p_to text)
returns jsonb language plpgsql as $$
declare
  v_date timestamptz;
begin
  if p_from not in ('SCHEDULED', 'CANCELLED') or p_to not in ('SCHEDULED', 'CANCELLED') or p_from = p_to then
    raise exception 'Geçersiz işlem.';
  end if;
  update matches set status = p_to where id = p_match and status = p_from returning match_date into v_date;
  return jsonb_build_object('changed', v_date is not null, 'date', v_date, 'status', p_to);
end $$;

-- 8) Sonuç girişi/düzeltmesi + önceki sonuç. Mevcut set_result'ı AYNI işlemde çağırır (aynı kurallar).
create or replace function set_result_change(p_match bigint, p_result text) returns jsonb language plpgsql as $$
declare
  v_before text;
  v_date timestamptz;
begin
  select result, match_date into v_before, v_date from matches where id = p_match for update;
  perform set_result(p_match, p_result);
  return jsonb_build_object('before', v_before, 'after', p_result, 'date', v_date);
end $$;

-- 9) Kayıt / giriş + yeni kayıt mı. Mevcut player_login'i AYNI işlemde çağırır (aynı kurallar ve hata mesajları).
--    Yeni kayıt: satır bu işlemde eklendi (created_at = işlemin başlangıç zamanı). Mevcut oyuncunun girişi, tekrar kayıt
--    denemesi veya hatalı giriş yeni kayıt sayılmaz. total: tüm kayıtlı oyuncu sayısı (liderlik tablosundaki ile aynı).
--    Telefon numarası döndürülmez.
create or replace function register_player(p_first text, p_last text, p_phone text) returns jsonb language plpgsql as $$
declare
  v_id bigint;
  v_created boolean;
  v_name text;
begin
  v_id := player_login(p_first, p_last, p_phone);
  select created_at = now(), first_name || ' ' || last_name into v_created, v_name from players where id = v_id;
  return jsonb_build_object('id', v_id, 'created', v_created, 'name', v_name, 'total', (select count(*) from players));
end $$;

-- Yetkiler: yalnızca sunucu (service_role).
revoke execute on function
  roster_state(bigint),
  mark_roster_complete(bigint, jsonb),
  save_roster_change(bigint, bigint[], bigint[], bigint[], bigint[], boolean, bigint),
  set_attendance_change(bigint, bigint, boolean),
  create_match_change(timestamptz, bigint, bigint, bigint[]),
  set_match_status_change(bigint, text, text),
  set_result_change(bigint, text),
  register_player(text, text, text)
from public, anon, authenticated;
grant execute on function
  roster_state(bigint),
  mark_roster_complete(bigint, jsonb),
  save_roster_change(bigint, bigint[], bigint[], bigint[], bigint[], boolean, bigint),
  set_attendance_change(bigint, bigint, boolean),
  create_match_change(timestamptz, bigint, bigint, bigint[]),
  set_match_status_change(bigint, text, text),
  set_result_change(bigint, text),
  register_player(text, text, text)
to service_role;
