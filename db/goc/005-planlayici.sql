-- 3D Truss Planlayıcı (/planla) tabloları. Tekrar çalıştırmak güvenli (IF NOT EXISTS / ON CONFLICT).

-- Ayarlar: tek satır (id = 1). Yönetim panelinden (/yonetim/planlayici) düzenlenir.
-- Varsayılanlar ÖRNEKTİR (varsayilan = true iken panelde ve sitede "örnek" diye işaretlenir); fiyatlar bilerek boş.
CREATE TABLE IF NOT EXISTS planlayici_ayarlar (
  id              INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  acik            BOOLEAN NOT NULL DEFAULT true,           -- kapalıysa /planla ve bütün bağlantıları gizlenir
  profiller       JSONB NOT NULL DEFAULT '[{"ad":"30×30 kare","kesit":30},{"ad":"40×40 kare","kesit":40}]',
  boylar          JSONB NOT NULL DEFAULT '[3,2.5,2,1.5,1,0.5]', -- parça boyları (metre)
  stok_metretul   NUMERIC(8,1),                           -- boşsa stok göstergesi gizli
  metretul_fiyat  NUMERIC(10,2),                          -- ₺ / metretül / gün; boşsa fiyat satırı gizli
  kurulum_ucreti  NUMERIC(10,2),                          -- ₺ / kurulum (isteğe bağlı)
  para_notu       TEXT NOT NULL DEFAULT '',               -- fiyatın altında küçük not
  varsayilan      BOOLEAN NOT NULL DEFAULT true,           -- hiç kaydedilmedi: değerler örnek
  guncelleme      TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Stok 1000 m: eski sitede yazan değer
INSERT INTO planlayici_ayarlar (id, stok_metretul) VALUES (1, 1000) ON CONFLICT (id) DO NOTHING;

-- Planlar: "Bu planla teklif iste" ile kaydedilen kısa ömürlü plan. Adres yalnız plan kimliğini taşır.
-- Teklife bağlanmayan planlar 7 gün sonra silinir (lib/planlayici.js); teklif silinince planı da silinir.
CREATE TABLE IF NOT EXISTS planlayici_planlar (
  id          TEXT PRIMARY KEY,                                   -- 10 karakter, tahmin edilemez
  kalip       TEXT NOT NULL,
  veri        JSONB NOT NULL,                                     -- ölçüler, profil, metretül, parça listesi (sunucuda hesaplanır)
  gorsel      BYTEA,                                              -- 3D görünüşün küçük PNG'si (isteğe bağlı)
  teklif_id   INTEGER REFERENCES teklifler (id) ON DELETE CASCADE,
  olusturma   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS planlayici_planlar_teklif_idx ON planlayici_planlar (teklif_id) WHERE teklif_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS planlayici_planlar_zaman_idx ON planlayici_planlar (olusturma) WHERE teklif_id IS NULL;
