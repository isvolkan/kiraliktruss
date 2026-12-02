# Kiralık Truss — web sitesi yenileme

## Bağlantılar

- **Canlı site:** https://kiraliktruss.onrender.com
- **GitHub:** https://github.com/isvolkan/kiraliktruss
- **Öğrenci:** İsmail Serkan Volkan (`25BILP0071`)
- **Ders:** Web Programlama II (`BİLP2135`) — bireysel dönem projesi

Müşteri: **Kiralık Truss** (Hakan Bey, Beylikdüzü / İstanbul). Eski site: kiraliktruss.com (2013 tarzı jQuery, ana sayfa kaydırıcısı boş).

Brief: 14 Kasım 2026'da Hakan Bey'le telefonda görüşüldü; eski sitenin iskeleti korunarak modernleştirilmesi ve mevcut sitedeki bilgi ve fotoğraflarla ilerlenmesi istendi; 16 Kasım'da WhatsApp'tan onaylandı. Brief notu ve kanıtı ZIP'te `belgeler/brief/` altındadır (kişisel veri olduğu için repoda yok).

## Ne yapıldı

| Eski site | Yeni site |
|---|---|
| 4 statik sayfa, çalışmayan kaydırıcı | Node.js + Express dinamik site, PostgreSQL veritabanı |
| 96 proje 8 sayfaya dağılmış, arama yok | Yıl / şehir / tür süzgeci, arama, ızgara ve liste görünümü |
| Teklif için yalnız e-posta adresi | Doğrulamalı teklif formu, talepler veritabanında, yönetim panelinde takip, yeni tekliflerde e-posta bildirimi |
| İçeriği güncellemek için geliştirici gerekir | Yönetim paneli: proje ekle / düzenle / sil (fotoğraflı), teklif takibi, şifre değiştirme |
| Mobilde bozuk | Telefon, tablet ve masaüstü uyumlu; açık / koyu tema |
| Fotoğraflar ham, ağır | Yüklenen fotoğraf tam (≤1600 px) ve küçük (≤600 px) WebP'ye çevrilir; listelerde küçük boy + srcset; proje başı 60 fotoğrafa kadar çoklu galeri ve ışık kutusu |
| — | Toplu içe aktarma (`/yonetim/iceaktar`): CSV + fotoğraflarla önizleme → doğrulama → tek işlemde toplu proje ekleme |
| KVKK metni yok | KVKK aydınlatma metni (`/kvkk`), teklif formunda onay kutusu |
| Arama motoru ayarı yok | canonical, Open Graph, JSON-LD (yerel işletme), `robots.txt`, `sitemap.xml` |
| — | Metretül hesaplayıcı: eski sürümün yerini **3D Truss Planlayıcı** (`/planla`) aldı; kullanılmayan eski hesaplayıcı kodu kaldırıldı (git geçmişinde duruyor) |

## Teslim içeriği

- **Kaynak kod:** `app.js`, `server.js`, `config/`, `db/`, `lib/`, `routes/`, `validators/`, `views/`, `public/`, `scripts/`, `test/`, `dev/`
- **Veritabanı şeması:** `db/schema.sql` + göçler `db/goc/`
- **Örnek veri:** `db/seed.js` + `veri/`
- **Yapılandırma ve bağımlılıklar:** `package.json`, `package-lock.json`, `.env.example`, `render.yaml`
- **Kurulum ve çalıştırma:** bu dosya ("Yerelde çalıştırma")
- **GitHub ve canlı site bağlantıları:** yukarıda "Bağlantılar"
- **Müşteri brief'i ve kanıtı:** ZIP'te `belgeler/brief/`
- **ZIP'e alınmayanlar:** `node_modules/`, `.env`, `.git/`, `.pgdata/`, araç klasörleri (`.claude/`, `.project-map/`), `docs/` ve `arsiv/`

## Yönergedeki şartlar nerede

