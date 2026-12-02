-- Çalışma türleri tabloya taşınır: yönetim panelinden yeni tür eklenebilsin (/yonetim/turler, lib/turler.js).
-- Tekrar ve EŞZAMANLI çalıştırmak güvenli: hepsi tek işlem; ortak göç kilidi (db/schema.sql ve db/goc.js ile aynı anahtar)
-- ikinci açılışı birincisi bitene dek bekletir. İşlem kilidi olduğundan işlem bitince kendiliğinden bırakılır (Neon havuzunda da).
--  1) turler tablosu (anahtar: adreste ve projeler.tur'da kullanılan kısa ad, ör. "dugun-nisan"; ad: görünen ad; sira)
--  2) Tablo boşsa ilk üç tür tohumlanır (sonradan silinen tür açılışta geri gelmesin diye yalnız boşken)
--  3) projeler.tur üzerindeki eski CHECK kısıtları (adı ne olursa olsun) kaldırılır
--  4) Yabancı anahtar henüz yoksa: projelerde olup tabloda olmayan her değer tabloya eklenir. Biçimi uygun değer olduğu gibi
--     anahtar olur; uygun olmayan ("Düğün Töreni", "FUAR ") güvenli kısa ada çevrilip projeler.tur da güncellenir (o kısa adda
--     ya da o görünen adda tür varsa proje ona bağlanır). Hiçbir proje silinmez.
--  5) projeler.tur → turler.anahtar FOREIGN KEY (ON UPDATE CASCADE; silme kısıtlı: projesi olan tür silinemez)

BEGIN;
SELECT pg_advisory_xact_lock(hashtext('kiraliktruss:goc'));

CREATE TABLE IF NOT EXISTS turler (
  anahtar  TEXT PRIMARY KEY CHECK (anahtar ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(anahtar) <= 40),
  ad       TEXT NOT NULL CHECK (length(btrim(ad)) BETWEEN 1 AND 40),
  sira     INTEGER NOT NULL DEFAULT 100,
  olusturma TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS turler_ad_idx ON turler (lower(ad));

INSERT INTO turler (anahtar, ad, sira)
SELECT v.anahtar, v.ad, v.sira FROM (VALUES ('fuar', 'Fuar', 10), ('etkinlik', 'Etkinlik', 20), ('kurumsal', 'Kurumsal', 30)) AS v (anahtar, ad, sira)
WHERE NOT EXISTS (SELECT 1 FROM turler)
ON CONFLICT DO NOTHING;

DO $$
DECLARE
  k RECORD;
  ham RECORD;
  taban TEXT;     -- görünen ad adayı (ham değerden)
  aday TEXT;      -- aynı ad varsa " (2)", " (3)" ...
  yeni TEXT;      -- turler.anahtar
  mevcut TEXT;
  n INTEGER;
BEGIN
  -- tur sütununa dayanan bütün CHECK kısıtları kaldırılır
  FOR k IN
    SELECT c.conname FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.conrelid = 'projeler'::regclass AND c.contype = 'c' AND a.attname = 'tur'
  LOOP
    EXECUTE format('ALTER TABLE projeler DROP CONSTRAINT IF EXISTS %I', k.conname);
  END LOOP;

  -- Yabancı anahtar varsa bütün değerler zaten tabloda: yapılacak bir şey yok (her açılışta tablo kilitlenmesin)
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'projeler'::regclass AND contype = 'f' AND confrelid = 'turler'::regclass
  ) THEN
    RETURN;
  END IF;

  -- Değerler eklenirken araya yeni proje girmesin
  LOCK TABLE projeler IN SHARE ROW EXCLUSIVE MODE;

  -- Önce biçimi uygun olanlar: "Sahne" gibi bir değer, varsa "sahne" türüne bağlanabilsin
  FOR ham IN
    SELECT DISTINCT p.tur AS deger, (p.tur ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(p.tur) <= 40) AS uygun
    FROM projeler p
    WHERE p.tur IS NOT NULL AND NOT EXISTS (SELECT 1 FROM turler t WHERE t.anahtar = p.tur)
    ORDER BY uygun DESC, deger
  LOOP
    taban := btrim(regexp_replace(ham.deger, '\s+', ' ', 'g'));

    IF ham.uygun THEN
      yeni := ham.deger; -- proje verisi değişmez
    ELSE
      -- lib/turler.js anahtarUret ile aynı mantık: Türkçe harfler Latin karşılığına, kalan her şey tireye
      yeni := btrim(regexp_replace(lower(translate(ham.deger, 'çÇğĞıIİöÖşŞüÜâÂîÎûÛ', 'ccggiiioossuuaaiiuu')), '[^a-z0-9]+', '-', 'g'), '-');
      IF yeni = '' THEN
        yeni := 'tur-' || left(md5(ham.deger), 8);
      ELSIF length(yeni) > 40 THEN
        yeni := rtrim(left(yeni, 31), '-') || '-' || left(md5(ham.deger), 8);
      END IF;

      mevcut := NULL;
      SELECT t.anahtar INTO mevcut FROM turler t
      WHERE t.anahtar = yeni OR lower(t.ad) = lower(taban)
      ORDER BY (t.anahtar = yeni) DESC LIMIT 1;
      IF mevcut IS NOT NULL THEN
        UPDATE projeler SET tur = mevcut WHERE tur = ham.deger;
        CONTINUE;
      END IF;
    END IF;

    IF taban = '' THEN taban := yeni; END IF;
    taban := btrim(left(taban, 40));
    aday := taban;
    n := 1;
    WHILE EXISTS (SELECT 1 FROM turler t WHERE lower(t.ad) = lower(aday)) LOOP
      n := n + 1;
      aday := btrim(left(taban, 37 - length(n::text))) || ' (' || n || ')';
    END LOOP;
    INSERT INTO turler (anahtar, ad, sira) VALUES (yeni, aday, 900) ON CONFLICT (anahtar) DO NOTHING;

    IF yeni <> ham.deger THEN
      UPDATE projeler SET tur = yeni WHERE tur = ham.deger;
    END IF;
  END LOOP;

  BEGIN
    ALTER TABLE projeler ADD CONSTRAINT projeler_tur_fkey
      FOREIGN KEY (tur) REFERENCES turler (anahtar) ON UPDATE CASCADE ON DELETE RESTRICT;
  EXCEPTION WHEN duplicate_object THEN
    NULL; -- kısıt bu arada eklenmiş
  END;
END $$;

CREATE INDEX IF NOT EXISTS projeler_tur_idx ON projeler (tur);

COMMIT;
