# GameZone Launcher

Windows 10/11 (64-bit) için geliştirilen GameZone masaüstü oyun kütüphanesi ve indirme yöneticisi.

[![Windows Build](https://github.com/FuryCan/gamezone-launcher/actions/workflows/build-windows.yml/badge.svg?branch=main)](https://github.com/FuryCan/gamezone-launcher/actions/workflows/build-windows.yml)
[![CodeQL](https://github.com/FuryCan/gamezone-launcher/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/FuryCan/gamezone-launcher/actions/workflows/codeql.yml)
![Windows](https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-2876c7)
![Version](https://img.shields.io/badge/version-0.6.2-5865F2)

> **Proje durumu:** 0.6.2 sürümü `main` dalında ve GitHub Release olarak yayımlanmaya hazır. Release yayımlandığında Windows kurulum dosyası ve electron-updater metadata dosyaları Actions tarafından eklenecek.

## Özellikler

- **Ortak oyun kataloğu:** Yayınlanan oyunlar Supabase üzerinden üyelere ve misafirlere gösterilir. Kurucu hesabı oyun ekleyebilir, düzenleyebilir, yayımlayabilir ve oyun yamaları yönetebilir.
- **Hesaplar:** Misafir kullanımı, e-posta ile GameZone üyeliği ve yetkili kurucu girişi.
- **İndirme yöneticisi:** İlerleme takibi, duraklatma, devam ettirme, iptal, kuyruk ve aynı anda 1–6 indirme ayarı.
- **Bağlantı desteği:** Doğrudan HTTPS dosya adresleri ve herkese açık Google Drive / MediaFire dosya paylaşım sayfaları.
- **Dosya doğrulama:** İsteğe bağlı SHA-256 kontrolü; sunucu destekliyorsa HTTP Range ile kaldığı yerden devam.
- **Paket biçimleri:** ZIP arşivi, EXE/MSI kurulum dosyası ve portable paket.
- **Çok parçalı oyunlar:** Oyun başına 2–20 ayrı indirme parçası tanımlanabilir. Parçalar ayrı dosyalar olarak indirilir.
- **Oyun yamaları:** Sürüm, açıklama, dosya ve zorunlu güncelleme bilgileri.
- **Oyun kütüphanesi:** Oyunu başlatma dosyasını seçme, kurulu oyunları yönetme ve oyun kaldırma.
- **Oynama süresi:** Oyun süreçleri izlenir ve oynama süresi cihazda kaydedilir.
- **Beş arayüz teması:** Standart, Kış, Yaz, Midnight ve Carbon. Standart varsayılandır; özel temalar üye/kurucu oturumuyla açılır.
- **Sistem seçenekleri:** Sistem tepsisine küçültme, arka planda kaynak tasarrufu ve indirme kuyruğu ayarları.
- **Otomatik güncelleme:** GitHub Release kanalına yüklenen yeni sürümler uygulama içinden kontrol edilebilir.

## Kurulum

1. [GitHub Releases](https://github.com/FuryCan/gamezone-launcher/releases/latest) sayfasını aç.
2. En yeni `GameZone-Launcher-Setup-x.y.z.exe` dosyasını indir.
3. Kurulum dosyasını çalıştır ve Windows yönergelerini takip et.
4. Uygulamayı aç. Misafir olarak kullanabilir veya üye hesabınla giriş yapabilirsin.

**Güncel sürüm:** GameZone Launcher 0.6.1 yayımlandı. [Son sürümü indir](https://github.com/FuryCan/gamezone-launcher/releases/latest). Actions altındaki artifact'lar test/önizleme amaçlıdır ve saklama süresi sınırlıdır; kullanıcı dağıtımı için Releases sayfasını kullan.

## İlk kullanım

- **Oyun kataloğu:** Ana Sayfa veya Oyun Kütüphanesi bölümünden yayımlanan oyunları gör.
- **İndirme:** Oyunun indirme kartından oyunu indir. İndirme Kuyruğu bölümünde duraklatma, devam ettirme ve iptal seçeneklerini kullan.
- **Kurulum:** ZIP paketleri otomatik çıkarılır. EXE/MSI dosyaları Windows kurulumunu başlatmadan önce onay ister. Portable oyunlar indirme klasöründe tutulur.
- **Başlatma:** Kurulumdan sonra oyunun `.exe` dosyasını bir kez seç; sonraki açılışları GameZone üzerinden yapabilirsin.
- **Oyun ekleme:** Kurucu hesabıyla Kurucu Paneli'ne gir. Oyun bilgilerini, kategorileri, dosya/indirme bağlantısını ve boyutunu ekle. Oyunun herkese görünmesi için **Katalogta yayınla** seçeneğini etkinleştir.
- **Temalar:** Ayarlar > Görünüm bölümünden tema seç. Misafirlerde Standart tema kullanılabilir; diğer temalar üye/kurucu girişi gerektirir.

## İndirme bağlantıları ve dosya notları

- Google Drive dosyası için tek dosyalık, erişimi **Bağlantıya sahip herkes** olarak ayarlanmış paylaşım bağlantısı kullan.
- MediaFire için herkese açık tek dosya paylaşım bağlantısı kullan. Özel, klasör, doğrulama isteyen veya indirme kotası dolmuş bağlantılar çalışmayabilir.
- Doğrudan bağlantıların HTTPS üzerinden gerçek dosyayı döndürmesi gerekir. Launcher HTML/web sayfasını arşiv olarak kaydetmemek için HTML yanıtlarını reddeder.
- Duraklatma/devam ettirme, indirme sunucusunun HTTP Range desteğine bağlıdır. Sağlayıcı bağlantıyı sınırlandırıyorsa hız veya erişim garantisi verilemez.
- Çok parçalı arşivlerin tüm parçalarını aynı klasöre indir. Parçaları otomatik birleştirme/çıkarma yapılmaz; arşiv biçimine uygun bir arşiv yöneticisiyle aç.
- ZIP dışında RAR/7z gibi arşivler otomatik çıkarılmaz.
- EXE/MSI yükleyicileri otomatik/sessiz kurulmaz; kullanıcı onayıyla açılır.

## Hesaplar ve veri saklama

| Veri | Saklandığı yer |
|---|---|
| Yayınlanmış oyun kataloğu ve oyun yamaları | Supabase |
| Üye profili ve üye favorileri | Supabase |
| Misafir profili ve misafir favorileri | Bu Windows kullanıcısının cihazı |
| İndirilen oyun dosyaları ve kurulum yolları | Bu cihaz |
| İndirme kuyruğu ve launcher ayarları | Bu cihaz |
| Oynama süresi | Bu cihaz |

Oynama süresi şu an cihazlar arasında eşitlenmez. Üye hesabına giriş yapmak, oyun dosyalarını veya kurulum yollarını başka bilgisayara taşımaz.

## Geliştirme

### Gereksinimler

- Node.js 24
- Windows 10/11 x64 (Windows kurulum paketi oluşturmak için)
- Git

### Yerel çalıştırma ve test

```bash
npm ci
npm start
npm run check
npm test
```

Windows kurulum dosyası oluşturmak için:

```bash
npm run dist:win
```

Derleme çıktısı `release/` klasörüne yazılır.

### Supabase kurulumu

Supabase veritabanı şeması, ilk kurulum SQL'i ve güncelleme migration'ları `supabase/` klasöründedir. Yeni proje veya mevcut proje kurulumu için [Supabase kurulum rehberine](supabase/SETUP.md) bak.

İstemciye yalnızca Supabase **publishable** anahtarı konabilir. `service_role`, secret key, yönetici parolası veya erişim token'ı hiçbir zaman GitHub'a ya da istemci paketine eklenmemelidir.

## Sürüm yayımlama

Windows derleme workflow'u her push'ta kaynak kontrolünü ve testleri çalıştırır; kurulum EXE'sini Actions artifact'ı olarak saklar.

Kalıcı GitHub Release yayımlamak için:

1. Değişiklikleri `main` dalına birleştir.
2. `package.json` sürümünün yayımlamak istediğin sürüm olduğundan emin ol.
3. [Yeni GitHub Release oluştur](https://github.com/FuryCan/gamezone-launcher/releases/new).
4. Tag alanına sürümle eşleşen etiketi gir. 0.6.2 için `v0.6.2`; hedef olarak `main` seç.
5. Release başlığını `GameZone Launcher 0.6.2` yap ve Release'i yayımla.

Release yayımlandığında `.github/workflows/release-windows.yml` otomatik olarak kontrolleri, Windows derlemesini ve yayımlamayı yapar. EXE yanında `latest.yml` ve `.blockmap` gibi electron-updater metadata dosyaları da Release'e eklenir. Workflow ayrıca `latest.yml` dosyasının mevcut sürüm kurulumunu işaret ettiğini doğrular.

Tag, `package.json` içindeki sürümle birebir eşleşmelidir. Aynı sürüm numarasıyla farklı bir build yayımlamak yerine sürüm numarasını artır.

## Güvenlik

- Electron renderer'ında context isolation ve sandbox etkin; Node.js entegrasyonu kapalıdır.
- Renderer için CSP uygulanır; renderer navigasyonu ve webview eklenmesi engellenir.
- Harici bağlantılar HTTPS kontrolünden geçirilir.
- Supabase oturum verisi Electron `safeStorage` ile Windows kullanıcı verisinde saklanır.
- Katalog/yönetici yetkileri Supabase Row Level Security politikalarıyla kontrol edilir.
- Güvenlik bildirimi için [SECURITY.md](SECURITY.md) dosyasına bak.

**Uyarı:** Windows kurulum paketi kod imzası sertifikasıyla imzalanmamıştır; SmartScreen veya yayıncı doğrulama uyarısı görülebilir. Hiçbir yazılım için yüzde yüz güvenlik garantisi verilemez.

## Lisans

Bu depoda şu anda yeniden kullanım/dağıtım haklarını veren bir açık kaynak lisansı bulunmuyor (`UNLICENSED`). Kaynağı görüntülemek, yazılı izin olmadan kodu yeniden yayımlama veya ticari olarak kullanma hakkı vermez.
