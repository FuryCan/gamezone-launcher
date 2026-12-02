# GameZone Launcher

GameZone Ailesi için Windows masaüstü oyun merkezi. Bu depo şu anda erken erişim masaüstü istemcisini içerir.

## Gereksinimler
- Windows 10/11 x64
- Node.js 22 (yalnızca geliştirme ve yerel derleme için)

## Geliştirme
\`\`\`bash
npm install
npm start
\`\`\`

## Kontroller
\`\`\`bash
npm run check
\`\`\`
Bu komut JavaScript sözdizimini ve oyun kataloğunun veri biçimini kontrol eder.

## Windows EXE oluşturma
\`\`\`bash
npm run dist:win
\`\`\`
Kurulum dosyası release klasöründe oluşur. GitHub Actions, main dalına gönderilen değişikliklerde Windows x64 kurulum dosyasını üretir. Sonucu Actions > ilgili çalışma > Artifacts bölümünden indirebilirsin.

## Oyun kataloğu
Oyunlar games.json dosyasındaki games dizisine eklenir:

\`\`\`json
{
  "games": [
    {
      "id": "benzersiz-oyun-kimligi",
      "title": "Oyun adı",
      "category": "Aksiyon",
      "description": "Kısa açıklama",
      "version": "1.0.0",
      "cover": "https://site.example/kapak.jpg",
      "downloadUrl": "https://site.example/oyun-indirme-sayfasi",
      "size": "25 GB",
      "status": "available"
    }
  ]
}
\`\`\`

id, title, category, description ve version alanları metin olmalıdır. cover ve downloadUrl boş bırakılabilir; dolu olduklarında HTTPS bağlantısı kullanılmalıdır. downloadUrl doğrudan dosya adresi veya indirme sayfası olabilir. Bu sürüm bağlantıyı varsayılan tarayıcıda açar.

## Bu sürümde bulunanlar
- Ana sayfa ve oyun kataloğu arasında gezinme
- Kategori filtresi ve anlık arama
- Oyuna ait açıklama, sürüm, kategori ve dosya boyutu detayları
- Bu bilgisayarda saklanan favori listesi
- Açılan indirme sayfalarının yerel geçmişi
- GitHub Releases üzerinden launcher güncellemesi kontrolü için electron-updater altyapısı
- HTTPS dış bağlantı doğrulaması ve güvenli Electron preload köprüsü

## Henüz tamamlanmayanlar
Bu sürüm gerçek dosya indirme motoru, indirme duraklatma/devam ettirme, oyun kurulumu/başlatılması, üyelik-giriş sistemi, sunucu tabanlı katalog, yönetici paneli ve oyun yamaları içermez. İndirme geçmişi, indirme bağlantısı tarayıcıda açıldığında kayıt tutar; gerçek indirme ilerlemesini göstermez.

Otomatik launcher güncellemesi için yeni sürümlerin latest.yml ve kurulum dosyalarıyla birlikte GitHub Releases alanına yayınlanması gerekir. GitHub Actions test derlemesi yalnızca indirilebilir artifact üretir; kendi başına Release yayınlamaz.
