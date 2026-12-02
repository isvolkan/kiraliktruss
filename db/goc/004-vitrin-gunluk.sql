-- Vitrin yönetimi + olay günlüğü (İşçi Y, taslak 2). Tekrar çalıştırmak güvenli (IF NOT EXISTS).

-- Vitrin listeleri: sitede hangi çalışmaların hangi sırayla görüneceği. Dört liste: hakkimizda, musteriler, hero, serit.
--   mod:    yeni (en yeniden eskiye) | eski (en eskiden yeniye) | elle (secili sırasıyla) | rastgele
--   sinir:  en çok kaç çalışma gösterilir
--   secili: "elle" modunda gösterilecek proje numaraları (sıra korunur); silinen proje listede sessizce düşer
--   sabit:  otomatik modlarda her zaman dahil edilecek proje numaraları
--   tekil:  otomatik modlarda aynı müşteriden yalnız tek çalışma
-- Varsayılan satırlar uygulama açılışında lib/vitrin.js ile eklenir (mevcut site görünümünü birebir korur).
CREATE TABLE IF NOT EXISTS vitrin_listeleri (
  ad          TEXT PRIMARY KEY CHECK (ad IN ('hakkimizda', 'musteriler', 'hero', 'serit')),
  mod         TEXT NOT NULL DEFAULT 'yeni' CHECK (mod IN ('yeni', 'eski', 'elle', 'rastgele')),
  sinir       INTEGER NOT NULL DEFAULT 12 CHECK (sinir BETWEEN 1 AND 60),
  secili      INTEGER[] NOT NULL DEFAULT '{}',
  sabit       INTEGER[] NOT NULL DEFAULT '{}',
  tekil       BOOLEAN NOT NULL DEFAULT true,
  guncelleme  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Olay günlüğü: ziyaretçi eylemleri (arama, WhatsApp, e-posta, harita, planlayıcıdan teklife geçiş, teklif gönderimi).
-- Kişisel veri YOK: IP, çerez, kimlik saklanmaz; yalnız olay türü, sayfa yolu, cihaz türü ve zaman.
CREATE TABLE IF NOT EXISTS olay_kayitlari (
  id           SERIAL PRIMARY KEY,
  tur          TEXT NOT NULL,                       -- arama, whatsapp, eposta, harita, plan_teklif, teklif_geldi
  yol          TEXT NOT NULL DEFAULT '/',           -- olayın olduğu sayfa (sorgu dizesiz)
  cihaz        TEXT NOT NULL DEFAULT 'masaustu',    -- mobil | masaustu
  teklif_id    INTEGER REFERENCES teklifler (id) ON DELETE SET NULL,
  olusturuldu  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS olay_kayitlari_zaman_idx ON olay_kayitlari (olusturuldu DESC);
CREATE INDEX IF NOT EXISTS olay_kayitlari_tur_idx ON olay_kayitlari (tur, olusturuldu DESC);
CREATE INDEX IF NOT EXISTS olay_kayitlari_teklif_idx ON olay_kayitlari (teklif_id) WHERE teklif_id IS NOT NULL;

-- Sayfa ziyareti: tek tek kayıt değil, günlük toplam sayaç (sayfa yolu başına)
CREATE TABLE IF NOT EXISTS gunluk_sayac (
  gun   DATE NOT NULL,
  yol   TEXT NOT NULL,
  sayi  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (gun, yol)
);

-- Olay günlüğü ayarları (anahtar → değer). Şimdilik: saklama_gun (olay kayıtları kaç gün tutulur)
CREATE TABLE IF NOT EXISTS olay_ayarlari (
  anahtar  TEXT PRIMARY KEY,
  deger    TEXT NOT NULL
);
INSERT INTO olay_ayarlari (anahtar, deger) VALUES ('saklama_gun', '90') ON CONFLICT (anahtar) DO NOTHING;
