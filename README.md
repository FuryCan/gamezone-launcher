# GameZone Launcher

GameZone Ailesi için Windows 10/11 x64 masaüstü oyun merkezi. Erken erişim sürümü.

## Bu repoda bulunan özellikler

- Modern Windows masaüstü arayüzü; oyun kataloğu, arama, kategori filtresi ve favoriler
- Doğrudan HTTPS oyun dosyaları için uygulama içi indirme kuyruğu
- İndirme yüzdesi, geçici dosyaya yazma, duraklatma/devam ettirme, iptal ve uygulama yeniden açıldığında kuyruk durumunun geri yüklenmesi
- HTTP Range destekleyen sunucularda devam ettirme; isteğe bağlı SHA-256 kontrolü
- İndirilen ZIP dosyalarını seçilen klasöre çıkarma
- EXE/MSI yükleyicisini ana süreçte onay alarak açma; oyun EXE yolunu seçip launcher içinden başlatma
- İndirme klasörü seçimi
- Supabase Auth kayıt/giriş/çıkış, çevrimiçi oyun kataloğu ve yönetici işlemleri için istemci entegrasyonu
- Yönetici panelinde oyun ekleme/düzenleme/silme ve oyun yaması yayınlama
- GitHub Releases üzerinden launcher sürümü güncelleme altyapısı

## Geliştirme

Node.js 24 ve npm gerekir.

```bash
npm ci
npm start
```

## Kontrol ve test

```bash
npm run check
npm test
```

## Windows EXE test derlemesi

```bash
npm run dist:win
```

Kurulum dosyası `release/` klasöründe oluşur. `main` dalına her push yapıldığında GitHub Actions, sabitlenmiş `package-lock.json` ile Windows x64 test derlemesi, katalog/sözdizimi kontrolü ve birim testlerini çalıştırır. Derleme sonucu Actions > ilgili workflow run > Artifacts bölümünden indirilir. Test derlemesi GitHub Release yayınlamaz.

## Gerçek launcher güncellemesi yayınlama

`package.json` içindeki sürümü artır ve buna denk gelen `vX.Y.Z` Git tag'ini GitHub'a gönder (örneğin `v0.3.1`). `.github/workflows/release-windows.yml` workflow'u testleri çalıştırır, Windows NSIS kurulum dosyasını üretir ve GitHub Release'e kurulum dosyası ile electron-updater `latest.yml` metaverisini yayımlar. Yayınlanan sonraki sürümleri kurulu launcher başlangıçta kontrol eder ve kullanıcıya indirme/kurma bildirimi gösterir.

GitHub Release yayınlamak için workflow'un `GITHUB_TOKEN` yetkisi kullanılır; repoda PAT veya token saklanmaz. Release tag'i `package.json` sürümüyle aynı olmak zorundadır. İlk gerçek release henüz yayınlanmamıştır.

## Supabase backend kurulumu

Supabase hesabında bir proje oluştur. SQL Editor üzerinden `supabase/schema.sql` dosyasının tamamını çalıştır. Yeni Supabase projelerinde Data API tabloları otomatik olarak dışa açılmadığından şema gerekli GRANT izinlerini açıkça verir. RLS tüm uygulama tablolarında etkindir.

Uygulamayı açtıktan sonra **Hesap > Supabase bağlantısını kur** alanına şunları yaz:

- Project URL: Supabase Dashboard > Project Settings > API bölümündeki proje URL'si
- Publishable key: aynı bölümdeki `sb_publishable_...` anahtarı (eski projelerde anon key kabul edilebilir)

**Secret veya service_role anahtarını uygulamaya asla girme.** Uygulama oturum tokenlarını Windows güvenli depolamasıyla şifreleyerek saklar.

İlk yönetici hesabını oluşturmak için:
1. Launcher'da kayıt ol ve e-posta doğrulamasını tamamla (proje Auth e-posta ayarına bağlı).
2. Supabase SQL Editor'da aşağıdaki sorguda e-posta adresini değiştirerek çalıştır:

```sql
insert into public.admin_users (user_id)
select id from auth.users where lower(email) = lower('SENIN_EPOSTAN@example.com')
on conflict (user_id) do nothing;
```

3. Launcher'da oturumu kapatıp tekrar giriş yap. Yönetici paneli görünür.

Yönetici rolü uygulama içinden verilemez; yalnızca Supabase SQL Editor gibi güvenilir proje yönetim erişimine sahip biri `admin_users` tablosuna kullanıcı ekleyebilir.

## Oyun kaydı kuralları

Yönetici panelinde mümkünse doğrudan dosyaya giden HTTPS indirme adresi gir. `downloadUrl` bir HTML indirme sayfası değil, dosyanın kendisini döndürmelidir. Resume için sunucunun HTTP Range desteği gerekir. Sunucu Range desteklemiyorsa indirme baştan başlatılır. SHA-256 alanı isteğe bağlıdır ancak doldurulursa tamamlanan dosya hash ile doğrulanır.

Paket türleri:
- `zip`: İndirme bittikten sonra seçilen klasöre çıkarılır ve oyun EXE'si seçilebilir.
- `installer`: Kullanıcının onayıyla indirilen EXE/MSI çalıştırılır.
- `portable`: ZIP arşiviyse çıkarılır; ardından çalıştırılabilir dosya seçilebilir.

Oyun dosyalarını Google Drive/MEGA gibi servislerde barındırırken, servis linkinin doğrudan dosya indirmeye izin verdiğini test et. HTML ara sayfaları veya kota/erişim ekranları oyun dosyası yerine inebilir.

## Şu anki sınırlar

- Supabase projesi ve oyun kayıtları bu repoya otomatik oluşturulmaz. Önce SQL şeması ve proje anahtarları kurulmalıdır.
- Yönetici hesabı ilk kez elle yetkilendirilir.
- ZIP çıkarma desteklenir; RAR/7z otomatik çıkarma bu sürümde yoktur.
- EXE/MSI yükleyicileri sessiz kurulmaz; kullanıcı onayıyla Windows'a açılır. Gerçek kurulum dizinini oyun yükleyicisi belirler.
- Oyun başlatmak için kurulumdan sonra EXE dosyası bir kez elle seçilir.
- Yama yayınlama ve yama indirme mevcut; oyun içi binary patch/delta uygulama motoru yoktur.
- Windows kod imzası sertifikası henüz eklenmemiştir; bu nedenle SmartScreen uyarısı görülebilir.
- Gerçek otomatik güncelleme yalnızca ilk GitHub Release (tag ile) yayımlandıktan sonra çalışır.
- Supabase hesabında şu anda bağlı bir proje yok; hesaplar ve çevrimiçi yönetici özellikleri proje kurulup SQL şeması çalıştırıldıktan sonra etkinleşir.
