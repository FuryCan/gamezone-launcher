# GameZone Launcher

GameZone Ailesi için Windows masaüstü oyun merkezi.

## Gereksinimler
- Windows 10/11 x64
- Node.js 22 (yalnızca geliştirme/derleme için)

## Geliştirme
```bash
npm install
npm start
```

## Windows EXE oluşturma
```bash
npm run check
npm run dist:win
```
Kurulum dosyası `release/` klasöründe oluşur.

## GitHub Actions
`main` dalına her push yapıldığında Windows derlemesi çalışır. Sonuçlar Actions > ilgili çalışma > Artifacts bölümünden indirilebilir.

## Oyun kataloğu
`games.json` dosyasına oyun ekleyin. `downloadUrl` alanına yalnızca HTTPS üzerinden dağıtım izniniz olan dosyanın/indirme sayfasının bağlantısını yazın. Şimdiki sürüm bağlantıyı varsayılan tarayıcıda açar; uygulama içi indirme ve kurulum motoru henüz eklenmemiştir.

## Güncellemeler
electron-updater, GitHub Releases üzerinden güncelleme kontrolü yapacak şekilde yapılandırılmıştır. Otomatik güncellemenin çalışması için GitHub Release içine electron-builder tarafından oluşturulan `latest.yml` ve kurulum dosyaları yüklenmelidir. İlk kurulum/derleme doğrulandıktan sonra sürüm yayın akışı etkinleştirilir.

## Mevcut kapsam
Bu depo çalışan bir Electron masaüstü başlangıç sürümüdür. Üyelik, Supabase yönetici paneli, gerçek indirme ilerlemesi, oyun kurulumu/başlatılması ve oyun yamaları henüz tamamlanmamıştır.