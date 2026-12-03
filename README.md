# Kiralık Truss web sitesi yenileme

Web Programlama II (`BİLP2135`) bireysel dönem projesi. İsmail Serkan Volkan (`25BILP0071`).
Müşterim Kiralık Truss (Hakan Bey, Beylikdüzü / İstanbul). Eski siteleri kiraliktruss.com, ana sayfa kaydırıcısı boş duruyor. Bu projede o siteyi yeniledim ve arkasına bir yönetim paneli yazdım.

## Bağlantılar

- GitHub: https://github.com/isvolkan/kiraliktruss
- Canlı site: https://kiraliktruss.onrender.com (ücretsiz sunucu uyuyabildiği için ilk açılış yaklaşık 1 dakika sürebilir)
- Müşteri brief'i ve kanıtı: teslim ZIP'inde `brief` klasöründe. İçinde kişisel veri olduğu için repoya koymadım.

Brief: 14 Kasım 2026'da Hakan Bey'le telefonda görüştüm. Eski sitenin iskeleti kalsın, site yenilensin, mevcut bilgi ve fotoğraflarla ilerleyelim istedi. 16 Kasım'da da WhatsApp'tan onayladı.

## Ne yaptım

Eski sitede gördüğüm eksikler ve yeni sitede karşılarına koyduklarım:

| Eski site | Yeni site |
|---|---|
| 4 statik sayfa, çalışmayan kaydırıcı | Node.js + Express dinamik site, PostgreSQL veritabanı |
| 96 proje 8 sayfaya dağılmış, arama yok | Yıl / şehir / tür süzgeci, arama, ızgara ve liste görünümü |
| Teklif için yalnız e-posta adresi | Doğrulamalı teklif formu, gelen talepler veritabanında ve panelde |
| İçeriği güncellemek için geliştirici gerekir | Yönetim panelinden proje ekleme, düzenleme, silme |
| Mobil uyumu zayıf | Telefon, tablet ve masaüstüne uyuyor, açık / koyu tema var |
| KVKK metni yok | KVKK aydınlatma metni (`/kvkk`) ve formda onay kutusu |
| Arama motoru ayarı yok | canonical, Open Graph, JSON-LD, `robots.txt`, `sitemap.xml` |
| Yok | 3D Truss Planlayıcı (`/planla`): ölçüden metretül hesaplıyor, plan teklife ekleniyor |

Tasarımın v1'den v6'ya nasıl geldiği, müşteri brief'i ve yapay zekâ kullanımım teslim ZIP'inde ayrı klasörlerde duruyor.

## Yönerge şartları ve teslim içeriği

Yönergedeki şartların projede nerede karşılandığını buraya yazdım.

- Dinamik backend: Express 5 (`app.js`, `routes/`)
- Veritabanı: PostgreSQL. Şema `db/schema.sql`, göçler `db/goc/` içinde, canlıda Neon kullanıyorum
- CRUD 1, projeler: `/yonetim/projeler` (`routes/yonetim-calisma.js`). Ekleme, listeleme, güncelleme, silme ve fotoğraf yükleme
- CRUD 2, teklifler: ziyaretçi `/teklif` sayfasından ekliyor (`routes/site.js`), yönetici `/yonetim/teklifler`'de listeleyip güncelliyor ve siliyor (`routes/yonetim-teklif.js`)
- Form + doğrulama: `validators/index.js` (express-validator, sunucu tarafında). Hatayı ilgili alanın altında gösteriyorum
- Responsive: `public/css/site.css`, `public/css/sayfa.css`, `public/css/yonetim.css`
- Ek değer: oturum açma, CSRF koruması, istek sınırı, bal küpü, güvenlik başlıkları, e-posta bildirimi, SEO
- Örnek veri: `db/seed.js` ve `veri/` (eski siteden derlediğim 96 proje ve fotoğraf)
- Bağımlılık ve yapılandırma: `package.json`, `package-lock.json`, `.env.example`, `render.yaml`
- ZIP'te: `web-proje` klasöründe bu repo (kaynak kod, şema ve göçler, örnek veri, yapılandırma), yanında ayrı klasörlerde brief, belgeler ve tasarım arşivi
- ZIP'te olmayanlar: `node_modules/`, `.env`, `.git/`

## Yönetim paneli ve diğer özellikler

Eski sitede bir şeyi güncellemek için geliştirici gerekiyordu, bu yüzden `/yonetim` adresine bir panel yaptım. Projeler buradan ekleniyor, düzenleniyor ve siliniyor. Her projeye 60 fotoğrafa kadar galeri konabiliyor. Yüklenen fotoğrafı küçültüp WebP'ye çeviriyorum.

Çok sayıda proje tek tek girilmesin diye `/yonetim/iceaktar` sayfasında CSV ve fotoğraflarla toplu içe aktarma var. Önce doğrulamalı bir önizleme çıkıyor, onaydan sonra hepsi tek seferde kaydediliyor.

