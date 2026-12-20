-- 0002: Maç başlama saatinden önce sonuç girilemez.
-- Yalnızca set_result fonksiyonunu günceller; tablo veya veri değiştirmez, tekrar çalıştırılabilir.
-- Uygulamanın yeni sürümü yayınlanmadan ÖNCE Supabase SQL Editor'da çalıştırılmalıdır.

create or replace function set_result(p_match bigint, p_result text) returns void
language plpgsql as $$
declare
  v_status text;
  v_date timestamptz;
begin
  select status, match_date into v_status, v_date from matches where id = p_match for update;
  if v_status is null then
    raise exception 'Maç bulunamadı.';
  end if;
  if v_status = 'CANCELLED' then
    raise exception 'İptal edilmiş maça sonuç girilemez.';
  end if;
  -- timestamptz karşılaştırması: saat diliminden bağımsızdır.
  if v_date > now() then
    raise exception 'Maç başlamadan sonuç girilemez.';
  end if;
  if (select count(*) from match_players where match_id = p_match and team = 'BLUE') <> 7
     or (select count(*) from match_players where match_id = p_match and team = 'ORANGE') <> 7 then
    raise exception 'Sonuç girmek için her iki takımda da 7 oyuncu olmalıdır.';
  end if;
  update matches set status = 'COMPLETED', result = p_result where id = p_match;
end $$;

-- Yetkiler 0001 ile aynı: yalnızca service_role çalıştırabilir.
revoke execute on function set_result(bigint, text) from public, anon, authenticated;
grant execute on function set_result(bigint, text) to service_role;