- **Müşteri brief'i ve kanıtı:** teslim ZIP'inde `belgeler/brief/` (`brief.md` ve WhatsApp ekran görüntüsü); kişisel veri içerdiği için herkese açık repoda yoktur.
- **Yapay zekâ kullanımı:** `belgeler/yapay-zeka-kullanimi.md`
- **Dinamik backend:** Express 5 (`app.js`, `routes/`)
- **Veritabanı:** PostgreSQL (`db/schema.sql` + göçler `db/goc/`), yerelde ayrı küme, canlıda Neon
- **CRUD 1 — Projeler:** `routes/yonetim.js` → `/yonetim/projeler` (ekle, listele, güncelle, sil; fotoğraf yükleme ve işleme `lib/gorsel.js`)
- **CRUD 2 — Teklifler:** ziyaretçi `/teklif` ile ekler; yönetici `/yonetim/teklifler`'de listeler, ayrıntısını açar (okundu işareti), durum ve not günceller, CSV indirir, siler
- **Form + doğrulama:** `validators/index.js` (express-validator, sunucu tarafında); hata mesajları alanın altında
- **Responsive:** `public/css/site.css` ve `public/css/sayfa.css` (mobil öncelikli); yönetim için `public/css/yonetim.css`
- **Ek değer:** oturum açma (bcrypt + oturum veritabanında), yönetim panosu, CSRF koruması (`lib/csrf.js`), arama / süzgeç, harita, istek sınırı, bal küpü (spam koruması), güvenlik başlıkları (helmet), e-posta bildirimi, SEO dosyaları

## Yönetim paneli (`/yonetim`)

- **Pano:** özet sayılar, yan menüde okunmamış teklif rozeti
- **Projeler:** ekle / düzenle / sil, kapak fotoğrafı + çoklu galeri yükleme (proje başı en fazla 60 fotoğraf, istek başı en fazla 20 dosya; JPEG, PNG, WebP içerik kontrolü; detay sayfasında ışık kutusu), sayfalama
- **Toplu içe aktarma (`/yonetim/iceaktar`):** CSV + fotoğraf dosyalarıyla toplu proje ekleme; önce doğrulamalı önizleme, hatasızsa tek veritabanı işleminde (transaction) onay; Excel uyumlu örnek CSV indirme
- **Teklifler:** liste (okunmamış önce), ayrıntı, durum (yeni / arandı / teklif verildi / kapandı), yönetici notu, "okunmadı" işareti, silme, **CSV dışa aktarma**
- **İşlem günlüğü:** panoda sağda "Son işlemler" akışı, `/yonetim/islemler`'de tür süzgeçli tam liste, teklif sayfasında o teklifin geçmişi (giriş, teklif durumu, proje ekleme / silme… `lib/kayit.js`; telefon, e-posta ve şifre kaydedilmez; teklif silinince ona ait kayıtlar da silinir)
- **Hesap:** şifre değiştirme. Panelden değiştirilen şifre yeniden başlatmada korunur; `ADMIN_PASSWORD` yalnız hesap yokken ilk kurulumda kullanılır.
- **CSRF:** her POST formunda gizli `_csrf` jetonu; eksik / yanlışsa 403
- Yönetim sayfaları önbelleğe yazılmaz ve arama motorlarına kapalıdır.

## E-posta bildirimi

