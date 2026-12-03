# GameZone Launcher

GameZone Ailesi için Windows 10/11 x64 masaüstü oyun merkezi.

## Kullanıcı deneyimi

- E-posta, kayıt veya normal kullanıcı şifresi yoktur.
- İlk açılışta otomatik olarak yerel **Misafir** profili oluşturulur.
- Profil ayarlarından görünen adını değiştirebilir ve **GameZone Üyesi** profil etiketini seçebilirsin. Bu çevrimiçi üyelik hesabı değildir.
- Favoriler, profil bilgileri ve indirme kuyruğu Windows kullanıcı profiline ait uygulama verilerinde saklanır.
- Aynı Windows hesabını kullanan uygulama kurulumları aynı yerel profili kullanır; farklı Windows kullanıcılarının verileri ayrıdır.

## Kurucu erişimi

Kurucu hesabı e-posta kaydı değildir. Her Windows kullanıcısı için ilk kurulumda bir defa kurucu kullanıcı adı ve güçlü şifre oluşturulur. Şifre açık metin olarak saklanmaz; rastgele salt ve Node.js scrypt özetiyle yerel uygulama verisine yazılır. Kurucu oturumu uygulama kapandığında sona erer.

Kurucu hesabı bu sürümde **yalnızca yerel katalog üzerinde** tam yetkilidir. Kurucu panelindeki ekleme, düzenleme, silme ve yama kayıtları bu Windows kullanıcısının cihazında tutulur. Başka kullanıcıların bilgisayarlarına kendiliğinden eşitlenmez. Merkezi katalog ve tek kurucu hesabının tüm kullanıcılarda ortak çalışması için çevrimiçi bir backend/proje gerekir; bu sürümde üyelik sunucusu kaldırılmıştır.

## İndirme ve oyun yönetimi

- Doğrudan HTTPS indirme bağlantıları için uygulama içi indirme kuyruğu
- İlerleme, duraklatma, devam ettirme ve iptal
- HTTP Range destekleyen sunucularda kaldığı yerden sürdürme
- İsteğe bağlı SHA-256 dosya doğrulama
- ZIP çıkarma ve EXE/MSI kurulum dosyası çalıştırmadan önce Windows onayı
- Oyun EXE'sini seçip launcher içinden başlatma
- Oyun yaması kaydetme ve yama indirme

İndirme bağlantıları doğrudan dosyaya gitmelidir. Drive/MEGA gibi servislerin HTML ara sayfası veya kota uyarısı dosya yerine indirilirse launcher bunu oyun arşivi olarak düzeltemez. Resume için dosya sunucusunun HTTP Range desteği gerekir.

## Geliştirme ve test

Node.js 24 gerekir.

```bash
npm install
npm start
npm run check
npm test
```

## Windows kurulum dosyası

```bash
npm run dist:win
```

GitHub Actions her `main` push'unda kontrolleri, testleri ve Windows x64 kurulum derlemesini çalıştırır. EXE dosyasını Actions > ilgili workflow run > Artifacts bölümünden indirebilirsin.

## Launcher güncellemeleri

Sürüm etiketinin package.json ile eşleşmesi gerekir. Örneğin package sürümünü artırıp `v0.4.1` tag'ini gönderdiğinde `.github/workflows/release-windows.yml` kurulum EXE'sini ve electron-updater `latest.yml` dosyasını GitHub Release olarak yayımlar. İlk gerçek Release henüz yayınlanmamıştır.

## Sınırlar ve güvenlik

- Kurucu hesabı yereldir; bu aşamada tüm kullanıcı bilgisayarları üzerinde ortak yönetim sağlamaz.
- GameZone Üyesi profili yerel bir profil etiketidir, çevrimiçi hesap değildir.
- ZIP otomatik çıkarılır; RAR/7z bu sürümde desteklenmez.
- EXE/MSI sessiz kurulmaz; kullanıcı onayıyla Windows yükleyicisine açılır.
- Oyun başlatma dosyası kurulumdan sonra bir kez seçilir.
- Windows kod imzası sertifikası yoktur; SmartScreen uyarısı görülebilir.
