# Yapay zekâ kullanım kaydı

Araçlar: **Claude Code** (Anthropic) ve **Gemini** (Google). Tarih: 14 Kasım 2026'dan itibaren.

| Ne için | Nasıl kullanıldı | Benim kararım / kontrolüm |
|---|---|---|
| Tasarım araştırması | Awwwards, Siteinspire ve Codrops gibi kaynaklardan örnekler toplandı; açılış, menü, galeri, form gibi bölümlere göre bir referans arşivi çıkarıldı | Tasarım sürümlerini tarayıcıda karşılaştırdım; son sürüm olarak "yön tabelası" tasarımını seçtim |
| Eski site verisi | Eski sitedeki 96 proje başlığı ve fotoğrafı toplandı, başlıklar alanlara (müşteri, etkinlik, şehir, yıl, tür) ayrıldı | Şüpheli 8 satır `veri/duzeltmeler.md`'de listelendi; Hakan Bey'e soruldu, net cevap henüz gelmedi |
| Kod | Express rotaları, EJS şablonları, SQL şeması, doğrulama kuralları ve 3D planlayıcı yazıldı | Teknoloji seçimi (Node + PostgreSQL + Render/Neon) benim. Kodda Türkçe açıklama satırları var; ön yüzde çerçeve (framework) kullanılmadı, yalnız 3D için three.js var |
| İçerik | Metinler eski sitedeki bilgilerden yazıldı | Kurulum hizmeti ve teklife dönüş süresi gibi eski sitede olmayan vaatler yazılmadı. Planlayıcıdaki truss profilleri "örnek" diye belirtildi. Brief 16 Kasım 2026'da onaylandı; kurulum / söküm kapsamı, ölçüler ve dönüş süresi hâlâ teyit bekliyor |
| Çoklu fotoğraf ve galeri | Proje başına çoklu fotoğraf yükleme, WebP dönüştürme, galeri önbelleği ve fotoğrafı büyüten pencere (ışık kutusu) geliştirildi | Proje başı 60, yükleme başı 20 fotoğraf sınırı belirlendi; önbellek yenileme ve dosya içeriği kontrolleri gözden geçirildi |
| CSV toplu içe aktarma | `/yonetim/iceaktar` sayfası, CSV okuma, örnek CSV indirme ve önizleme → onay akışı yazıldı | Hatalı satır varken kayıt engellenir; onay tek veritabanı işlemidir (transaction: ya hepsi yazılır ya hiçbiri); taslaklar diske değil veritabanına yazılır |
| Güvenlik denetimi | Yayın öncesi Cloudflare `security-audit-skill` (güvenlik denetimi yönergesi) ile tarama ve Gemini ile bağımsız inceleme yapıldı; bulgular için düzeltme ve testler yazıldı | Bulguları bu projeye uygunluğuna göre değerlendirdim. Eklenenler: veritabanı zaman aşımları, görsel önbelleği ve istek sınırları, asenkron sıkıştırma, vekil sunucu ayarının doğrulanması |
| Test | Otomatik testler (`node:test` + `supertest`) yazıldı ve değişikliklerden sonra çalıştırıldı | Testlerin canlı veritabanına dokunmasını engelleyen koruma ve temel kullanıcı akışları kontrol edildi |