Yeni teklif gelince `lib/bildirim.js` yöneticiye e-posta atar. `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `BILDIRIM_EPOSTA` ve `SITE_URL` altısı da doluysa gider
(`SITE_URL` e-postadaki panel bağlantısı için gerekir); biri boşsa yalnız konsola tek satır yazılır. Gönderim hatası ziyaretçiyi etkilemez.

**Not:** Render ücretsiz planda giden SMTP portları (25 / 465 / 587) kapalı olabilir; o durumda e-posta gitmez, yönetim panelindeki okunmamış teklif rozeti yine çalışır.

## Fotoğraf hattı

Fotoğraflar veritabanında tutulur (ücretsiz sunucunun diski kalıcı değil). Yüklemede `sharp` ile tam boy (≤1600 px) ve küçük boy (≤600 px) WebP üretilir.
`/gorsel/:id` tam boyu, `/gorsel/:id?boy=kucuk` küçük boyu verir; ETag ile 304 döner. Ziyaretçi sayfaları adrese `v=<güncelleme zamanı>` ekler:
sürümlü adres bir yıl önbellekte kalır, fotoğraf değişince adres de değişir. Sürümsüz adres her seferinde ETag ile sorulur (`no-cache`).
Eski kayıtların küçük boyu ilk istekte üretilip kaydedilir; toplu işlem için `npm run gorseller`.
Yanıtlar ayrıca sunucu belleğinde önbelleğe alınır (`lib/gorsel-onbellek.js`, LRU, varsayılan 64 MB, `GORSEL_ONBELLEK_MB`); sürüm değişince ya da panelde fotoğraf güncellenip silinince kayıt geçersiz olur,
sürümsüz adreslerde en fazla 60 sn yaşlı olabilir. Galeri fotoğrafları (`/gorsel/foto/:id`, `?boy=kucuk`) da aynı LRU önbelleğinden sunulur ve önbellek ıskalarında dakikalık hız sınırına tabidir (`GALERI_ISKA_SINIRI`). Veritabanı havuzu 10 bağlantıdır (`DB_HAVUZ_MAX`).

## Hız

Sunucu açılınca (dinlemeye başladıktan sonra, arka planda) görsel bellek önbelleği doldurulur: önce küçük boylar, sonra tam boylar, 10'arlı gruplarla; sınır aşılmaz, küçük boyu DB'de olmayan kayıtlar atlanır (rota ilk istekte üretir). Bitince tek satır log yazılır (`Görsel ısıtma: N görsel, X MB, Y ms`); `ISIT_GORSEL=false` kapatır, `NODE_ENV=test`'te çalışmaz. Isıtmadan sonra küçük boyu DB'de eksik kayıtlar arka planda tek tek (aralarda 50 ms nefesle) üretilip DB'ye ve önbelleğe yazılır, böylece hiçbir ziyaretçi anında üretimi beklemez.
Render ücretsiz servis 15 dk trafik yoksa uyur (uyanış ~50 sn). `.github/workflows/uyandir.yml` her 10 dakikada `/saglik` (DB'ye dokunmaz, `ok` döner) adresini çağırır; site adresi repo değişkeni `SITE_URL`, yoksa `https://kiraliktruss.onrender.com`. GitHub cron gecikebilir; daha güvenilir olsun istenirse cron-job.org ya da UptimeRobot ile `/saglik`'e 10 dk'da bir istek atılır.
Not: sürekli açık tutmak ücretsiz planın aylık 750 saatini tüketir (tek servis için ayı karşılar; ikinci bir servis açılırsa yetmez).

## KVKK, SEO

- `/kvkk` aydınlatma metni; teklif formu onay kutusu olmadan gönderilmez (`kvkk_onay` sütunu).
- **Saklama süresi (`lib/temizlik.js`):** sunucu açılışında ve günde bir, gönderim tarihi **2 yılı** geçen teklifler (bağlı planları ve ad soyad taşıyan işlem günlüğü satırlarıyla) **kalıcı olarak silinir**; günlüğe yalnız adet yazılır. Süre KVKK metniyle aynıdır, biri değişirse öbürü de değişmeli. Saklanması gereken kayıt varsa süre dolmadan CSV olarak indirin. Aynı koşu, teklife bağlanmamış planları (2 gün) ve süresi dolan ziyaretçi olaylarını da siler.
- Her sayfada canonical ve Open Graph; çalışma detayında paylaşım görseli proje fotoğrafı; JSON-LD `LocalBusiness`.
- `/robots.txt` ve `/sitemap.xml` dinamik üretilir (sitemap tüm çalışma detaylarını içerir). Hata sayfaları (404 / 500) `noindex`'tir.
- `SITE_DEMO=true` iken (önizleme) tüm site arama motorlarına kapalıdır; gerçek yayında `SITE_DEMO` kaldırılır ya da `false` yapılır.

