# GameZone bulut üyeliği kurulumu

Bu proje Supabase kullanır. Bu depoda Supabase projesi bağlı olmadığı için gerçek bir bulut veritabanı otomatik oluşturulmadı. Üyelik ve yönetici paneli için bir Supabase projesi gerekir.

## 1. Supabase projesi oluştur

1. https://supabase.com adresinden giriş yap ve yeni bir proje oluştur.
2. Proje hazır olunca Project Settings / API Keys bölümünden Project URL ve **Publishable key** değerini kopyala.
3. Secret key veya service_role anahtarını masaüstü launcher'a kesinlikle girme.

## 2. Veritabanını hazırla

1. Supabase Dashboard içindeki SQL Editor'ü aç.
2. Bu depodaki \`supabase/schema.sql\` dosyasının tamamını çalıştır.
3. Auth / URL Configuration bölümünde gerekli e-posta doğrulama ayarlarını kontrol et. E-posta doğrulaması açıksa kayıt sırasında gelen bağlantıyı onayla.

## 3. Launcher'a bağlan

GameZone Launcher'ı aç. Ayarlar > Bulut bağlantısı bölümüne:
- Project URL
- Publishable key

değerlerini girip kaydet. Bu anahtar istemci için tasarlanmış public anahtardır; yetki kontrolünü RLS politikaları yapar.

## 4. Kendi hesabını yönetici yap

Launcher'dan kendi e-posta adresinle kayıt ol ve hesabı doğrula. Sonra Supabase SQL Editor'de \`supabase/bootstrap-admin.sql\` dosyasını aç, örnek e-posta adresini kendi e-posta adresinle değiştir ve çalıştır.

Yönetici rolü uygulama içinden kullanıcılara verilemez. Rol ataması sadece proje sahibi tarafından SQL Editor'de yapılır. Bu, sıradan kullanıcıların kendilerini yönetici yapmasını engeller.

## 5. Katalog yönetimi

Yönetici hesabıyla launcher'a giriş yaptıktan sonra Yönetim Paneli menüsü görünür. Buradan oyun ekleyebilir, düzenleyebilir, yayımlayabilir veya kaldırabilirsin.

Oyunların \`downloadUrl\` alanına doğrudan dosya indirme bağlantısı ekle. Google Drive/MEGA paylaşım sayfası gibi HTML sayfaları uygulama içi indirme motoruna doğrudan dosya gibi verilemez; sağlayıcının doğrudan indirme URL'si gerekir.

## Güvenlik notları

- \`profiles\`, \`user_roles\` ve \`games\` tablolarında RLS açıktır.
- Yönetici kontrolü kullanıcının düzenleyebildiği metadata'ya dayanmaz; ayrı \`user_roles\` tablosundan yapılır.
- Uygulamada yalnızca publishable key bulunmalıdır. Secret/service_role anahtarı asla dağıtılmaz.
- Yeni Supabase projelerinde Data API tabloları otomatik açılmayabileceğinden şema dosyası gerekli en düşük GRANT'leri RLS ile birlikte verir.
