# Şehri Naz Halısaha Grubu

## 1. Projenin amacı

Her çarşamba 22.00'de oynanan 7'ye 7 halısaha maçlarını yönetmek için basit bir web sitesi. WhatsApp grubunda paylaşılan bağlantıdan telefonla kullanılır.

- **Oyuncular:** ad, soyad ve telefon numarasıyla kayıt olur veya giriş yapar. Gelecek maçı, takımları, geçmiş maçları ve liderlik tablosunu görür. Kadrosunda olduğu, henüz başlamamış maç için **"Bu maça gelemeyeceğim"** diyebilir ve bunu geri alabilir.
- **Admin:** maç oluşturur (isterse önceki maçın kadrosunu kopyalayarak), tarihini değiştirir, takımları, yedekleri ve gelemeyecekleri belirler, maçı iptal eder veya tekrar planlar, sonucu girer veya düzeltir, oyuncuları aktif ya da pasif yapar.

- **WhatsApp paylaşımı:** katılım bildirimi, maç kadrosu (tam kadro veya eksik oyuncu duyurusu) ve maç sonucu için hazır mesajı WhatsApp'ta tek tıkla paylaşma (bkz. 12.2). Mesajı gönderen kullanıcıdır; otomatik gönderim yoktur.
- **Admin bildirimleri (Web Push):** oyuncu "gelemeyeceğim" dediğinde, kadrolar 7+7 tamamlandığında veya tam kadroda eksiklik oluştuğunda adminlerin telefonuna (iPhone/iPad ana ekran uygulaması, Android Chrome) otomatik bildirim gider (bkz. 16).

İstatistikler ayrı sayaçlarda tutulmaz. Tamamlanan maçlardan her seferinde yeniden hesaplanır, bu yüzden sonuç düzeltildiğinde liderlik tablosu kendiliğinden doğru olur.

## 2. Kullanılan teknolojiler

- Next.js 16 (App Router, Server Actions), TypeScript, Tailwind CSS 4
- Supabase PostgreSQL (yalnızca veritabanı olarak kullanılır, Supabase Auth yoktur)
- Vercel Hobby (barındırma)
- Testler: Node.js'in kendi test aracı (`node:test`) ve gömülü PostgreSQL (PGlite)
- Admin bildirimleri: standart Web Push (servis çalışanı + VAPID), sunucuda `web-push` paketi. Firebase SDK, ücretli servis veya ek sunucu yoktur.

Proje yapısı:

```
app/                 Sayfalar ve server action'lar (app/actions.ts)
components/          Arayüz bileşenleri
lib/                 Yardımcılar (oturum, veritabanı, tarih/telefon işlemleri, WhatsApp mesajları: lib/share.ts,
                     admin bildirimleri: lib/push.ts ve lib/notify.ts)
public/              Servis çalışanı (sw.js, yalnızca bildirimler) ve uygulama simgeleri
supabase/migrations/ SQL migration dosyası
tests/               Otomatik testler
scripts/             Admin şifre hash'i üretme aracı
```

## 3. Lokal ortamda çalıştırma

Gerekenler: Node.js 22.18 veya üzeri ve bir Supabase projesi (adım 4–6).

```bash
npm install
cp .env.example .env.local   # değerleri doldurun (adım 7–8)
npm run dev                  # http://localhost:3000
```

Diğer komutlar:

```bash
npm test            # iş kuralı testleri (Supabase gerekmez)
npm run lint
npm run typecheck
npm run build
```

## 4. Supabase hesabı oluşturma

1. https://supabase.com adresine gidin ve **Start your project** düğmesine tıklayın.
2. GitHub hesabınızla veya e-posta ile ücretsiz kayıt olun. Kredi kartı gerekmez.

## 5. Supabase projesi oluşturma

1. Dashboard'da **New project** düğmesine tıklayın.
2. Bir proje adı girin (ör. `sehri-naz-halisaha`) ve güçlü bir veritabanı şifresi belirleyin. Bu şifreyi uygulama kullanmaz, ama bir yere not edin.
3. Bölge olarak size yakın bir yer seçin (ör. **Central EU (Frankfurt)**). Plan **Free** olmalı.
4. Proje hazır olunca iki değere ihtiyacınız var:
   - **Project URL** (`https://xxxx.supabase.co`): Project Settings → Data API (veya üstteki **Connect** düğmesi).
   - **Gizli anahtar:** Project Settings → API Keys. Buradaki **Secret key** (`sb_secret_...`) ya da eski tip **service_role** anahtarı. Bu anahtar tüm verilere erişir: yalnızca Vercel'deki sunucu ortam değişkenine yazılır, kimseyle paylaşılmaz.

## 6. SQL migration dosyalarını çalıştırma

`supabase/migrations/` klasöründeki dosyalar **numara sırasıyla** çalıştırılır (`0001`, `0002`, …). Yeni kurulumda:

1. Supabase Dashboard'da **SQL Editor** → **New query** açın.
2. `supabase/migrations/0001_init.sql` dosyasının tüm içeriğini yapıştırın ve **Run** düğmesine basın.
3. Yeni bir sorgu açıp `supabase/migrations/0002_result_after_start.sql` dosyasını aynı şekilde çalıştırın.
4. Yeni bir sorgu açıp `supabase/migrations/0003_multiple_admins.sql` dosyasını aynı şekilde çalıştırın.
5. Yeni bir sorgu açıp `supabase/migrations/0004_match_attendance.sql` dosyasını aynı şekilde çalıştırın.
6. Yeni bir sorgu açıp `supabase/migrations/0005_push_notifications.sql` dosyasını aynı şekilde çalıştırın.
7. **Table Editor**'da `players`, `matches`, `match_players`, `rate_limits`, `admins` ve `push_subscriptions` tablolarının oluştuğunu kontrol edin.
8. Bölüm 7'deki "Admin ekleme" adımıyla ilk admin hesabını oluşturun.

Bu migration tüm tablolarda RLS'yi açar ve `anon` ile `authenticated` rollerinin tüm yetkilerini kaldırır. Tarayıcıdan veritabanına doğrudan erişilemez. Bütün işlemler Next.js sunucusundan, gizli anahtarla yapılır.

> `0001_init.sql` yalnızca bir kez çalıştırılır; tekrar çalıştırılırsa "already exists" hatası verir. Daha önce uygulanmış bir migration dosyasını değiştirmeyin; değişiklikler yeni numaralı dosyalarla yapılır.

### 6.1. Mevcut kurulumu güncelleme: `0002_result_after_start.sql`

Bu migration, maç başlama saatinden önce sonuç girilmesini veritabanı seviyesinde engeller. Yalnızca `set_result` fonksiyonunu günceller: tablo silmez veya yeniden oluşturmaz, veriye dokunmaz, yetkileri aynı bırakır ve tekrar çalıştırılması güvenlidir. Eski uygulama sürümüyle de uyumludur.

**Yeni uygulama sürümünü yayınlamadan ÖNCE** uygulayın:

1. Supabase Dashboard → **SQL Editor** → **New query**.
2. `supabase/migrations/0002_result_after_start.sql` dosyasının tüm içeriğini yapıştırın ve **Run** düğmesine basın. "Success. No rows returned" görmelisiniz.
3. Doğrulamak için yeni bir sorguda şunu çalıştırın:

   ```sql
   select
     position('Maç başlamadan' in prosrc) > 0 as guncel,
     has_function_privilege('anon', oid, 'execute') as anon_erisimi,
     has_function_privilege('service_role', oid, 'execute') as sunucu_erisimi
   from pg_proc where proname = 'set_result';
   ```

   Beklenen sonuç: `guncel = true`, `anon_erisimi = false`, `sunucu_erisimi = true`.
4. Bundan sonra uygulamanın yeni sürümünü yayınlayın (PR'ı `main`'e merge edin; Vercel otomatik deploy eder).

### 6.2. Mevcut kurulumu güncelleme: `0003_multiple_admins.sql` (birden fazla admin)

Bu migration yalnızca yeni `admins` tablosunu ekler. Oyuncu, maç ve kadro verilerine dokunmaz. Eski uygulama sürümü bu tabloyu kullanmadığı için önceden çalıştırılması güvenlidir. Yeni sürüm ise admin girişini **yalnızca** bu tablodan yapar: Vercel'deki `ADMIN_USERNAME` / `ADMIN_PASSWORD_HASH` değerleri artık okunmaz. Bu yüzden mevcut admin hesabı, yeni sürüm yayınlanmadan **önce** tabloya taşınmalıdır. Admin kilitlenmesini önleyen sıra:

