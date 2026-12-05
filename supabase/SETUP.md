# GameZone Supabase kurulumu

Bu belge GameZone Launcher 0.6.1'in ortak katalog, üyelik ve kurucu yönetimi için kullandığı Supabase backend'ini açıklar.

## Mimari

- **Supabase Auth:** Üye e-posta kaydı/girişi ve kurucu girişi.
- **Postgres:** Oyun kataloğu, kategoriler, çok parçalı indirme kayıtları, oyun yamaları, profiller, rol kayıtları ve favoriler.
- **Row Level Security (RLS):** Yayınlanmış katalog herkese okunur; katalog yönetimi yalnızca `user_roles.role = 'admin'` olan hesaba açıktır.
- **Cihazda saklananlar:** İndirmeler, oyun dosyaları, kurulum yolları, launcher ayarları, misafir favorileri ve oynama süresi.
- **Dosya depolama:** Oyun dosyaları Supabase Storage'a yüklenmez. İndirme bağlantıları harici HTTPS/Google Drive/MediaFire adresleri olabilir.

## Mevcut proje

Bu depodaki `cloud-config.cjs` dosyası GameZone projesinin URL'sini ve istemci için kullanılabilen publishable anahtarını içerir. Publishable anahtar istemcide kullanılmak üzere tasarlanmıştır ve RLS politikalarının yerine geçmez.

Başka bir Supabase projesine geçerken `cloud-config.cjs` içindeki URL, publishable key ve kurucu e-posta alanını kendi projenle değiştir. Supabase **secret** veya eski `service_role` anahtarını asla buraya yazma.

## Veritabanını hazırlama

### Yeni Supabase projesi

1. Supabase projesi oluştur.
2. SQL Editor'ü aç.
3. `supabase/schema.sql` içeriğini bir kez çalıştır.
4. Uygulamanın `cloud-config.cjs` dosyasını bu projenin URL ve publishable anahtarıyla güncelle.

### Zaten çalışan GameZone projesi

- Veritabanına aynı şemayı ikinci kez uygulamaya çalışma.
- Gerekli güncellemeleri `supabase/migrations/` klasöründeki SQL dosyalarını tarih sırasıyla uygulayarak yap.
- Migration'lar tekrar tekrar uygulandığında güvenli olacak şekilde yazılmaya çalışılmıştır; yine de önce veritabanı yedeği al.
- RLS ve tablo izinlerinin durumunu Supabase Dashboard > Advisors / Database bölümünden kontrol et.

## Kurucu hesabı oluşturma

Kurucu için herkese açık kayıt ekranı yoktur. Kurucu Auth kullanıcısı ve admin rolü proje sahibi tarafından hazırlanır.

1. Supabase Dashboard > Authentication > Users bölümünde bir kullanıcı oluştur.
2. E-posta alanını `<kurucu-kullanıcı-adı>@<founderEmailDomain>` biçiminde ayarla. Kurucu giriş ekranında e-posta yerine yalnızca kullanıcı adı girilir.
3. Güçlü ve benzersiz bir parola belirle; bu parolayı GitHub'a, SQL dosyasına veya istemci koduna yazma.
4. `supabase/bootstrap-admin.sql` dosyasındaki yer tutucu e-posta adresini az önce oluşturduğun Auth e-postasıyla değiştir.
5. SQL'i Supabase SQL Editor'de çalıştır.
6. `public.user_roles` tablosunda kullanıcı için `admin` rolü oluştuğunu doğrula.
7. Launcher'da Kurucu girişi ekranını açıp kullanıcı adı ve parolayla giriş yap.

Kurucu Auth e-postası bu kullanımda dahili kimliktir; gerçek bir posta kutusu olarak kullanılmak zorunda değildir. Projenin e-posta alan adı davranışı farklıysa kurucu eşlemesini `cloud-config.cjs` ve `cloud-store.cjs` içinde uyumlu hâle getir.

## Üye hesapları

Normal üyeler launcher içindeki kayıt ekranından kendi e-posta adresleri ve parolalarıyla kayıt olur. Parolalar istemci uygulama kodunda tutulmaz; Supabase Auth tarafından yönetilir.

Gerçek kullanıcı dağıtımından önce Supabase Auth e-posta doğrulama ayarlarını, SMTP sağlayıcısını, parola politikasını, rate limit'leri ve yönlendirme URL'lerini yapılandır. Varsayılan test e-posta gönderimi toplu/üretim dağıtımı için tasarlanmamıştır.

## RLS ve yetkilendirme

- `public.profiles`: Kullanıcı kendi profil satırını okuyup görünen adını güncelleyebilir.
- `public.user_roles`: Kullanıcı kendi rol kaydını görebilir; admin rolü kullanıcı metadatasından alınmaz.
- `public.games`: Anonim ve normal üyeler yalnızca `is_published = true` ve `status = 'available'` oyunları okuyabilir. Admin tüm oyunları okuyup yönetebilir.
- `public.game_updates`: Yayımlanmış oyunlara ait yamalar okunabilir; yönetici yetkisi yazma işlemlerini korur.
- `public.favorites`: Üye yalnızca kendi favorilerini okuyup ekleyip silebilir.

Admin rolünü sadece proje sahibi SQL ile atamalıdır. Uygulama istemcisinden service-role anahtarı kullanarak RLS'i aşma.

## Güvenli yapılandırma

- `cloud-config.cjs` yalnızca proje URL'si ve publishable anahtar içermelidir.
- Supabase secret/service-role anahtarı, kurucu parolası, SMTP parolası, GitHub token'ı veya kullanıcı erişim token'ları commit edilmemelidir.
- Oturum yenileme bilgileri Electron `safeStorage` ile Windows kullanıcı verisine şifrelenmiş olarak kaydedilir.
- Üretim öncesi Supabase Security Advisor/RLS kontrollerini ve Auth loglarını incele.
- Yeni bir proje/fork yayımlarken GitHub Actions ve Supabase izinlerini kendi yöneticin adına kontrol et.

## Veri kapsamı

Bulut: oyun kataloğu, oyun yamaları, üye profili ve üye favorileri.

Cihaz: indirme kuyruğu, indirilen oyunlar, kurulum yolu, launcher tercihleri, misafir favorileri ve oynama süresi. Cihaz verileri şu an başka bilgisayara eşitlenmez.
