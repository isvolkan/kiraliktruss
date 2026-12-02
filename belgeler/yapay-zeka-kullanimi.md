# Yapay zekâ kullanım kaydı (sunum 06. bölüm için)

Araçlar: **Claude Code** (Anthropic) ve **Gemini** (Google). Tarih: 2026-11-14'ten itibaren.

| Ne için | Nasıl kullanıldı | Benim kararım / kontrolüm |
|---|---|---|
| Tasarım araştırması | Awwwards, Siteinspire ve Codrops'tan ~2500 site taranıp role göre (açılış, menü, galeri, form…) bir referans kütüphanesi çıkarıldı; 52 site tek tek açılıp incelendi | Referanslardan Kiralık Truss'a uyanlar seçildi; sıcak/yemek sitesi öğeleri bu müşteri için elendi |
| Eski site verisi | Eski sitedeki 96 proje başlığı ve fotoğrafı toplandı, başlıklar alanlara ayrıldı | Şüpheli 8 satır `veri/duzeltmeler.md`'de listelendi; Hakan Bey'den teyit bekliyor |
| Kod iskeleti | Express rotaları, EJS şablonları, SQL şeması, doğrulama kuralları, testler üretildi | Teknoloji seçimi (Node + PostgreSQL + Render/Neon) benim; kodu bölüm bölüm okuyup açıklayabilecek düzeyde tuttuk (Türkçe yorumlar, kütüphanesiz JS) |
| İçerik | Metinler eski sitedeki bilgilerden yazıldı | Eski sitede olmayan iddialar (kurulum hizmeti, truss ölçüleri, dönüş süresi) bilerek yazılmadı. Brief alındı (16.11.2026); kurulum / söküm kapsamı, ölçüler ve dönüş süresi teyit bekliyor |
| Çoklu fotoğraf ve galeri | Proje başına çoklu fotoğraf yükleme, WebP dönüştürme, galeri önbelleği ve detay sayfasında ışık kutusu (lightbox) geliştirildi | Proje başı 60 / istek başı 20 sınırları belirlendi; kapak ve galeri görsellerinin önbellek geçersizleştirme ve dosya içeriği kontrolleri gözden geçirildi |
| CSV toplu içe aktarma | `/yonetim/iceaktar` rotası, CSV ayrıştırma, örnek CSV indirme ve önizleme → onay akışı yazıldı | Hatalı satır varken kaydı engelleme, onayda tek veritabanı işlemi (transaction) ve taslakların diske değil veritabanına yazılması kararı verildi |
| Güvenlik denetimi ve düzeltmeleri | Yayın öncesi Cloudflare `security-audit-skill` ile tarama ve bağımsız inceleme yapıldı; bulgular için düzeltme yamaları ve testler hazırlandı | Hangi bulguların bu projenin tehdit modeline uyduğu tek tek değerlendirildi; `pg` havuzu zaman aşımları, görsel LRU önbellek + hız sınırları, asenkron sıkıştırma, `TRUST_PROXY` doğrulaması, XOR maskeli CSRF ve `__Host-` çerezler incelemeden sonra onaylandı |
| Test | Otomatik testler (`node:test` + `supertest`) yazıldı ve her değişiklikten sonra çalıştırıldı | Testlerin canlı veritabanına dokunmaması (`TEST_DATABASE_URL` koruması) ve gerçek kullanıcı akışlarını kapsaması doğrulandı |

Sunumda açıklanacak örnek bölümler: `routes/site.js` içindeki parametreli süzgeç sorgusu, `routes/yonetim.js` içindeki giriş ve proje güncelleme (COALESCE ile fotoğrafı koruma), `validators/index.js`, `public/js/site.js` içindeki kafes çizimi.