## Klasörler

```
app.js              Express uygulaması (ara katmanlar, oturum, rotalar)
server.js           Sunucuyu başlatır (önce göçler, sonra dinleme)
config/firma.js     Firma bilgileri (tek yerde)
db/                 Bağlantı havuzu, şema (schema.sql), göç çalıştırıcı (goc.js) ve göçler (goc/*.sql), seed betiği, eski başlık ayrıştırıcı
lib/                bildirim.js (teklif e-postası), csrf.js (CSRF jetonu), gorsel.js (fotoğraf doğrulama ve WebP üretimi)
routes/site.js      Ziyaretçi sayfaları, teklif formu, görsel, robots / sitemap, eski adres yönlendirmeleri, 404 / hata
routes/yonetim.js   Yönetim paneli (giriş, pano, projeler, teklifler, hesap)
validators/         Form doğrulama kuralları
views/              EJS şablonları; views/parca: ortak parçalar (baş, son, kart, ok, planlayıcı özeti…), views/yonetim: panel
public/             CSS, JavaScript (kütüphanesiz), logo ve simgeler
scripts/            test.js (npm test), test-db.js (yerel test veritabanı), gorselleri-isle.js (toplu fotoğraf işleme)
test/               node:test + supertest: site, site-backend, akislar, onyuz, yonetim, seed (eski şemalı veritabanı denemesi dahil)
dev/                Yalnız geliştirme yardımcıları (canlı yenileme, emülatör betikleri); canlıda kullanılmaz
veri/               Eski siteden alınan proje listesi ve fotoğraflar, düzeltme notları
belgeler/           Yapay zekâ kullanım kaydı (ZIP'te ayrıca brief/)
```

## Tasarım sürümleri

Tasarım altı turda geliştirildi. İlk tasarım kökte, sonrakiler `/v2` … `/v6` altında aynı veritabanıyla yan yana
yayınlandı ve karşılaştırıldı. Seçilen **v6 ("yön tabelası")** artık sitenin tek sürümüdür ve kökte (`/`) çalışır.
Eski sürümlerin kodu teslim ZIP'inde yoktur (GitHub reposunda durur). Eski adresler kalıcı (301) yönlenir: `/v2` … `/v6` altındaki her adres
öneksiz karşılığına (`/v6/teklif?x=1` → `/teklif?x=1`), eski sitenin `/ornek-calismalar` sayfası `/calismalar`'a.

## Veritabanı şeması ve örnek veri

- **Şema ve göçler:** temel tablolar `db/schema.sql` içindedir; sonraki şema değişiklikleri `db/goc/*.sql` (`001`–`008` ve `010`–`013`; `009` numaralı göç yok) dosyalarında tutulur. Göçler sunucu her açılışında (`server.js` → `db/goc.js`) ve `npm run seed` sırasında ad sırasıyla otomatik olarak uygulanır (dosyalar tekrar çalıştırılabilir yazılır).
- **Örnek veri:** eski siteden derlenen 96 proje ve fotoğraf `veri/` klasöründedir. `npm run seed` (`db/seed.js`) tabloları ve göçleri uyguladıktan sonra yönetici hesabını (yalnız yoksa) açar ve `projeler` tablosu boşsa örnek veriyi yükler; tekrar çalıştırmak güvenlidir.

## Yerelde çalıştırma

Önkoşullar: **Node.js 22.x** (`package.json` → `engines`) ve **PostgreSQL** (yerel geliştirme PostgreSQL 18 ile yapıldı).

