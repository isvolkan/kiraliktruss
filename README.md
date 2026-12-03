# Kiralık Truss — web sitesi yenileme

Web Programlama II (`BİLP2135`) bireysel dönem projesi. İsmail Serkan Volkan (`25BILP0071`).
Müşteri: **Kiralık Truss** (Hakan Bey, Beylikdüzü / İstanbul). Eski site: kiraliktruss.com (ana sayfa kaydırıcısı boş).

## Bağlantılar

- **GitHub:** https://github.com/isvolkan/kiraliktruss
- **Canlı site:** https://kiraliktruss.onrender.com (ücretsiz sunucu uyuyabilir; ilk açılış yaklaşık 1 dakika sürebilir)
- **Müşteri brief'i ve kanıtı:** teslim ZIP'inde `brief` klasöründe (kişisel veri içerdiği için repoda yoktur)

Brief: 14 Kasım 2026'da Hakan Bey'le telefonda görüşüldü. Eski sitenin iskeleti korunarak modernleştirilmesi ve mevcut bilgi ve fotoğraflarla ilerlenmesi istendi. 16 Kasım'da WhatsApp'tan onaylandı.

## Ne yapıldı

| Eski site | Yeni site |
|---|---|
| 4 statik sayfa, çalışmayan kaydırıcı | Node.js + Express dinamik site, PostgreSQL veritabanı |
| 96 proje 8 sayfaya dağılmış, arama yok | Yıl / şehir / tür süzgeci, arama, ızgara ve liste görünümü |
| Teklif için yalnız e-posta adresi | Doğrulamalı teklif formu; talepler veritabanında ve panelde |
| İçeriği güncellemek için geliştirici gerekir | Yönetim panelinden proje ekleme, düzenleme, silme |
| Mobil uyumu zayıf | Telefon, tablet ve masaüstü uyumlu; açık / koyu tema |
| KVKK metni yok | KVKK aydınlatma metni (`/kvkk`) ve formda onay kutusu |
| Arama motoru ayarı yok | canonical, Open Graph, JSON-LD, `robots.txt`, `sitemap.xml` |
| — | 3D Truss Planlayıcı (`/planla`): ölçüden metretül hesabı, plan teklife eklenir |

Tasarım süreci (v1→v6), yapay zekâ kullanımı ve müşteri brief'i teslim ZIP'inde ayrı klasörlerdedir.

## Yönerge şartları ve teslim içeriği

- **Dinamik backend:** Express 5 (`app.js`, `routes/`)
- **Veritabanı:** PostgreSQL; şema `db/schema.sql`, göçler `db/goc/`; canlıda Neon
- **CRUD 1, projeler:** `/yonetim/projeler` (`routes/yonetim-calisma.js`): ekle, listele, güncelle, sil, fotoğraf yükle
- **CRUD 2, teklifler:** ziyaretçi `/teklif` ile ekler (`routes/site.js`); yönetici `/yonetim/teklifler`'de listeler, günceller, siler (`routes/yonetim-teklif.js`)
- **Form + doğrulama:** `validators/index.js` (express-validator, sunucu tarafında); hata alanın altında
- **Responsive:** `public/css/site.css`, `public/css/sayfa.css`, `public/css/yonetim.css`
- **Ek değer:** oturum açma, CSRF koruması, istek sınırı, bal küpü, güvenlik başlıkları, e-posta bildirimi, SEO
- **Örnek veri:** `db/seed.js` ve `veri/` (eski siteden derlenen 96 proje ve fotoğraf)
- **Bağımlılık ve yapılandırma:** `package.json`, `package-lock.json`, `.env.example`, `render.yaml`
- **ZIP'te:** `web-proje` klasöründe bu repo (kaynak kod, şema ve göçler, örnek veri, yapılandırma); yanında ayrı klasörlerde brief, belgeler ve tasarım arşivi
- **ZIP'te olmayanlar:** `node_modules/`, `.env`, `.git/`

## Yönetim paneli ve öne çıkan özellikler