1. **Migration'ı çalıştırın.** Supabase Dashboard → **SQL Editor** → **New query** → `supabase/migrations/0003_multiple_admins.sql` dosyasının tüm içeriğini yapıştırıp **Run**. Site bu adımdan etkilenmez.
2. **Mevcut admin hash'ini alın.** Vercel → Project → Settings → Environment Variables → `ADMIN_USERNAME` ve `ADMIN_PASSWORD_HASH` değerlerini görüntüleyin.
   - Değer gizli (Sensitive) olarak kaydedildiği için görüntülenemiyorsa: bilgisayarınızda `npm run hash-password` çalıştırıp **mevcut şifrenizi** yazın ve çıkan yeni hash'i kullanın. Giriş bilgileriniz aynı kalır.
3. **Mevcut admini tabloya ekleyin.** SQL Editor'da, kullanıcı adını `ADMIN_USERNAME` değeriyle **birebir aynı** yazarak (büyük/küçük harf dahil):

   ```sql
   insert into admins (username, password_hash)
   values ('MEVCUT_ADMIN_KULLANICI_ADI', 'scrypt:...:...')
   returning id, username, is_active;
   ```

4. **Doğrulayın.** Bölüm 7'deki listeleme sorgusunu çalıştırın: hesap `is_active = true` olarak görünmeli.
5. **Yeni sürümü yayınlayın.** PR'ı `main`'e merge edin; Vercel otomatik deploy eder.
6. **Tekrar giriş yapın.** `/admin` adresinden aynı kullanıcı adı ve şifreyle giriş yapın. Eski admin oturumlarında admin kimliği bulunmadığı için bir kez yeniden giriş gerekir. Oyuncu oturumları etkilenmez.
7. **Giriş olmazsa:** önce listeleme sorgusuyla kullanıcı adını ve durumu kontrol edin; gerekirse "Şifre değiştirme" adımıyla hash'i yenileyin. Sorun sürerse Vercel → Deployments → önceki deployment → **Instant Rollback** ile eski sürüme dönün. Ortam değişkenleri silinmediği sürece eski sürüm eskisi gibi çalışır.
8. **İsteğe bağlı temizlik:** yeni sürümle girişi doğruladıktan **sonra** Vercel'deki `ADMIN_USERNAME` ve `ADMIN_PASSWORD_HASH` değişkenlerini silebilirsiniz. Uygulama bunları okumaz. Rollback ihtimali için bir süre bırakmanız da sorun değildir.
9. İkinci admini Bölüm 7'deki "Admin ekleme" adımıyla ekleyin.

### 6.3. Mevcut kurulumu güncelleme: `0004_match_attendance.sql` (katılım ve kadro kopyalama)

Bu migration:

