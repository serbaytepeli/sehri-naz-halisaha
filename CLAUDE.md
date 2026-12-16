# Proje kuralları

- Şehri Naz Halısaha Grubu: küçük, ticari olmayan bir arkadaş grubu sitesi. KISS/YAGNI: en az kod, yeni bağımlılık veya kapsam dışı özellik ekleme (README'deki kapsama uy).
- Arayüz tamamen Türkçe. Saatler Europe/Istanbul diliminde gösterilir.
- İş kuralları (7 oyuncu sınırı, kadro, sonuç) PostgreSQL fonksiyonlarında (`supabase/migrations`). İstatistikler sayaçta tutulmaz, `player_stats` view'ından hesaplanır.
- Veritabanına yalnızca sunucudan (`lib/db.ts`, service role) erişilir. Her admin yazma işlemi `app/actions.ts` içinde `admin()` ile kontrol edilir.
- Telefon numarasını istemciye gönderme, sayfada gösterme, loglama.
- Teslimden önce: `npm run lint && npm run typecheck && npm test && npm run build`.