- **Projeler** (panel adresi `/yonetim`): ekle, düzenle, sil; proje başına 60 fotoğrafa kadar galeri; yüklenen fotoğraf küçültülüp WebP yapılır
- **Toplu içe aktarma** (`/yonetim/iceaktar`): CSV ve fotoğraflar; önce doğrulamalı önizleme, sonra tek seferde kayıt
- **Teklifler:** okunmamış rozeti, durum ve yönetici notu, silme, CSV indirme
- **Site içeriği:** ana sayfa vitrini, proje türleri ve planlayıcı ayarları panelden değişir
- **Günlükler:** son işlemler (`/yonetim/islemler`) ve ziyaretçi günlüğü
- **Güvenlik ve KVKK:** bcrypt parola, CSRF jetonu, parametreli SQL, hız sınırları; 2 yılı geçen teklifler silinir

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

Önkoşullar: **Node.js 22.x** (önerilen; daha yeni sürümde `npm ci` `EBADENGINE` uyarısı verir ama çalışır) ve **PostgreSQL** (yerelde PostgreSQL 18 ile geliştirildi).

1. Bağımlılıkları kurun: `npm ci`
2. `.env.example` dosyasını `.env` olarak kopyalayıp doldurun: `DATABASE_URL`, `SESSION_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`. `NODE_ENV=development` kalsın.
   - `DATABASE_URL=postgres://postgres:SIFRENIZ@localhost:5432/kiraliktruss` (şifrede özel karakter varsa URL kodlayın: `@` → `%40`, `#` → `%23`, `:` → `%3A`, `/` → `%2F`)
   - **Yerelde `DATABASE_SSL=false` yapın** (örnek dosyada `true` gelir; değiştirilmezse `npm run seed` hata verir)
   `ADMIN_PASSWORD` en az 10 karakter, en fazla 72 bayt olmalı; değilse yönetici hesabı açılmaz (komut yine başarılı biter).
3. Veritabanını oluşturun: `createdb -U postgres kiraliktruss` (ya da `psql` / pgAdmin sorgu penceresinde `CREATE DATABASE kiraliktruss;`).
   Windows'ta `createdb` tanınmazsa (PowerShell): `& "C:\Program Files\PostgreSQL\18\bin\createdb.exe" -U postgres kiraliktruss` (`18` yerine kurulu sürüm)
4. `npm run seed`: tabloları ve göçleri uygular, yönetici hesabını (yoksa) açar, proje tablosu boşsa 96 projeyi yükler
5. `npm start` (geliştirmede `npm run dev`) → http://localhost:3000, yönetim: http://localhost:3000/yonetim
6. `npm test` sunucuya ihtiyaç duymaz; `npm start` açıksa **ikinci bir terminalde** çalıştırın. `TEST_DATABASE_URL` boşsa testler ana veritabanında çalışır; kendi ekledikleri kayıtları siler, projeleriniz kalır. Ayrı tutmak için önce `npm run test:db`.

İsteğe bağlı: `npm run test:db` testler için ayrı veritabanı kurar (çıktıdaki yönergeyle `.env`'e `TEST_DATABASE_URL` ekleyin).
`npm run gorseller -- --kuru` fotoğraf küçültme raporu verir, `npm run gorseller` uygular. Diğer ayarların açıklamaları `.env.example` dosyasındadır.

## Canlıya alma (Render + Neon, ücretsiz)

1. **Neon** (neon.tech): yeni proje açın, bağlantı adresini (`postgresql://...`) kopyalayın.
2. **GitHub:** projeyi bir repoya gönderin (`.env` repoya girmez).
3. **Render** (render.com): New → Blueprint → repoyu seçin (`render.yaml` okunur). Her açılışta `npm run seed && npm start` çalışır.
4. Render panelinde zorunlu değişkenleri girin:
   - `DATABASE_URL`: Neon bağlantı adresi
   - `ADMIN_EMAIL`, `ADMIN_PASSWORD`: ilk yönetici hesabı
   - `SITE_URL`: sitenin tam adresi
   - `SESSION_SECRET` otomatik üretilir; `NODE_ENV`, `DATABASE_SSL`, `SITE_DEMO` `render.yaml`'dan gelir; Cloudflare arkasında çalışırken gereken ayar `.env.example`'da açıklanır

`SITE_DEMO=true` iken site arama motorlarına kapalıdır; gerçek yayında `false` yapılır. E-posta bildirimi isteğe bağlıdır (`SMTP_*` ve `BILDIRIM_EPOSTA`); ücretsiz planda SMTP portları kapalı olabilir.