- `match_players.team` alanına dördüncü değer olarak `UNAVAILABLE` (gelemeyecek) ekler. Mevcut `BLUE`, `ORANGE`, `SUBSTITUTE` değerleri ve kayıtlar değişmez.
- `matches` tablosuna `roster_version` sütununu ekler (varsayılan `0`). Kadro veya katılım her değiştiğinde 1 artar. Admin, kadro ekranını açtığı sürümle kaydeder; arada bir oyuncu "gelemeyeceğim" dediyse veya başka bir admin kaydettiyse kayıt reddedilir ve güncel kadro gösterilir.
- Üç yeni fonksiyon ekler: dört listeli ve sürüm kontrollü `save_roster` (7 parametre), `set_attendance` ve `create_match`. Yalnızca sunucu (`service_role`) çalıştırabilir.
- Eski 5 parametreli `save_roster` aynı imzayla kalır, bu sayede **şu an yayında olan sürüm migration'dan sonra da aynen çalışır**. Yalnızca gelemeyecek bilgisini korumak için güncellenir: aynı maç satırı kilidini kullanır, `UNAVAILABLE` kayıtlarını silmez, kadro gerçekten değiştiyse `roster_version`'ı artırır ve gelemeyecek bir oyuncuyu takıma veya yedeğe almaya çalışan kaydı açık Türkçe hatayla reddeder.
- Oyuncu, maç ve kadro verilerine ve istatistiklere dokunmaz. Tekrar çalıştırılması güvenlidir. (Bu PR'ın önceki taslağı uygulanmışsa eski 3 parametreli `create_match` kaldırılır.)

Sıra:

1. Supabase Dashboard → **SQL Editor** → **New query** → `supabase/migrations/0004_match_attendance.sql` dosyasının tüm içeriğini yapıştırıp **Run**. "Success. No rows returned" görmelisiniz.
2. Doğrulamak için yeni bir sorguda çalıştırın:

   ```sql
   select
     (select count(*) from pg_proc where proname in ('set_attendance', 'create_match')) as yeni_fonksiyon,  -- 2
     (select count(*) from pg_proc where proname = 'save_roster') as kadro_fonksiyonu,                     -- 2 (eski + yeni)
     has_function_privilege('anon', 'set_attendance(bigint, bigint, boolean)', 'execute') as anon_erisimi, -- false
     (select count(*) from matches where roster_version <> 0) as degisen_mac;                              -- 0
   ```

3. Sitenin eskisi gibi çalıştığını kontrol edin (ana sayfa, liderlik, admin paneli).
4. Bundan sonra PR'ı `main`'e merge edin; Vercel yeni sürümü yayınlar. Admin panelini bir kez yenileyin.
5. Supabase yeni fonksiyonları birkaç saniye içinde API'ye ekler. Yeni sürümde "Could not find the function" hatası görülürse SQL Editor'da `notify pgrst, 'reload schema';` çalıştırın.

Geri dönüş: sorun olursa Vercel → Deployments → önceki deployment → **Instant Rollback**. Migration'ın geri alınması gerekmez. Geri dönülen sürümde:

- Oyuncular katılım bildiremez ve gelemeyecek oyuncular sayfalarda ve admin panelinde listelenmez; ancak **kayıtları silinmez**. Takım ve yedek sayıları doğru görünür.
- Admin kadroyu kaydedebilir; gelemeyecek oyuncular korunur ve kadro sürümü artar.
- Ekran açıldıktan sonra bir oyuncu "gelemeyeceğim" dediyse ve eski ekranla kaydedilen kadro o oyuncuyu hâlâ takımda veya yedekte gösteriyorsa kayıt yapılmaz: "Bu kayıt, maça gelemeyeceğini bildiren bir oyuncuyu takıma veya yedeğe alıyor… Sayfayı yenileyip tekrar deneyin." Sayfa yenilenince kayıt yapılabilir.
- Gelemeyecek bir oyuncuyu tekrar kadroya almak (bildirimi geçersiz kılmak) yalnızca yeni sürümden yapılabilir. Yeni sürüme dönüldüğünde bütün bilgiler yerindedir.

### 6.4. Mevcut kurulumu güncelleme: `0005_push_notifications.sql` (admin bildirimleri)

Bu migration yalnızca **ekler**; mevcut tablolara, fonksiyonlara ve verilere dokunmaz, tekrar çalıştırılması güvenlidir:

- `push_subscriptions` tablosu: adminlerin cihaz abonelikleri (`id`, `admin_id` → `admins`, benzersiz `endpoint`, `p256dh`, `auth`, `created_at`, `updated_at`, `last_success_at`). RLS açık, politika yok; `anon` ve `authenticated` (oyuncular, ziyaretçiler) hiçbir satıra erişemez, yalnızca sunucu (`service_role`) okur/yazar. Admin silinirse abonelikleri de silinir.
- `roster_snapshot`, `save_roster_event`, `set_attendance_event` ve `create_match_event` fonksiyonları: mevcut `save_roster` (7 parametre), `set_attendance` ve `create_match` fonksiyonlarını **aynı işlemde ve aynı maç kilidiyle** çağırıp işlemden önceki ve sonraki kadro sayılarını döndürür. Bildirim kararı bu sayılardan verilir (eşzamanlı işlemler sıraya girer, her işlem kendi gerçek önceki/sonraki durumunu görür). Yalnızca `service_role` çalıştırabilir.
- `save_roster` ve `set_attendance` **değişmez**: şu an yayında olan sürüm migration'dan sonra aynen çalışır.

Migration öncesi kontrol (SQL Editor, yalnızca okur):

```sql
select
  (select count(*) from pg_proc where proname = 'save_roster') as kadro_fonksiyonu,   -- 2 (0004 uygulanmış olmalı)
  (select count(*) from pg_proc where proname = 'set_attendance') as katilim_fonksiyonu, -- 1
  to_regclass('admins') as admins_tablosu,                                             -- admins
  to_regclass('push_subscriptions') as push_tablosu;                                   -- boş (henüz yok)
```

İlk iki sayı 2 ve 1 değilse önce 6.1–6.3'teki migration'ları sırayla çalıştırın.

Sıra:

1. SQL Editor → **New query** → `supabase/migrations/0005_push_notifications.sql` dosyasının tüm içeriğini yapıştırıp **Run**. "Success. No rows returned" görmelisiniz.
2. Doğrulama:

   ```sql
   select
     (select count(*) from pg_proc where proname in ('roster_snapshot', 'save_roster_event', 'set_attendance_event', 'create_match_event')) as yeni_fonksiyon, -- 4
     (select relrowsecurity from pg_class where relname = 'push_subscriptions') as rls,                                             -- true
     has_table_privilege('anon', 'push_subscriptions', 'select') as anon_erisimi,                                                  -- false
     has_function_privilege('anon', 'set_attendance_event(bigint, bigint, boolean)', 'execute') as anon_fonksiyon,                 -- false
     (select count(*) from push_subscriptions) as abonelik;                                                                          -- 0
   ```

3. Sitenin eskisi gibi çalıştığını kontrol edin (ana sayfa, admin paneli, kadro kaydı).
4. Bundan sonra Bölüm 16.4'teki sırayla devam edin (VAPID değişkenleri, merge, yayın).

Geri dönüş: migration'ın geri alınması gerekmez; eski sürüm yeni tabloyu ve fonksiyonları kullanmaz (bkz. 16.9).

## 7. Admin hesaplarını yönetme

Admin hesapları `admins` tablosunda tutulur ve **Supabase SQL Editor**'dan yönetilir. Deploy gerekmez: değişiklik bir sonraki istekte geçerli olur. Bütün aktif adminlerin yetkileri aynıdır. Tablo yalnızca sunucudan okunabilir; tarayıcıdan (anon/authenticated) erişim kapalıdır.

**Şifre hash'i üretme.** Şifre düz metin olarak saklanmaz, scrypt ile hash'lenir. Bilgisayarınızda proje klasöründe:

```bash
npm run hash-password
```

En az 12 karakterlik şifreyi yazın. Çıktıdaki `scrypt:...:...` değerini kopyalayıp aşağıdaki sorgulara yapıştırın. Şifrenin kendisini hiçbir yere yazmayın. Tablo, `scrypt:` biçiminde olmayan değerleri reddeder.

Aşağıdaki sorgularda `admin2` yerine ilgili kullanıcı adını yazın. Her sorgu, etkilenen satırı gösterir. Sonuç boşsa kullanıcı adı yanlış yazılmıştır.

**Admin ekleme:**

```sql
insert into admins (username, password_hash)
values ('admin2', 'scrypt:...:...')
returning id, username, is_active;
```

**Şifre değiştirme** (o adminin açık oturumları hemen geçersiz olur):

```sql
update admins set password_hash = 'scrypt:...:...'
where username = 'admin2'
returning id, username, is_active;
```

**Pasifleştirme** (giriş yapamaz, açık oturumu hemen geçersiz olur). Hesap ele geçirildiği için pasifleştiriliyorsa şifresini de değiştirin: aksi halde 12 saat dolmadan tekrar aktifleştirilirse o sırada açık olan oturum yeniden geçerli olur.

```sql
update admins set is_active = false
where username = 'admin2'
returning id, username, is_active;
```

**Tekrar aktifleştirme:**

```sql
update admins set is_active = true
where username = 'admin2'
returning id, username, is_active;
```

**Listeleme** (hash'ler gösterilmez):

```sql
select id, username, is_active, created_at from admins order by id;
```

Kullanıcı adları büyük/küçük harfe duyarlıdır. Hesap silmek yerine pasifleştirmeyi tercih edin. Bütün adminler pasif kalırsa veya şifre unutulursa SQL Editor'dan yukarıdaki sorgularla erişim geri kazanılır.

## 8. Environment variable'ları tanımlama

| Değişken | Açıklama |
| --- | --- |
| `SUPABASE_URL` | Supabase Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase Secret key veya service_role anahtarı. **Yalnızca sunucuda kullanılır, `NEXT_PUBLIC_` ile başlatmayın.** |
| `SESSION_SECRET` | Oturum çerezlerini imzalamak için en az 32 karakterlik rastgele değer. Üretmek için: `openssl rand -base64 48` |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | İsteğe bağlı. Web Push **açık** anahtarı (tarayıcıya gönderilir, gizli değildir). Bölüm 16.2. |
| `VAPID_PRIVATE_KEY` | İsteğe bağlı. Web Push **özel** anahtarı. **Yalnızca sunucuda; `NEXT_PUBLIC_` ile başlatmayın, commit etmeyin.** |
| `VAPID_SUBJECT` | İsteğe bağlı. Push servislerinin ulaşabileceği iletişim adresi: `mailto:adiniz@example.com` veya `https://...` |

Üç VAPID değişkeninden biri eksik veya hatalıysa uygulama bildirimsiz, normal şekilde çalışır; Yönetim panelinde "Bildirim servisi henüz yapılandırılmadı" yazar.

Lokal ortamda bu değerler `.env.local` dosyasına yazılır. `.env*` dosyaları `.gitignore` kapsamındadır ve asla commit edilmez. Yalnızca `.env.example` repoda bulunur.

## 9. GitHub repository'sini Vercel'e bağlama

1. https://vercel.com adresinde GitHub hesabınızla ücretsiz (Hobby) kayıt olun.
2. **Add New… → Project** seçin ve `sehri-naz-halisaha` repository'sini **Import** edin. Gerekirse Vercel'in GitHub erişimine bu repoyu ekleyin.
3. Framework olarak **Next.js** otomatik algılanır. Build ayarlarını değiştirmeyin.

## 10. Vercel deployment işlemleri

1. Import ekranında (veya sonradan Project → Settings → Environment Variables) adım 8'deki üç zorunlu değişkeni (ve isterseniz üç VAPID değişkenini, bkz. 16.3) **Production** ortamı için ekleyin.
2. **Deploy** düğmesine basın.
3. Size `https://<proje-adı>.vercel.app` adresi verilir. Özel domain gerekmez.
4. Sonraki her `main` güncellemesi otomatik olarak yeniden yayınlanır. Ortam değişkenlerini değiştirirseniz **Deployments → Redeploy** yapın.

## 11. İlk admin girişini yapma

1. `https://<proje-adı>.vercel.app/admin` adresine gidin.
2. Bölüm 7'de `admins` tablosuna eklediğiniz kullanıcı adını ve şifreyi girin.
3. Admin oturumu 12 saat geçerlidir. Aynı IP'den 15 dakikada 5'ten fazla deneme yapılırsa giriş geçici olarak engellenir.

## 12. İlk maçı oluşturma

1. Yönetim panelinde **Yeni Maç Oluştur** alanında sıradaki çarşamba 22.00 hazır gelir. **Maç Oluştur** düğmesine basın.
   - Daha önce tamamlanmış bir maç varsa **Önceki maçın kadrosunu kopyala** kutusu işaretli gelir. Altında kaynak maçın tarihi ve kopyalanacak Mavi, Turuncu, Yedek ve toplam oyuncu sayısı görünür. Kaynak, yeni maçtan önceki en son **tamamlanmış** maçtır; iptal edilen veya sonucu girilmemiş maçlar kullanılmaz.
   - Takım atamaları aynen kopyalanır. Gelemeyecekler, pasif oyuncular, sonuç ve maç durumu kopyalanmaz. Yeni maç "Planlandı" durumunda ve sonuçsuz oluşur; kaynak maç değişmez.
   - Kutuyu kaldırırsanız maç boş kadroyla oluşur. Tarihi değiştirdiğinizde kaynak maç değişiyorsa, önizlemeden sonra kaynak kadro düzeltildiyse veya kopyalanacak oyunculardan biri aktif/pasif yapıldıysa maç oluşturulmaz ve uyarı çıkar; sayfa güncel önizlemeyle yenilenir. Kopyalanan oyuncular her zaman önizlemedekilerle birebir aynıdır.
2. **Maçlar** listesinden maçı seçin.
3. **Takımlar ve Yedekler** bölümünde her oyuncu için Mavi, Turuncu, Yedek veya Gelemez seçin. Arama kutusunu kullanabilirsiniz. Sonra **Kadroyu Kaydet** düğmesine basın.
   - Dört bölüm vardır: **Mavi Takım (X/7)**, **Turuncu Takım (X/7)**, **Yedekler**, **Gelemeyecekler**. Takımdaki boş yerler sarı uyarıyla gösterilir.
   - Bir oyuncu "Bu maça gelemeyeceğim" derse takımından veya yedeklerden çıkar, **Gelemeyecekler** bölümüne geçer ve takım sayısı düşer. Yerine kimin gireceğine admin karar verir (otomatik yedek ataması yapılmaz): yedeği veya havuzdaki başka bir aktif oyuncuyu takıma alıp kaydedin.
   - Gelemeyeceğini bildiren oyuncuyu tekrar yedeğe veya takıma alırken onay sorulur. Admin bir oyuncuyu elle de **Gelemez** yapabilir.
   - Ekranı açtıktan sonra bir oyuncu durum bildirdiyse veya başka bir admin kadroyu kaydettiyse kaydınız reddedilir: "Maç kadrosu başka bir kullanıcı tarafından güncellendi…" mesajıyla ekran güncel kadroya döner. Kontrol edip tekrar kaydedin.
4. Maç başladıktan sonra **Mavi Kazandı**, **Beraberlik** veya **Turuncu Kazandı** düğmelerinden birine basın. Sonuç düğmeleri şu durumlarda kapalıdır ve nedeni altında yazar: maç saati henüz gelmemişse, kayıtlı kadroda iki takımda 7'şer oyuncu yoksa veya kaydedilmemiş kadro değişikliği varsa. Aynı kurallar veritabanında da uygulanır.
5. Yanlış girilen bir sonuç aynı düğmelerle düzeltilir. Tamamlanmış bir maçın kadrosu **Kadroyu Düzelt** ile değiştirilir ve istatistikler yeniden hesaplanır.

### 12.1. Oyuncu katılım bildirimi

Oyuncu, maç detay sayfasında bu maçtaki durumunu görür: **Mavi Takım**, **Turuncu Takım**, **Yedek** veya **Gelemeyecek**.

- Takımda veya yedekteyse **Bu maça gelemeyeceğim** düğmesi görünür. Onaydan sonra Gelemeyecekler listesine geçer.
- Gelemeyecek listesindeyse **Tekrar katılabilirim** düğmesi görünür. Onaydan sonra **Yedek** listesine eklenir; eski takımına otomatik dönmez.
- Yalnızca kendi durumunu değiştirebilir. Oyuncu kimliği sunucudaki imzalı oturumdan alınır. Kadroda olmayan oyuncu, iptal edilen, tamamlanan veya başlamış maçlarda değişiklik yapılamaz; bu kurallar veritabanında da uygulanır.
- Gelemeyecek oyuncular takım sınırına ve yedek sayısına dahil değildir, maç istatistiği almaz. Bildirim yalnızca o maçı etkiler; oyuncunun aktif/pasif durumunu değiştirmez.

### 12.2. WhatsApp'ta paylaşma

Üç durumda ilgili düğmenin altında yeşil bir paylaşım kutusu çıkar:

| Durum | Kim | Düğme |
| --- | --- | --- |
| Oyuncu **Bu maça gelemeyeceğim** dedi (işlem başarıyla kaydedildikten sonra) | Oyuncunun kendisi | **WhatsApp'ta Paylaş** |
| Planlanmış, başlamamış maçın kayıtlı kadrosu (tam, eksik veya boş) | Admin | **Kadroları WhatsApp'ta Paylaş** |
| Maç sonucu girildi veya düzeltildi | Admin | **Maç Sonucunu WhatsApp'ta Paylaş** |

**Kadro mesajı otomatik seçilir** (en son kayıtlı kadroya göre):

- İki takım da **7/7** ise **KADROLAR HAZIR!** mesajı: iki takımın oyuncu adları, varsa yedekler, tarih, saat ve maç bağlantısı.
- En az bir takım eksikse **EKSİK OYUNCU DUYURUSU**: her takım için başlık ve sayı (`🔵 *MAVİ TAKIM (6/7)*`), ardından her zaman **7 numaralı yer**: önce kayıtlı oyuncular, kalan yerler `❌ BOŞ`. Takımın altında tamamsa "✅ Kadro tamamlandı.", eksikse "⚠️ X kişilik boş yer var."; varsa **YEDEKLER** listesi; en sonda "⚠️ *Toplam N oyuncuya daha ihtiyacımız var.*", çağrı metni ve maç bağlantısı. Eksik sayısı = 7 − kayıtlı takım oyuncusu (Mavi ve Turuncu ayrı), toplam = ikisinin toplamı. Yedekler ve gelemeyecekler takım kapasitesine sayılmaz; yedekler otomatik takıma alınmaz; gelemeyecekler mesaja girmez. Başlıklar WhatsApp kalın (`*...*`) biçimindedir, isimler düz metindir.

Örnek (Mavi 6/7, Turuncu 7/7, 1 yedek; isimler örnektir):

```
⚽ *ŞEHRİ NAZ HALISAHA GRUBU*

📢 *EKSİK OYUNCU DUYURUSU*

📅 23 Aralık Çarşamba
🕙 22.00

🔵 *MAVİ TAKIM (6/7)*

1. Ahmet Yılmaz
2. Ali Demir
3. Serkan Kaya
4. Murat Çelik
5. Emre Aydın
6. Can Özkan
7. ❌ BOŞ

⚠️ 1 kişilik boş yer var.

🟠 *TURUNCU TAKIM (7/7)*

1. Mustafa Yıldız
…
7. Tolga Doğan

✅ Kadro tamamlandı.

👥 *YEDEKLER*

- Örnek Yedek

⚠️ *Toplam 1 oyuncuya daha ihtiyacımız var.*

Katılmak isteyenler gruptan iletişime geçebilir.

Güncel kadroları görüntüle:
https://sehri-naz-halisaha.vercel.app/mac/1
```
- Kadro mesajı **düğmeye basıldığı anda** sunucuda, veritabanındaki en son kayıtlı kadrodan üretilir. Sayfa açıkken bir oyuncu "gelemeyeceğim" dediyse veya diğer admin kadroyu değiştirdiyse mesaj güncel kadroyu yazar. Bu okuma kadroyu değiştirmez ve yalnızca admin oturumuyla çalışır.

- Düğmeye basınca WhatsApp hazır mesajla açılır:
  - **Telefonda ve tablette (iPhone, iPad, Android):** WhatsApp uygulaması `whatsapp://send?text=…` adresiyle **doğrudan** açılır (ara web sayfası ve boş sekme yoktur). WhatsApp kişi/grup seçim ekranını gösterir; grubu seçip **Gönder**'e siz basarsınız. iPhone Safari önce "WhatsApp'ta açılsın mı?" diye sorabilir.
    - Katılım ve sonuç mesajında **tek dokunuş** yeterlidir (mesaj zaten hazırdır).
    - **Kadro mesajında iki adım vardır:** **Kadroları WhatsApp'ta Paylaş** en son kayıtlı kadroyu sunucudan hazırlar, ardından çıkan **WhatsApp Uygulamasında Aç** düğmesi WhatsApp'ı açar. Sebep: mesaj sunucudan gelmeden uygulama açılamaz; beklemeden sonra uygulamayı açmak tarayıcının (özellikle Safari) "kullanıcı dokundu" iznini aşabilir. Güncellikten ödün verilmez.
    - Hazırlanan kadro mesajı en fazla **60 saniye** ve uygulamaya **arka plandan dönene kadar** (ör. WhatsApp'tan geri gelince) kullanılır. Sonra mesaj bırakılır, **Kadroları WhatsApp'ta Paylaş** geri gelir ve sonraki dokunuş en son kayıtlı kadroyu alır. Telefonlar arka planda zamanlayıcıyı durdurabildiği için süre dokunma anında da kontrol edilir; süresi dolmuş mesajla WhatsApp açılmaz. Süren bir kopyalama veya paylaşım menüsü bölünmez. Katılım, gelemeyecek ve sonuç mesajlarının süresi dolmaz.
    - Tarayıcı destekliyorsa **Diğer Uygulamalarla Paylaş** telefonun paylaşım menüsünü aynı mesajla açar (WhatsApp'ı veya başka uygulamayı seçebilirsiniz). Menüyü kapatmak hata sayılmaz.
  - **Bilgisayarda:** önceki gibi `https://wa.me/?text=…` yeni sekmede açılır (WhatsApp Web/Desktop); değişiklik yoktur. **Halısaha grubunu siz seçer ve gönderirsiniz.** Site mesaj göndermez, grubu seçemez ve mesajın gönderildiğini bilemez. WhatsApp hiçbir zaman kendiliğinden açılmaz.
- **Mesajı Kopyala** mesajı panoya kopyalar (ayrıntılar aşağıda, "Panoya kopyalama"). WhatsApp düğmesi, kopyalama ve **Mesajı göster** önizlemesi aynı hazırlanan metni kullanır.
- Mesaj tarayıcıdaki formdan değil, veritabanından okunan **kayıtlı** veriden sunucuda hazırlanır (katılım ve sonuç: işlemden hemen sonra; kadro: düğmeye basıldığı anda). Tarih ve saat İstanbul saatine göredir. Bağlantı her zaman canlı adresi (`https://sehri-naz-halisaha.vercel.app/mac/<id>`) gösterir.
- Mesajlarda yalnızca ad soyad, tarih, saat, takım sayıları, takım listeleri, sonuç ve maç bağlantısı bulunur. Telefon numarası veya başka kişisel bilgi yoktur. İsimlerdeki WhatsApp biçimlendirme karakterleri (`* _ ~` ve ters tırnak) ve satır sonları temizlenir.
- Paylaşım kutusu şu durumlarda **çıkmaz veya kaybolur:** işlem başarısız olduysa; oyuncu zaten "gelemeyecek" iken tekrar bildirdiyse (yeni bir değişiklik yok); **Tekrar katılabilirim** için; sayfa yenilendiğinde katılım kaydı veya sonuç bu arada değiştiyse. Kadro paylaşımı ayrıca kaydedilmemiş kadro değişikliği varken, son kadro kaydı başarısız olduysa ve iptal edilmiş, başlamış veya tamamlanmış maçta görünmez; sayfa açıkken maç başladıysa sunucu reddeder. Böylece eski bilgi paylaşılmaz.
- Gelemeyecekler kadro mesajlarına girmez. Yedek yoksa Yedekler bölümü yazılmaz. Yedekteki bir oyuncunun "gelemeyeceğim" mesajında takımda boş yer yazmaz. Sonuç mesajında skor yoktur (yalnızca kazanan veya beraberlik).

**Panoya kopyalama (Safari dahil):**

- Tarayıcılar panoya yazmayı yalnızca kullanıcının tıklamasından sonraki kısa bir süre içinde kabul eder. Kadro mesajı tıklamadan sonra sunucudan geldiği için kopyalama, tıklama anında **mesaj gelmeden önce** başlatılır: destekleyen tarayıcılarda (Safari/iOS Safari, Chrome, Edge, Android Chrome) `navigator.clipboard.write()` ile, içeriği sunucu yanıtını bekleyen bir `ClipboardItem` verilir. Bu yoksa veya reddedilirse metin gelince `writeText` denenir; Clipboard API hiç yoksa eski `execCommand('copy')` yöntemi kullanılır. Kod: `lib/clipboard.ts`.
- **"✓ Mesaj panoya kopyalandı."** yalnızca kopyalama gerçekten başarılı olduysa yazılır. Tarayıcı yanıt vermezse 5 saniye sonra başarısız sayılır.
- Mesaj hazırlandı ama panoya yazılamadıysa: "Mesaj hazırlandı ancak panoya otomatik kopyalanamadı." uyarısı, hazırlanan metin seçilebilir bir kutuda (tıklayınca tamamı seçilir, hazırlandığı saat yazar) ve **Hazırlanan Mesajı Kopyala** düğmesi çıkar. Bu düğme aynı metni yeni bir tıklamayla, sunucuya gitmeden doğrudan kopyalar. Yine olmazsa metin elle kopyalanabilir.
- Sunucu mesajı hazırlayamadıysa (ör. sayfa açıkken maç başladı, oturum düştü, bağlantı yok) bu pano hatasından ayrı olarak "Mesaj hazırlanamadı: …" yazılır ve önceki mesaj saklanmaz.
- Kadro hazırlandıktan sonra sayfadaki kadro değiştiyse (kayıt sürümü farklı) eski mesaj gösterilmez ve tekrar kopyalanmaz; "Kadro bu arada değişti…" yazar, düğmeye yeniden basmak güncel mesajı üretir.

**Maliyetsiz mimari:** paylaşım yalnızca herkese açık `https://wa.me/?text=<mesaj>` (bilgisayar) ve `whatsapp://send?text=<mesaj>` (telefon) bağlantıları ve tarayıcının paylaşım menüsüyle yapılır; alıcı veya telefon numarası belirtilmez. WhatsApp Business/Cloud API, Meta hesabı, resmi olmayan kütüphane, bot, zamanlanmış görev, kuyruk, yeni tablo, migration, ortam değişkeni veya npm paketi yoktur.

**Sınırlamalar:** gönderim kullanıcının elindedir ve doğrulanamaz. Katılım ve sonuç kutusundaki mesaj işlemin yapıldığı andaki kayıttır; başka birinin sonraki değişikliği açık sayfaya sayfa sunucudan yenilendiğinde yansır ve kutu o zaman kaybolur (kadro mesajı her tıklamada yeniden üretildiği için bu durum kadro için geçerli değildir). Kadro düğmesi WhatsApp sekmesini tıklama anında açar ve mesaj hazır olunca WhatsApp adresine yönlendirir; tarayıcı yeni sekmeyi engellerse uyarı çıkar ve **Mesajı Kopyala** kullanılabilir. WhatsApp'ın yüklü olmadığı bilgisayarda wa.me sayfası WhatsApp Web'e yönlendirir. WhatsApp yüklü olmayan telefonda `whatsapp://` açılamaz (iPhone'da "adres geçersiz" uyarısı); bu durumda **Mesajı Kopyala** veya **Diğer Uygulamalarla Paylaş** kullanılır. Sitenin WhatsApp'ın açılıp açılmadığını anlaması mümkün değildir (tahmine dayalı zamanlayıcı kullanılmaz). Çok uzun mesajlar bazı tarayıcılarda bağlantı uzunluğu sınırına takılabilir; bu projedeki mesajlar (en fazla ~30 isim) bu sınırın çok altındadır.

## 13. Canlı ortam doğrulama adımları

1. Siteyi telefondan açın. Giriş ekranı gelmeli.
2. Kendi bilgilerinizle kayıt olun. Ana sayfa açılmalı.
3. Çıkış yapın ve aynı telefonla farklı bir adla girmeyi deneyin. Hata mesajı görmelisiniz.
4. `/admin` adresinden admin girişi yapın. Üst menüde **Yönetim** bağlantısı görünmeli.
5. Bir maç oluşturun ve ana sayfada göründüğünü kontrol edin. Maçı iptal edin: ana sayfada "Bu haftaki maç iptal edildi" yazmalı. Ardından **Maçı Tekrar Planla** ile geri alın.
6. Tablolara doğrudan erişimin kapalı olduğunu kontrol edin. Aşağıdaki komutu Supabase'in **publishable/anon** (gizli olmayan) anahtarıyla çalıştırın. `permission denied` yanıtı almalısınız:

   ```bash
   curl "https://<proje>.supabase.co/rest/v1/players" -H "apikey: <publishable-anahtar>"
   ```

7. **Kadro kopyalama:** yeni maç oluştururken **Önceki maçın kadrosunu kopyala** önizlemesindeki sayıların son tamamlanan maçla (gelemeyecekler ve pasifler hariç) uyuştuğunu, yeni maçın "Planlandı" ve sonuçsuz oluştuğunu, liderlik tablosunun değişmediğini kontrol edin.
8. **Katılım:** kadroda olduğunuz gelecek maçın detayında **Bu maça gelemeyeceğim** deyin. Takım sayısı bir düşmeli, adınız **Gelemeyecekler** altında görünmeli. **Tekrar katılabilirim** ile **Yedek** listesine geçtiğinizi görün. Admin panelinde dört bölümün sayıları aynı olmalı.
9. **Eski ekran koruması:** admin panelini bir sekmede açın, başka cihazdan bir oyuncu olarak "gelemeyeceğim" deyin, sonra admin sekmesinde kadroyu kaydetmeyi deneyin. "Maç kadrosu başka bir kullanıcı tarafından güncellendi…" mesajı görünmeli ve ekran güncel kadroya dönmeli.

10. **WhatsApp paylaşımı:** kadronuzdaki bir maçta "gelemeyeceğim" deyin; **WhatsApp'ta Paylaş** düğmesine basın, WhatsApp'ta mesajın ad soyadınızı, tarih/saati, takım sayılarını ve `https://sehri-naz-halisaha.vercel.app/mac/<id>` bağlantısını içerdiğini görün. Göndermek istemiyorsanız grubu seçmeden kapatın. Ardından **Tekrar katılabilirim** deyin (paylaşım kutusu çıkmamalı). Admin olarak eksik kadroda **Kadroları WhatsApp'ta Paylaş**'ın eksik oyuncu duyurusunu, 7/7 kadroda **KADROLAR HAZIR!** mesajını açtığını; sonuç girince **Maç Sonucunu WhatsApp'ta Paylaş** düğmesinin çıktığını ve **Mesajı Kopyala**'nın çalıştığını kontrol edin.
11. **Panoya kopyalama (Safari, iPhone, Chrome, Android):** her cihazda admin olarak eksik kadroda **Mesajı Kopyala**'ya basın; "✓ Mesaj panoya kopyalandı." yazmalı ve WhatsApp'a yapıştırınca 7 numaralı yer, `❌ BOŞ` satırları ve kalın başlıklar görünmeli. "kopyalanamadı" uyarısı çıkarsa **Hazırlanan Mesajı Kopyala** ile tekrar deneyin; bu da olmazsa metni kutudan elle kopyalayın ve durumu (cihaz, tarayıcı, sürüm) not edin.
12. **Telefondan WhatsApp (iPhone ve Android):** admin olarak eksik kadroda **Kadroları WhatsApp'ta Paylaş** → **WhatsApp Uygulamasında Aç**'a dokunun. WhatsApp ara sayfa olmadan açılmalı, kişi/grup seçim ekranı gelmeli; grubu seçince mesaj (7 numaralı yer, `❌ BOŞ`, kalın başlıklar, bağlantı) hazır olmalı. Göndermek istemiyorsanız göndermeden çıkın. **Diğer Uygulamalarla Paylaş** menüsünü açıp kapatın (hata çıkmamalı). Oyuncu olarak "gelemeyeceğim" deyip **WhatsApp'ta Paylaş**'ın tek dokunuşla WhatsApp'ı açtığını kontrol edin.
13. **Admin bildirimleri:** Bölüm 16.7'deki iki adminli test adımlarını uygulayın.

## 14. Ücretsiz planların bilinen sınırlamaları

- **Supabase Free:** 500 MB veritabanı (bu proje için fazlasıyla yeterli). **7 gün boyunca hiç istek gelmezse proje duraklatılır.** Site her hafta kullanıldığı için bu genelde olmaz. Uzun bir aradan sonra Supabase Dashboard'dan **Restore project** ile tekrar başlatın. Free planda otomatik yedek indirme yoktur. İsterseniz ara sıra Table Editor'dan CSV dışa aktarın.
- **Vercel Hobby:** yalnızca ticari olmayan kullanım içindir (bu proje uygun). Fonksiyon süresi ve aylık kullanım limitleri bu ölçek için yeterlidir.
- Bu projede cron job, ücretli eklenti veya özel domain kullanılmaz. WhatsApp paylaşımı ücretsiz `wa.me` bağlantısıyla yapılır (API veya Meta hesabı yok). Aylık maliyet 0 TL'dir.
- Admin bildirimleri tarayıcıların ücretsiz push servisleri (Apple, Google FCM, Mozilla) üzerinden standart Web Push ile gönderilir. Firebase hesabı, ücretli bildirim servisi, kuyruk, cron veya ek sunucu gerekmez.

## 15. Normal oyuncuların şifresiz girişindeki güvenlik sınırlaması

Oyuncu girişi yalnızca **ad + soyad + telefon numarası** ile yapılır. SMS veya e-posta doğrulaması yoktur. Bu bilgileri bilen biri o oyuncu gibi giriş yapabilir. Küçük bir arkadaş grubunda bu bilinçli olarak kabul edilmiştir, çünkü oyuncular yalnızca **görüntüleme** yapabilir. Alınan önlemler:

- Oyuncu oturumu 30 gün geçerlidir; süre dolunca aynı bilgilerle tekrar giriş yapılır.
- **Katılım bildirimi de bu sınırlamaya tabidir:** bir oyuncunun ad, soyad ve telefonunu bilen biri onun adına "gelemeyeceğim" diyebilir. Etkisi sınırlıdır: oyuncu yalnızca gelemeyecek ↔ yedek arasında geçiş yapabilir, takım seçemez, başka oyuncuyu değiştiremez ve kararı her zaman admin verir. Doğrulamalı giriş (SMS, şifre) bu projenin kapsamı dışındadır.
- Oyuncu oturumu hiçbir şekilde admin yetkisine dönüşmez. Admin çerezi ayrıdır, ayrı rol ile imzalanır ve her admin işleminde sunucuda kontrol edilir.
- Admin oturumu admin kimliğini ve şifre hash'inin parmak izini taşır. Her istekte hesabın hâlâ aktif olduğu ve şifresinin değişmediği veritabanından doğrulanır; pasifleştirme veya şifre değişikliği açık oturumları hemen geçersiz kılar.
- Kayıtlı bir telefonla farklı ad soyad girilirse mevcut kayıt değişmez, giriş reddedilir.
- Telefon numaraları hiçbir sayfada gösterilmez, istemciye gönderilmez ve loglanmaz. Admin panelinde de görünmez.
- Giriş denemeleri IP başına sınırlanır (oyuncu: 10 dakikada 20, admin: 15 dakikada 5 ve saatte toplam 50). Sayaç veritabanında tutulduğu için serverless ortamda da çalışır. IP adresleri saklanmaz, yalnızca hash'leri tutulur.
- Çerezler `HttpOnly`, `SameSite=Lax`, canlı ortamda `Secure`, HMAC ile imzalı ve sürelidir. Yazma işlemleri yalnızca Next.js Server Actions ile yapılır. Bunlar yalnızca POST kabul eder ve `Origin` başlığını kontrol eder (CSRF koruması).
- SQL sorguları parametreli çalışır (Supabase istemcisi ve PostgreSQL fonksiyonları). React çıktıyı otomatik olarak kaçışlar (XSS koruması).

## 16. Admin bildirimleri (Web Push)

Adminler, kadroyla ilgili önemli değişikliklerde telefonlarına otomatik bildirim alır. Standart Web Push kullanılır: tarayıcının kendi push servisi (iPhone/iPad: Apple, Android Chrome: Google FCM), sitenin servis çalışanı (`public/sw.js`) ve VAPID anahtarları. Yerel uygulama, Firebase SDK veya ücretli servis yoktur. Bildirimler **yalnızca adminlere** gider; oyuncular abone olamaz.

### 16.1. Ne zaman bildirim gelir?

Bildirim, işlem veritabanına **başarıyla kaydedildikten sonra**, tüm aktif adminlerin bildirimleri etkin bütün cihazlarına gider. Sayılar kayıtlı kadrodan hesaplanır (yedekler ve gelemeyecekler takım kapasitesine sayılmaz). Tarihler İstanbul saatiyle yazılır.

| Olay | Ne zaman | Bildirim metni (örnek) |
| --- | --- | --- |
| Oyuncu gelemeyecek | Oyuncu "Bu maça gelemeyeceğim" dedi ve durumu gerçekten değişti | ❌ Ahmet Yılmaz gelemeyeceğini bildirdi.<br>🔵 Mavi: 6/7 · 🟠 Turuncu: 7/7<br>⚠️ 1 oyuncuya ihtiyaç var. (kadro hâlâ tamsa bu satır yok) |
| Kadrolar tamamlandı | Admin kaydıyla kadro eksikten 7+7'ye geçti (ilk kez veya eksiklikten sonra yeniden) **veya** önceki maçın kadrosu kopyalanarak oluşturulan yeni (gelecek tarihli) maç 7+7 başladı | ✅ Kadrolar tamamlandı!<br>🔵 Mavi: 7/7 · 🟠 Turuncu: 7/7<br>📅 23 Aralık Çarşamba, 22.00 |
| Kadroda eksiklik | Admin kaydıyla tam kadro (7+7) eksik hale geldi | ⚠️ Kadroda eksiklik oluştu!<br>🔵 Mavi: 6/7 · 🟠 Turuncu: 7/7<br>1 oyuncuya ihtiyaç var. |

Bildirim **gönderilmeyen** durumlar: başarısız veya reddedilen işlem (ör. eski ekranla kayıt), kaydedilmemiş ekran değişikliği, aynı işlemin tekrarı (oyuncu zaten gelemeyecekse), "Tekrar katılabilirim", iki takım da dolu kalırken yapılan takım değişikliği veya yedek ekleme, eksik kadroda ekleme/çıkarma, iptal edilmiş, tamamlanmış veya başlamış maç, kopyalanan kadronun eksik kalması (ör. bir oyuncu pasif), kadrosuz yeni maç, oyuncunun aktif/pasif yapılması (kadro sayıları değişmez), tarih değişikliği, iptal/yeniden planlama ve sonuç girişi. Oyuncunun gelemeyeceğini bildirmesi kadroda eksiklik de yaratırsa **tek** bildirim gider (yukarıdaki ilk satırdaki "⚠️ … oyuncuya ihtiyaç var." satırıyla). Projede ayrı bir "katılım isteği" akışı olmadığı için böyle bir bildirim de yoktur.

Bildirime dokununca ilgili maçın sayfası (`/mac/<id>`) açılır; uygulama zaten açıksa o pencere öne gelir.

**Bilerek bildirim üretmeyen 7+7 yolları:** kadro sayılarını değiştirmeyen ama maçı yeniden "canlı" yapan işlemler bildirim göndermez: iptal edilmiş 7+7 maçın yeniden planlanması (İptal Et → Yeniden Planla) ve başlamış bir maçın tarihinin ileriye alınması. Kadro değişmediği için "Kadrolar tamamlandı!" yanıltıcı olurdu. Veritabanında elle (SQL Editor) yapılan değişiklikler ve eski uygulama sürümünün 5 parametreli `save_roster` çağrısı da bildirim üretmez.

### 16.2. VAPID anahtarlarını üretme (bir kez, kendi bilgisayarınızda)

```bash
npx web-push generate-vapid-keys --json
```

Çıktıdaki `publicKey` → `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `privateKey` → `VAPID_PRIVATE_KEY`. Özel anahtarı bir parola yöneticisinde saklayın; GitHub'a, sohbet gruplarına veya ekran görüntüsüne koymayın. Lokal geliştirme için ayrı bir anahtar çifti üretip `.env.local` dosyasına yazabilirsiniz.

### 16.3. Vercel ortam değişkenleri

Vercel → Project → Settings → Environment Variables → **Production**:

| Değişken | Değer |
| --- | --- |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | 16.2'deki `publicKey` |
| `VAPID_PRIVATE_KEY` | 16.2'deki `privateKey` (yalnızca sunucu) |
| `VAPID_SUBJECT` | `mailto:` ile başlayan bir e-posta adresiniz (ör. `mailto:adiniz@example.com`) |

Değişkenleri ekledikten veya değiştirdikten sonra **Deployments → Redeploy** yapın. Anahtar çiftini sonradan değiştirirseniz mevcut abonelikler çalışmaz; her admin cihazında bildirimleri yeniden etkinleştirmelidir (uygulama eski aboneliği kendisi bırakır).

### 16.4. Yayın sırası

1. **Migration:** Bölüm 6.4'teki `0005_push_notifications.sql` adımlarını uygulayın (şu anki sürüm etkilenmez).
2. **Ortam değişkenleri:** 16.2–16.3. (İsterseniz bu adımı atlayıp önce bildirimsiz yayınlayabilirsiniz; uygulama normal çalışır.)
3. **Merge:** PR'ı `main`'e merge edin; Vercel yeni sürümü yayınlar.
4. **Kontrol:** Yönetim panelinin en altında **🔔 Bildirim Ayarları** kartı görünmeli. 16.5–16.7 ile cihazları ekleyip test edin.

Migration uygulanmadan yeni sürüm yayınlanırsa kadro kaydı ve katılım bildirimi "Bir hata oluştu" verir; bu yüzden sıra önemlidir.

### 16.5. iPhone / iPad'de etkinleştirme (iOS/iPadOS 16.4 veya üzeri)

iPhone ve iPad'de Web Push **yalnızca ana ekrana eklenmiş uygulamada** çalışır (Safari sekmesinde çalışmaz). Yönetim panelindeki kart, uygulama ana ekranda değilse bu adımları gösterir:

1. Safari'de Paylaş butonuna dokunun.
2. Ana Ekrana Ekle seçeneğini seçin.
3. Uygulamayı ana ekrandan açın.
4. Bildirimleri etkinleştirin.

Notlar:

- Ana ekran uygulaması Safari'den **ayrı oturum** kullanır. Uygulamayı ilk açtığınızda **Yönetim** sayfasından admin olarak yeniden giriş yapın (şifre ve güvenlik kuralları aynıdır). Admin oturumu 12 saat sonra biter; bildirim almaya devam etmek için oturumun açık olması gerekmez.
- **Bildirimleri Etkinleştir**'e dokununca iOS izin sorar; **İzin Ver** deyin. Ardından **Test Bildirimi Gönder** ile deneyin: "✅ Test bildirimi başarılı! Şehri Naz Halısaha bildirimleri etkin." yazar ve birkaç saniye içinde bildirim gelir.
- İzni yanlışlıkla reddettiyseniz: iPhone **Ayarlar → Bildirimler → Şehri Naz** bölümünden açın ve uygulamayı yeniden açın.
- Odak/Rahatsız Etmeyin modları bildirimleri sessize alabilir.

### 16.6. Android'de etkinleştirme (Chrome)

Android'de kurulum gerekmez: Chrome'da siteyi açın, admin olarak giriş yapın, Yönetim panelinin altındaki **Bildirimleri Etkinleştir**'e dokunun ve izin verin. Sonra **Test Bildirimi Gönder** ile deneyin. İsterseniz Chrome menüsü (⋮) → **Ana ekrana ekle / Uygulamayı yükle** ile uygulama gibi de kullanabilirsiniz (zorunlu değil). Kapattığınız izni Chrome → site ayarları (adres çubuğundaki simge) → Bildirimler bölümünden açabilirsiniz. Pil tasarrufu modları bildirimleri geciktirebilir.

### 16.7. İki admin ile test

1. **Admin 1** (ör. iPhone) ve **Admin 2** (ör. Android) kendi cihazlarında 16.5/16.6'daki gibi bildirimleri etkinleştirir ve **Test Bildirimi Gönder**'e basar. Test bildirimi **yalnızca basan adminin o cihazına** gider; diğer admine gitmemelidir.
2. Gelecek bir maçta kadroyu 7+7'ye tamamlayıp kaydedin: iki admin de "✅ Kadrolar tamamlandı!" almalı.
3. Kadrodaki bir oyuncu (veya test için kendi oyuncu hesabınız) maç sayfasında **Bu maça gelemeyeceğim** desin: iki admin de **tek** bildirim almalı ("❌ … gelemeyeceğini bildirdi." ve "⚠️ 1 oyuncuya ihtiyaç var."). Bildirime dokununca maç sayfası açılmalı. Oyuncu **Tekrar katılabilirim** derse bildirim gelmemeli.
4. Yedeği takıma alıp kaydedin: "✅ Kadrolar tamamlandı!" yeniden gelmeli. İki takım arasında oyuncu değiştirip kaydedin: bildirim gelmemeli. Bir oyuncuyu yedeğe alıp kaydedin: "⚠️ Kadroda eksiklik oluştu!" gelmeli.
5. Bir adminin ikinci cihazı varsa (ör. iPad) orada da etkinleştirin; olay bildirimleri iki cihaza da gelmeli.
6. Bir cihazda **Bildirimleri Kapat**: o cihaza artık bildirim gelmemeli, diğerlerine gelmeye devam etmeli.
7. Hesabım → **Çıkış Yap**: önce tarayıcı aboneliği bırakılır, sonra o cihazın kaydı sunucudan silinir; diğer cihazlarınız ve diğer adminler etkilenmez. Aynı cihazda başka bir admin veya oyuncu giriş yaparsa önceki adminin o cihazdaki kaydı da silinir (aynı admin tekrar girerse korunur).

Supabase'de abonelikleri görmek için (yalnızca sayı, adres gösterilmez):

```sql
select a.username, count(s.id) as cihaz, max(s.last_success_at) as son_basarili
from admins a left join push_subscriptions s on s.admin_id = a.id group by a.username order by 1;
```

### 16.8. Sorun giderme

| Belirti | Neden / çözüm |
| --- | --- |
| "Bildirim servisi henüz yapılandırılmadı" | Üç VAPID değişkeninden biri eksik veya hatalı. 16.3'ü kontrol edip **Redeploy** yapın. |
| "Ana ekrana eklemeniz gerekiyor" | iPhone/iPad'de Safari sekmesindesiniz. 16.5'teki adımlarla ana ekrandan açın. |
| "Bu tarayıcı bildirimleri desteklemiyor" | iOS/iPadOS 16.4'ten eski veya push desteklemeyen tarayıcı. iOS'u güncelleyin; Android'de Chrome kullanın. |
| "Bildirim izni reddedildi" | Telefon/tarayıcı ayarlarından site için bildirim iznini açın (16.5/16.6), sayfayı yenileyin. |
| Test başarılı ama bildirim görünmüyor | Odak/Rahatsız Etmeyin, bildirim özeti, pil tasarrufu. iPhone'da Ayarlar → Bildirimler → Şehri Naz → "Bildirimlere İzin Ver" açık olmalı. |
| "…aboneliği geçersiz olmuş" | Push servisi cihazı artık tanımıyor (izin kapatıldı, uygulama silindi, uzun süre kullanılmadı). **Bildirimleri Etkinleştir** ile yeniden ekleyin. |
| Etkinleştirdikten sonra "kapalı" görünüyor | Bu cihaz başka bir admine geçmiş, çıkış yapılmış veya aynı cihazda başka bir hesapla giriş yapılmış olabilir. Yeniden etkinleştirin. |
| "Bu cihazın admin bildirim kaydı sunucudan silinemedi" uyarısı | Çıkış sırasında veritabanına ulaşılamadı. Çıkış tamamlandı; silinecek kayıt bilgisi bu tarayıcıda saklanır ve her sayfa açılışında otomatik tekrar denenir. **Tekrar Dene**'ye basın; bağlantı düzelince uyarı kaybolur. Beklerken bildirimleri telefon/tarayıcı ayarlarından bu site için kapatabilirsiniz. |
| Bildirim hiç gelmiyor | Vercel → Logs'ta "Bildirim gönderilemedi (alan-adı, kod)" satırlarına bakın. 403/400: VAPID anahtarları değişmiş olabilir (cihazda yeniden etkinleştirin). |

Gizlilik: loglara yalnızca push servisinin alan adı ve durum kodu yazılır; cihaz adresi, anahtar, telefon numarası veya bildirim içeriği yazılmaz.

### 16.9. Bildirimleri kapatma ve geri dönüş

- **Geçici olarak kapatmak:** Vercel'de `VAPID_PRIVATE_KEY` değişkenini silip **Redeploy** yapın. Uygulama bildirimsiz, normal çalışır; abonelikler silinmez, değişken geri eklenince bildirimler devam eder.
- **Kod geri dönüşü:** Vercel → Deployments → önceki deployment → **Instant Rollback**. Migration geri alınmaz; eski sürüm `push_subscriptions` tablosunu ve yeni fonksiyonları hiç kullanmaz, `save_roster`/`set_attendance` aynen çalışır. Yeni sürüme dönüldüğünde abonelikler yerindedir. Cihazlarda kalan servis çalışanı önbellek kullanmadığı için eski sürümü bozmaz.
- **Tamamen kaldırmak (isteğe bağlı, yalnızca eski sürüme kalıcı dönülecekse):**

  ```sql
  drop table if exists push_subscriptions;
  drop function if exists save_roster_event(bigint, bigint[], bigint[], bigint[], bigint[], boolean, bigint);
  drop function if exists set_attendance_event(bigint, bigint, boolean);
  drop function if exists create_match_event(timestamptz, bigint, bigint, bigint[]);
  drop function if exists roster_snapshot(bigint);
  ```

  Bu komutlar yalnızca bildirim aboneliklerini siler; oyuncu, maç, kadro ve sonuç verilerine dokunmaz. Yeni sürüm yayındayken çalıştırmayın.

### 16.10. Güvenlik ve sınırlamalar

- Abonelik işlemleri (etkinleştir, kapat, durum, test) yalnızca admin oturumuyla çalışır; abonelik her zaman **oturumdaki admine** yazılır, istemciden admin kimliği alınmaz. Cihaz adresi yalnızca bilinen push servislerinden (Apple, Google FCM, Mozilla, Microsoft) olabilir; sunucu başka adreslere istek atmaz (SSRF önlemi).
- Pasif adminlere bildirim gönderilmez; silinen adminin abonelikleri de silinir.
- **Çıkış:** önce tarayıcıdaki abonelik bırakılır (`unsubscribe`, en fazla birkaç saniye beklenir), sonra o cihazın kaydı sunucudan silinir. **Yetki yalnızca sunucuda doğrulanır:** kayıt, sunucunun bu tarayıcıya verdiği imzalı `HttpOnly` cihaz çerezindeki id ile silinir. Tarayıcının bildirdiği adres tek başına hiçbir kaydı sildirmez; yalnızca admin oturumu veritabanında doğrulanmışsa ve kayıt **o admine aitse** (`admin_id` koşulu) yedek yol olarak kullanılır (ör. cihaz çerezi silinmişse). Böylece başka bir adminin veya cihazın kaydı adres gönderilerek silinemez. Yalnızca bu cihazın kaydı silinir; aynı adminin diğer cihazları ve diğer adminler etkilenmez. Push servisi veya veritabanı geçici olarak çalışmasa da çıkış her zaman tamamlanır.
- **Silinemezse:** silinecek kayıt bilgisi kaybolmaz; imzalı `HttpOnly` bir çerezde (`bildirim_sil`, 30 gün) saklanır ve sayfa açılışında, girişte ve çıkışta yeniden denenir. Kullanıcı her sayfada uyarı ve **Tekrar Dene** düğmesi görür. Tarayıcı aboneliği bırakılabildiyse push servisi o adrese artık bildirim iletmez (sunucudaki kayıt sonraki gönderimde 404/410 ile kendiliğinden silinir).
- **Hesap değişimi:** aynı cihazda başka bir admin giriş yaparsa önceki adminin o cihazdaki kaydı silinir. Oyuncu girişi yapılırsa, cihazda o adminin oturumu hâlâ açık değilse admin kaydı silinir (admin oturumu 12 saatte dolduktan sonra aynı cihazda oyuncu olarak giren admin bildirimleri yeniden etkinleştirmelidir). Aynı admin tekrar giriş yaparsa kayıt korunur. Normal kullanımda bildirimler arka planda gelmeye devam eder; sitenin açık kalması veya oturumun açık olması gerekmez.
- Bildirim içeriği yalnızca oyuncu adı ve takım sayılarıdır; telefon numarası, şifre veya anahtar içermez. İçerik push servisine şifreli (aes128gcm) gider.
- Servis çalışanı yalnızca bildirimi gösterir ve dokununca siteyi açar. Hiçbir sayfa, veri veya API yanıtı önbelleğe alınmaz; yeni sürüm yayınlanınca eski kod çalışmaya devam etmez (`/sw.js` önbelleksiz sunulur).
- Gönderim, işlemin yanıtı döndükten sonra Next.js `after()` ile yapılır (Vercel istek ömrünü bunun için uzatır). Bildirim gönderilemese bile işlem geri alınmaz ve kullanıcıya hata gösterilmez. Her istek en fazla 5 saniye bekler; geçici hata (429, 5xx, ağ) bir kez yeniden denenir; 404/410 dönen abonelik silinir.
- **En iyi çaba (best-effort):** sunucu tarafı yeniden deneme kuyruğu yoktur. Push servisine ulaşılamazsa o bildirim kaybolabilir. Kapalı veya çevrimdışı telefona bildirim en fazla 6 saat bekletilir. Teslim ve gösterim tamamen Apple/Google servislerine ve telefon ayarlarına bağlıdır; site bildirimin görüldüğünü doğrulayamaz.
- Aynı olay için tek bildirim: kararlar veritabanında işlemle aynı anda verilir; tekrar gönderim veya reddedilen işlem bildirim üretmez. Push servisi aynı olayın bekleyen kopyasını değiştirir (`Topic`), cihaz aynı etiketli bildirimi tek gösterir.
- **Kaçınılmaz sınırlamalar (çıkış):**
  - Çıkıştan hemen önce gönderilmiş bildirim (push servisine iletilmiş veya kapalı telefon için en fazla 6 saat bekletilen) geri çağrılamaz. Tarayıcı aboneliği bırakılamadıysa böyle bir bildirim çıkıştan sonra yine de görünebilir.
  - Çıkışla aynı anda başlamış bir gönderim (alıcı listesi çıkıştan önce okunmuş) o cihaza bir bildirim daha iletebilir.
  - JavaScript kapalıyken çıkışta tarayıcı aboneliği bırakılamaz; yalnızca sunucu kaydı silinir.
  - Cihaz çerezi silinmiş **ve** admin oturumu dolmuşsa sunucu bu cihazın kaydını güvenle belirleyemez, bu yüzden kaydı silmez. Tarayıcı aboneliği yine bırakılır; push servisi sonraki gönderimde 404/410 döner ve kayıt kendiliğinden silinir.
  - Çerezler silinmişse veya başka bir tarayıcı kullanılmışsa çıkış o cihazın kaydını bulamayabilir. Bu durumda bildirim ayarları ekranından **Bildirimleri kapat** kullanılabilir, ya da site için bildirim izni telefon ayarlarından kapatılabilir.
- Gelecekte oyuncu bildirimleri eklenmek istenirse aynı tablo ve servis çalışanı genişletilebilir; bu PR'da yoktur.
