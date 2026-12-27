-- 0005: Adminler için Web Push bildirimleri (iOS/iPadOS ana ekran uygulaması ve Android Chrome).
-- Yalnızca EKLER: yeni bir tablo ve dört yeni fonksiyon. Mevcut tablolara, fonksiyonlara ve verilere dokunmaz;
-- tekrar çalıştırılması güvenlidir. Şu an yayında olan uygulama sürümü bu migration'dan sonra aynen çalışır
-- (save_roster, set_attendance ve create_match değişmez). Uygulamanın yeni sürümü yayınlanmadan ÖNCE çalıştırılmalıdır.

-- 1) Admin cihaz abonelikleri. Bir admin birden fazla cihaz ekleyebilir; aynı cihaz (endpoint) yalnızca bir kez kayıtlıdır.
--    admin_id her zaman sunucudaki admin oturumundan yazılır (istemciden alınmaz). Admin silinirse abonelikleri de silinir;
--    pasif adminlere bildirim gönderilmez (uygulama is_active kontrol eder).
create table if not exists push_subscriptions (
  id bigint generated always as identity primary key,
  admin_id bigint not null references admins (id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://' and char_length(endpoint) <= 1024),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{16,32}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_success_at timestamptz
);
create index if not exists push_subscriptions_admin_idx on push_subscriptions (admin_id);

-- RLS açık ve politika yok: anon/authenticated (oyuncular, anonim ziyaretçiler) hiçbir satıra erişemez.
-- Endpoint ve anahtarlar yalnızca sunucuda (service_role) okunur.
alter table push_subscriptions enable row level security;
revoke all on push_subscriptions from public, anon, authenticated;
grant select, insert, update, delete on push_subscriptions to service_role;

-- 2) Bildirim kararı için kadro özeti: kayıtlı Mavi/Turuncu sayıları (yedek ve gelemeyecekler sayılmaz), sürüm, durum.
create or replace function roster_snapshot(p_match bigint) returns jsonb language sql stable as $$
  select jsonb_build_object(
    'blue', (select count(*) from match_players where match_id = m.id and team = 'BLUE'),
    'orange', (select count(*) from match_players where match_id = m.id and team = 'ORANGE'),
    'version', m.roster_version,
    'status', m.status,
    'upcoming', m.match_date > now(),
    'date', m.match_date
  )
  from matches m where m.id = p_match
$$;

-- 3) Admin kadro kaydı + bildirim için önceki/sonraki durum. Mevcut 7 parametreli save_roster'ı AYNI işlemde çağırır:
--    maç satırı önce kilitlenir (save_roster'ın kullandığı kilit), böylece eşzamanlı kayıtlar sıraya girer ve her kayıt
--    kendi gerçek önceki/sonraki durumunu görür. Kayıt reddedilirse (ör. sürüm uyuşmazlığı) hata döner, bildirim olmaz.
create or replace function save_roster_event(
  p_match bigint, p_blue bigint[], p_orange bigint[], p_subs bigint[], p_unavailable bigint[],
  p_correction boolean, p_version bigint
) returns jsonb language plpgsql as $$
declare
  v_before jsonb;
begin
  perform 1 from matches where id = p_match for update;
  v_before := roster_snapshot(p_match);
  perform save_roster(p_match, p_blue, p_orange, p_subs, p_unavailable, p_correction, p_version);
  return jsonb_build_object('before', v_before, 'after', roster_snapshot(p_match));
end $$;

-- 4) Oyuncu katılım bildirimi + bildirim için önceki liste ve önceki/sonraki durum. Mevcut set_attendance'ı AYNI işlemde
--    çağırır (aynı kilit ve kurallar). Tekrar gönderimde from = team olur; uygulama yeni bildirim göndermez.
--    Ad yalnızca oyuncu gerçekten "gelemeyecek" listesine geçtiyse döner (bildirim metni için; telefon hiç okunmaz).
create or replace function set_attendance_event(p_match bigint, p_player bigint, p_available boolean)
returns jsonb language plpgsql as $$
declare
  v_from text;
  v_before jsonb;
  v_team text;
  v_name text;
begin
  perform 1 from matches where id = p_match for update;
  select team into v_from from match_players where match_id = p_match and player_id = p_player;
  v_before := roster_snapshot(p_match);
  v_team := set_attendance(p_match, p_player, p_available);
  if v_team = 'UNAVAILABLE' and v_from is distinct from 'UNAVAILABLE' then
    select first_name || ' ' || last_name into v_name from players where id = p_player;
  end if;
  return jsonb_build_object('team', v_team, 'from', v_from, 'name', v_name, 'before', v_before, 'after', roster_snapshot(p_match));
end $$;

-- 5) Maç oluşturma + yeni maçın kadro özeti. Mevcut create_match'i AYNI işlemde çağırır (aynı kurallar ve kopyalama
--    kontrolleri). Önceki maçın kadrosu kopyalanıp yeni maç 7+7 başladıysa uygulama "Kadrolar tamamlandı!" gönderir.
create or replace function create_match_event(p_date timestamptz, p_copy_from bigint, p_source_version bigint, p_source_players bigint[])
returns jsonb language plpgsql as $$
declare
  v_id bigint;
begin
  v_id := create_match(p_date, p_copy_from, p_source_version, p_source_players);
  return jsonb_build_object('id', v_id, 'after', roster_snapshot(v_id));
end $$;

-- Yetkiler: yalnızca sunucu (service_role).
revoke execute on function
  roster_snapshot(bigint),
  save_roster_event(bigint, bigint[], bigint[], bigint[], bigint[], boolean, bigint),
  set_attendance_event(bigint, bigint, boolean),
  create_match_event(timestamptz, bigint, bigint, bigint[])
from public, anon, authenticated;
grant execute on function
  roster_snapshot(bigint),
  save_roster_event(bigint, bigint[], bigint[], bigint[], bigint[], boolean, bigint),
  set_attendance_event(bigint, bigint, boolean),
  create_match_event(timestamptz, bigint, bigint, bigint[])
to service_role;