1. Bağımlılıkları kurun: `npm ci`
2. `.env.example` dosyasını `.env` olarak kopyalayıp doldurun (`DATABASE_URL`, `SESSION_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`; yerelde `DATABASE_SSL=false`). `ADMIN_PASSWORD` **en az 10 karakter**, en fazla 72 bayt olmalı; değilse `npm run seed` hata yazar ve yönetici hesabını açmaz (komut yine başarılı biter).
3. PostgreSQL'i çalıştırın ve `DATABASE_URL`'deki veritabanını oluşturun: `createdb -U postgres kiraliktruss` (ya da `psql` içinde `CREATE DATABASE kiraliktruss;`).
4. `npm run seed` (tabloları kurar, göçleri uygular, yönetici hesabını — yalnız yoksa — açar, proje tablosu boşsa 96 projeyi yükler; tekrar çalıştırmak güvenli)
5. `npm start` (geliştirmede `npm run dev`) → http://localhost:3000, yönetim: http://localhost:3000/yonetim
6. `npm test`

Yerelde `NODE_ENV=development` kullanın. `NODE_ENV=production` ile çalıştırılırsa `SESSION_SECRET` ve `SITE_URL` zorunludur; yoksa uygulama açılmaz.

Testleri geliştirme verilerinden ayırmak için `npm run test:db` yerelde `kiraliktruss_test` veritabanını kurar (şema, yönetici, örnek projeler); çıktıdaki yönergeyle `.env`'e `TEST_DATABASE_URL` ekleyin, `npm test` o zaman yalnız o veritabanında çalışır. Fotoğrafları küçültmek için önce `npm run gorseller -- --kuru` (yazmadan rapor), sonra `npm run gorseller`.

## Canlıya alma (Render + Neon, ikisi de ücretsiz)

1. **Neon** (neon.tech): GitHub ile giriş → yeni proje → bağlantı adresini (`postgresql://...`) kopyala.
2. **GitHub:** bu klasörü bir repoya gönder. `.env` repoya girmez.
3. **Render** (render.com): GitHub ile giriş → New → Blueprint → repoyu seç (`render.yaml` okunur).
   Panelde `DATABASE_URL` (Neon adresi), `ADMIN_EMAIL`, `ADMIN_PASSWORD` gir. `SESSION_SECRET` otomatik üretilir.
