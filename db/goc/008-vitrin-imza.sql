-- Vitrin site ayarları (anahtar → değer): liste olmayan, site geneli vitrin tercihleri. Tekrar çalıştırmak güvenli.
-- Şimdilik: imza_mod = footer'daki dev "kiralık truss" yazısının fotoğraf dolgusu (lib/vitrin-imza.js, yönetim: /yonetim/vitrin?liste=imza)
--   harf: her harfte ayrı fotoğraf (varsayılan; göç öncesi sitenin varsayılanı) | tek: bütün yazıda tek büyük fotoğraf
-- Eskiden bu seçimi ziyaretçi footer'daki düğmeyle yapıp tarayıcısında saklıyordu; artık yalnız buradan belirlenir.
CREATE TABLE IF NOT EXISTS vitrin_ayarlari (
  anahtar     TEXT PRIMARY KEY,
  deger       TEXT NOT NULL,
  guncelleme  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT vitrin_ayarlari_imza_mod_gecerli CHECK (anahtar <> 'imza_mod' OR deger IN ('harf', 'tek'))
);
INSERT INTO vitrin_ayarlari (anahtar, deger) VALUES ('imza_mod', 'harf') ON CONFLICT (anahtar) DO NOTHING;
