-- Kiralık Truss veritabanı şeması (PostgreSQL)
-- Çalıştırma: npm run seed  (tablolar yoksa oluşturur)

-- Eşzamanlı açılışlar sırayla çalışsın (CREATE ... IF NOT EXISTS aynı anda çakışabilir). Dosya tek sorgu olarak gönderilir,
-- yani tek işlemdir; kilit işlem bitince kendiliğinden bırakılır. Aynı anahtar: db/goc.js ve db/goc/007-turler.sql.
SELECT pg_advisory_xact_lock(hashtext('kiraliktruss:goc'));

-- Yönetim paneline giren kullanıcılar
CREATE TABLE IF NOT EXISTS kullanicilar (
  id          SERIAL PRIMARY KEY,
  eposta      TEXT NOT NULL UNIQUE,
  sifre_hash  TEXT NOT NULL,             -- bcrypt ile şifrelenmiş parola, düz metin asla saklanmaz
  olusturma   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Çalışma türleri (yönetimden eklenir / yeniden adlandırılır / silinir: /yonetim/turler). db/goc/007-turler.sql eski veritabanında
-- tabloyu kurar, eski CHECK kısıtını kaldırır, projelerdeki değerleri tabloya alır ve yabancı anahtarı ekler (yeni kurulumda da
-- yabancı anahtar oradan gelir). Tohum yalnız tablo boşken (silinen tür geri gelmesin).
CREATE TABLE IF NOT EXISTS turler (
  anahtar  TEXT PRIMARY KEY CHECK (anahtar ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(anahtar) <= 40), -- ör. "dugun-nisan" (adreste ?tur=)
  ad       TEXT NOT NULL CHECK (length(btrim(ad)) BETWEEN 1 AND 40),  -- görünen ad, ör. "Düğün & Nişan"
  sira     INTEGER NOT NULL DEFAULT 100,
  olusturma TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS turler_ad_idx ON turler (lower(ad));
INSERT INTO turler (anahtar, ad, sira)
SELECT v.anahtar, v.ad, v.sira FROM (VALUES ('fuar', 'Fuar', 10), ('etkinlik', 'Etkinlik', 20), ('kurumsal', 'Kurumsal', 30)) AS v (anahtar, ad, sira)
WHERE NOT EXISTS (SELECT 1 FROM turler)
ON CONFLICT DO NOTHING;

-- Örnek çalışmalar (CRUD 1: yönetim panelinden eklenir, listelenir, güncellenir, silinir)
CREATE TABLE IF NOT EXISTS projeler (
  id          SERIAL PRIMARY KEY,
  musteri     TEXT NOT NULL,             -- ör. "Maschio Gaspardo"
  etkinlik    TEXT NOT NULL,             -- ör. "Konya Tarım Fuarı"
  sehir       TEXT,                      -- ör. "Konya"
  yil         INTEGER CHECK (yil BETWEEN 2000 AND 2100),
  tur         TEXT NOT NULL DEFAULT 'fuar',  -- turler.anahtar (yabancı anahtar db/goc/007-turler.sql'de; projesi olan tür silinemez)
  aciklama    TEXT,
  one_cikan   BOOLEAN NOT NULL DEFAULT false,   -- artık kullanılmıyor (sitede görünme: yönetim → Vitrin)
  gorsel      BYTEA,                     -- fotoğraf veritabanında (ücretsiz sunucunun diski kalıcı değil)
  gorsel_tip  TEXT,                      -- ör. image/jpeg (yüklemeler artık image/webp)
  gorsel_kucuk BYTEA,                    -- küçük boy (≤600 px WebP); db/goc/001-gorsel.sql eski tablolara ekler
  olusturma   TIMESTAMPTZ NOT NULL DEFAULT now(),
  guncelleme  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS projeler_yil_idx ON projeler (yil DESC);
CREATE INDEX IF NOT EXISTS projeler_tur_idx ON projeler (tur);

-- Teklif talepleri (CRUD 2: ziyaretçi formdan ekler, yönetici listeler, durumunu günceller, siler)
CREATE TABLE IF NOT EXISTS teklifler (
  id             SERIAL PRIMARY KEY,
  ad_soyad       TEXT NOT NULL,
  firma          TEXT,
  telefon        TEXT NOT NULL,
  eposta         TEXT NOT NULL,
  etkinlik_turu  TEXT NOT NULL,
  sehir          TEXT NOT NULL,
  tarih          DATE NOT NULL,
  gun_sayisi     INTEGER NOT NULL DEFAULT 1,
  metretul       INTEGER,               -- tahmini truss uzunluğu (3D planlayıcıdan gelebilir)
  kurulum        BOOLEAN NOT NULL DEFAULT true,
  mesaj          TEXT,
  kvkk_onay      BOOLEAN NOT NULL,
  durum          TEXT NOT NULL DEFAULT 'yeni' CHECK (durum IN ('yeni', 'arandi', 'teklif_verildi', 'kapandi')),
  yonetici_notu  TEXT,                  -- yalnız yönetimin gördüğü not
  okundu         BOOLEAN NOT NULL DEFAULT false,  -- yönetici ayrıntıyı açtı mı (db/goc/002-yonetim.sql eski tablolara ekler)
  guncellendi    TIMESTAMPTZ,           -- durum / not en son ne zaman değişti
  olusturma      TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Not: okundu sütununa dayanan indeks burada değil, db/goc/002-yonetim.sql'de (eski tabloda sütun henüz yokken patlamasın).

-- İşlem günlüğü: panodaki "Son işlemler" akışı (db/goc/003-islem-kaydi.sql eski veritabanlarına ekler; indeksler orada)
CREATE TABLE IF NOT EXISTS islem_kayitlari (
  id            SERIAL PRIMARY KEY,
  tur           TEXT NOT NULL,           -- teklif_geldi, teklif_durum, giris ... (lib/kayit.js)
  mesaj         TEXT NOT NULL,           -- okunur özet; telefon / e-posta / şifre içermez
  kullanici_id  INTEGER REFERENCES kullanicilar (id) ON DELETE SET NULL,
  teklif_id     INTEGER REFERENCES teklifler (id) ON DELETE SET NULL,
  proje_id      INTEGER REFERENCES projeler (id) ON DELETE SET NULL,
  olusturuldu   TIMESTAMPTZ NOT NULL DEFAULT now()
);