4. Her açılış `npm run seed && npm start` çalıştırır: tablolar / göçler uygulanır, yönetici hesabı yalnız yoksa açılır (panelden değiştirilen şifre ezilmez), projeler yalnız tablo boşken yüklenir. Eski şemalı bir veritabanında da çalışır.
5. Render'da ayarlanacak ortam değişkenleri (`render.yaml` anahtarları tanımlar, değerler panelden girilir):
   - `DATABASE_URL` (Neon adresi), `ADMIN_EMAIL`, `ADMIN_PASSWORD` (yalnız ilk kurulumda kullanılır)
   - `SESSION_SECRET` (otomatik üretilir; canlıda zorunlu)
   - `SITE_URL` (sitenin tam adresi: canonical, sitemap, e-posta bağlantısı)
   - `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `BILDIRIM_EPOSTA` (e-posta bildirimi; isteğe bağlı)
   - `SITE_DEMO` (`true` = önizleme, arama motorlarına kapalı; gerçek yayında `false`)
   - İsteğe bağlı: `DATABASE_SSL_GEVSEK=true` (yalnız `DATABASE_SSL=true` iken sertifika doğrulamasını kapatır; adresteki `sslmode` bu durumda yok sayılır)
   - **Şifre unutulursa:** Render Environment'a `ADMIN_SIFRE_SIFIRLA=true` ekleyin, `ADMIN_PASSWORD`'ü **yeni** bir şifre (en az 10 karakter) yapın, kaydedin (servis yeniden başlar ve şifre sıfırlanır, o hesabın oturumları kapanır), yeni şifreyle girin; sonra `ADMIN_SIFRE_SIFIRLA`'yı silin.
     - Sıfırlama **her şifre için bir kez** uygulanır. Değişken açık unutulursa sonraki açılışlarda atlanır (şifre ve oturumlar korunur) ve günlüğe büyük bir uyarı yazılır. Yeniden sıfırlamak için `ADMIN_PASSWORD`'e daha önce sıfırlamada kullanılmamış bir şifre yazın.
     - Şifre zaten `ADMIN_PASSWORD` ile aynıysa oturumlar kapatılmaz. `ADMIN_EMAIL` hiçbir hesaba uymuyorsa (ve başka yönetici varsa) yeni hesap açılmaz, yalnız uyarı yazılır.
     - Uygulama işareti `sistem_isaretleri` tablosunda şifrenin bcrypt özeti olarak durur.
   - `CF_IP_GUVEN` (`render.yaml`'da `"true"`; tanımsızsa kapalı): yalnız tam `true` iken hız sınırı istemciyi `CF-Connecting-IP` başlığından tanır; kapalıyken `req.ip` kullanılır (`trust proxy` 1; `TRUST_PROXY` ile değiştirilir). Canlıda 2026-12-02'de `IP_TESHIS=true` ile ölçüldü: onrender.com önünde Cloudflare var ve istemcinin gönderdiği sahte başlık eziliyor. Cloudflare olmayan bir ortamda `false` bırakın; yoksa istemci başlığı kendisi yazıp sınırları aşabilir.
6. Ücretsiz Render 15 dk hareketsizlikte uyur; sunumdan önce siteyi bir kez açın.

## Güvenlik notları

- three.js dışarıdan yüklenmez: sabit sürüm (0.160.0) `public/vendor/three-0.160.0/` altındadır (MIT; kaynak ve özet dosya başlarında).
- Girişsiz plan kaydı: istemci başına 15 dakikada 10; görüntü sunucuda yeniden kodlanır (en çok 60 KB); teklife bağlanmamış planlar 2 gün tutulur, en çok 2000 satır / 20 MB görüntü (`lib/planlayici.js`).
- Ziyaretçi olayları kimliksiz ve **doğrulanmamıştır**: yalnız kendi sayfamızdan geldiğini söyleyen istek sayılır, istemci başına saatlik pay ve günlük genel tavan vardır (`routes/olay.js`, `lib/olay.js`).
- Parolalar bcrypt ile saklanır; oturum kimliği girişte yenilenir.
- Tüm SQL sorguları parametrelidir (`$1, $2…`), kullanıcı girdisi sorguya eklenmez.
- Gizli bilgiler `.env`'de; repoda yalnız `.env.example` var.
- Çerezler `httpOnly`, `sameSite=lax`; canlıda `secure` ve `__Host-` önekli (`__Host-sid`, `__Host-y_giris_csrf`).
- Güvenlik başlıkları `helmet` (CSP + `Permissions-Policy`) ile uygulanır.
- Yönetimdeki her POST formu XOR maskeli CSRF jetonu ister (`lib/csrf.js`, BREACH koruması); giriş formunda imzalı çift gönderim ve aynı kaynak kontrolü vardır.
- Hız sınırları: genel POST, giriş (IP, e-posta+IP, kademeli e-posta gecikmesi/genel tavan, eşzamanlı bcrypt kapısı), teklif (IP bloğu ve günlük/saatlik bildirim tavanları) ve plan kaydı uçları korunur.
- **Yayın öncesi güvenlik denetimi sonrası DoS korumaları** (Cloudflare `security-audit-skill` + bağımsız inceleme): `pg` havuzu bağlantı ve sorgu zaman aşımları (`DB_BAGLANTI_ZAMAN_ASIMI_MS`, `DB_SORGU_ZAMAN_ASIMI_MS`), galeri ve plan görsellerinde LRU önbellek + hız sınırları (`GALERI_ISKA_SINIRI`, `PLAN_GORSEL_SINIRI`), olay döngüsünü kilitlemeyen asenkron sıkıştırma (`lib/sikistir.js`), `TRUST_PROXY` doğrulaması (0–5 tam sayı).