Teklif tarafında okunmamış rozeti, durum ve yönetici notu, silme ve CSV indirme var. Ana sayfa vitrini, proje türleri ve planlayıcı ayarları da panelden değişiyor. Son işlemler `/yonetim/islemler` sayfasında görünüyor, bir de ziyaretçi günlüğü tutuyorum.

Güvenlik ve KVKK için parolaları bcrypt ile sakladım, formlara CSRF jetonu koydum, SQL sorgularını parametreli yazdım ve hız sınırları ekledim. 2 yılı geçen teklifler siliniyor.

## Klasör yapısı

```
app.js, server.js   Express uygulaması ve sunucu başlatma
config/             Firma bilgileri ve ayarlar
db/                 Bağlantı, şema (schema.sql), göçler (goc/), örnek veri (seed.js)
lib/                Yardımcı modüller (CSRF, görsel işleme, e-posta, planlayıcı…)
routes/             Ziyaretçi ve yönetim paneli rotaları
validators/         Form doğrulama kuralları
views/              EJS şablonları
public/             CSS, JavaScript, yazı tipleri, görseller
scripts/, test/     Yardımcı betikler ve testler (node:test + supertest)
dev/                Geliştirme yardımcısı (otomatik yenileme)
veri/               Eski siteden alınan proje listesi ve fotoğraflar (örnek veri)
```

## Kurulum ve çalıştırma

Önkoşullar: Node.js 22.x ve PostgreSQL. Node için 22.x önerim, daha yeni sürümde `npm ci` `EBADENGINE` uyarısı verir ama çalışır. Ben yerelde PostgreSQL 18 ile geliştirdim.

1. Bağımlılıkları kurun: `npm ci`
2. `.env.example` dosyasını `.env` olarak kopyalayıp doldurun: `DATABASE_URL`, `SESSION_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`. `NODE_ENV=development` kalsın.
   - `DATABASE_URL=postgres://postgres:SIFRENIZ@localhost:5432/kiraliktruss` (şifrede özel karakter varsa URL kodlayın: `@` → `%40`, `#` → `%23`, `:` → `%3A`, `/` → `%2F`)
   - **Yerelde `DATABASE_SSL=false` yapın.** Örnek dosyada `true` geliyor, değiştirilmezse `npm run seed` hata verir.
   `ADMIN_PASSWORD` en az 10 karakter, en fazla 72 bayt olmalı. Değilse yönetici hesabı açılmaz (komut yine başarılı biter).
3. Veritabanını oluşturun: `createdb -U postgres kiraliktruss` (ya da `psql` / pgAdmin sorgu penceresinde `CREATE DATABASE kiraliktruss;`).
   Windows'ta `createdb` tanınmazsa (PowerShell): `& "C:\Program Files\PostgreSQL\18\bin\createdb.exe" -U postgres kiraliktruss` (`18` yerine kurulu sürüm)
4. `npm run seed`: tabloları ve göçleri uygular, yönetici hesabını (yoksa) açar, proje tablosu boşsa 96 projeyi yükler
5. `npm start` (geliştirmede `npm run dev`) → http://localhost:3000, yönetim: http://localhost:3000/yonetim
6. `npm test` sunucuya ihtiyaç duymaz. `npm start` açıksa ikinci bir terminalde çalıştırın. `TEST_DATABASE_URL` boşsa testler ana veritabanında çalışır, kendi ekledikleri kayıtları siler, projeleriniz kalır. Ayrı tutmak isterseniz önce `npm run test:db`.

İsteğe bağlı: `npm run test:db` testler için ayrı bir veritabanı kurar (çıktıdaki yönergeyle `.env`'e `TEST_DATABASE_URL` ekleyin).
`npm run gorseller -- --kuru` fotoğraf küçültme raporu verir, `npm run gorseller` uygular. Diğer ayarları `.env.example` dosyasında açıkladım.

## Canlıya alma (Render + Neon, ücretsiz)

Siteyi ücretsiz planlarla şöyle yayınlıyorum:

1. Neon (neon.tech): yeni proje açın, bağlantı adresini (`postgresql://...`) kopyalayın.
2. GitHub: projeyi bir repoya gönderin (`.env` repoya girmez).
3. Render (render.com): New → Blueprint → repoyu seçin (`render.yaml` okunur). Her açılışta `npm run seed && npm start` çalışır.
4. Render panelinde zorunlu değişkenleri girin:
   - `DATABASE_URL`: Neon bağlantı adresi
   - `ADMIN_EMAIL`, `ADMIN_PASSWORD`: ilk yönetici hesabı
   - `SITE_URL`: sitenin tam adresi
   - `SESSION_SECRET` otomatik üretilir. `NODE_ENV`, `DATABASE_SSL`, `SITE_DEMO` `render.yaml`'dan gelir. Cloudflare arkasında çalışırken gereken ayarı `.env.example`'da anlattım.

`SITE_DEMO=true` iken site arama motorlarına kapalıdır, gerçek yayında `false` yapılır. E-posta bildirimi isteğe bağlı (`SMTP_*` ve `BILDIRIM_EPOSTA`). Ücretsiz planda SMTP portları kapalı olabilir.
