# Arşiv: eski tasarım sürümleri

Tasarım süreci altı turda ilerledi. Her tur aynı veritabanı ve aynı rotalarla, ayrı görünüm ve varlıklarla
yan yana yayınlandı (ilk sürüm kökte, sonrakiler `/v2` … `/v6` altında) ve karşılaştırıldı.
Seçilen sürüm (v6, "yön tabelası") 23 Kasım 2026'da sitenin tek sürümü olarak köke taşındı;
geri kalanlar sunumda süreci anlatabilmek için burada saklanıyor.

| Sürüm | Ana fikir | Görüntü | Kod |
|---|---|---|---|
| v1 | Koyu "gece sahnesi" zemini, tek vurgu logo mavisi | [v1](../docs/surumler/v1.jpg) | [views/kok/](views/kok/) |
| v2 | Açık ızgaralı "teknik çizim kâğıdı", tek turuncu vurgu | [v2](../docs/surumler/v2.jpg) | [views/v2/](views/v2/) |
| v3 | v2'nin çizim kimliği + v1'in büyük gerçek fotoğrafı | [v3](../docs/surumler/v3.jpg) | [views/v3/](views/v3/) |
| v4 | Site bir proje paftası gibi okunur (teknik çizim kâğıdı) | [v4](../docs/surumler/v4.jpg) | [views/v4/](views/v4/) |
| v5 | "Yön tabelası": düz renk levhalar, dar iri harfler, oklar | [v5](../docs/surumler/v5.jpg) | [views/v5/](views/v5/) |
| v6 | v5'in devamı, firmanın gerçek logosuyla (**seçilen**) | [v6](../docs/surumler/v6.jpg) | [../views/](../views/), [../public/](../public/) |

**v1'in dosyaları:** görünümler `views/kok/`, stil `public/css/yonetim-eski.css`, betikler `public/js/yonetim-eski.js` ve
`public/js/yonetim-tema.js`. Adlarında "yönetim" geçer, çünkü son olarak eski yönetim paneli kullanıyordu.

**`routes/v6.js` neden arşivde:** v6 köke taşınınca sayfaları `routes/site.js` sunmaya başladı; `/v6` için yazılmış ek rota dosyası kullanımdan kalktı.

## Klasör haritası

| Klasör | İçerik |
|---|---|
| `views/kok/` | İlk tasarımın görünümleri (eski kök site) |
| `views/partials/`, `views/yonetim/` | İlk tasarımın üst/alt parçaları ve eski yönetim paneli görünümleri (panel 23 Kasım 2026'da v6 diliyle yenilendi) |
| `public/css/yonetim-eski.css`, `public/js/yonetim-eski.js`, `public/js/yonetim-tema.js` | İlk tasarımın CSS / JS dosyaları (son olarak eski yönetim paneli kullanıyordu) |
| `views/v2` … `views/v5` | 2.–5. tur görünümleri |
| `public/v2` … `public/v5` | 2.–5. tur CSS / JS / görselleri |
| `routes/site-eski.js` | Köke taşınmadan önceki ortak ziyaretçi rotaları (tüm sürümler bunu kullanıyordu) |
| `routes/v3.js` … `routes/v6.js` | Sürümlere özel ek rotalar (`res.render`'ı sürüm klasörüne yönlendiren yama ile); v2'nin yaması `app.js` içindeydi |
| `test/` | Eski sürümlerin testleri ve eski kök görünüme göre yazılmış `akislar` testinin önceki hâli |

Notlar:
- Bu klasör **çalışmaz ve servis edilmez**: `express.static` yalnız `public/`'i sunar, `app.js` buradan hiçbir şey yüklemez,
  `npm test` yalnız `test/*.test.js`'i çalıştırır. Dosyalardaki yollar (`../db/pool`, `v2/...`) eski yerlerine göredir.
- Eski adresler kalıcı olarak yönlendirilir (`routes/site.js`): `/v2` … `/v6` altındaki her adres öneksiz karşılığına.
