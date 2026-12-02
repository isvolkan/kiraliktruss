-- Eski "Açılış fotoğrafları" listesi (vitrin_listeleri, ad = 'hero') artık hiçbir yerde okunmuyor: ana sayfa açılışı 5 yuvadır
-- (vitrin_ayarlari, anahtar 'hero_yuvalari'; lib/vitrin.js). Eski listede yöneticinin seçtiği çalışmalar ("Kendim seçerim"de
-- secili, otomatik modlarda sabit) liste sırasıyla BOŞ yuvalara taşınır; dolu yuva ezilmez. Tam eski kayıt 'hero_eski_liste'
-- anahtarında saklanır ve satır silinir; bu yüzden her açılışta yeniden çalışması güvenlidir (satır yoksa hiçbir şey yapmaz).
DO $$
DECLARE
  eski     vitrin_listeleri%ROWTYPE;
  liste    integer[];
  yuvalar  jsonb;
  adaylar  integer[];
  y        record;
  sira     integer := 0;
BEGIN
  SELECT * INTO eski FROM vitrin_listeleri WHERE ad = 'hero' FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  liste := CASE WHEN eski.mod = 'elle' THEN eski.secili ELSE eski.sabit END;

  -- Kayıtlı yuvalar; bozuk metin açılışı durdurmasın (site de böyle kaydı boş sayar)
  BEGIN
    SELECT deger::jsonb INTO yuvalar FROM vitrin_ayarlari WHERE anahtar = 'hero_yuvalari';
  EXCEPTION WHEN invalid_text_representation THEN
    yuvalar := NULL;
  END;
  IF yuvalar IS NULL OR jsonb_typeof(yuvalar) <> 'object' THEN yuvalar := '{}'::jsonb; END IF;

  -- Taşınacaklar: hâlâ var olan fotoğraflı çalışmalar, yinelemesiz, hiçbir yuvada olmayanlar
  SELECT coalesce(array_agg(t.id ORDER BY t.n), '{}') INTO adaylar
    FROM (SELECT u.id, min(u.n) AS n FROM unnest(liste) WITH ORDINALITY AS u(id, n) GROUP BY u.id) t
    JOIN projeler p ON p.id = t.id AND p.gorsel IS NOT NULL
   WHERE NOT EXISTS (SELECT 1 FROM jsonb_each(yuvalar) j WHERE j.value ->> 'id' = t.id::text);

  -- Yuva sırası ve varsayılan yatay odak: lib/vitrin.js YUVALAR
  FOR y IN SELECT * FROM (VALUES (1, 'fuar', 50), (2, 'stand', 60), (3, 'toplanti', 50), (4, 'tanitim', 55), (5, 'etkinlik', 40))
             AS v(no, k, x) ORDER BY v.no LOOP
    EXIT WHEN sira >= cardinality(adaylar);
    -- silinmiş / fotoğrafsız çalışmayı gösteren yuva da boştur
    CONTINUE WHEN EXISTS (SELECT 1 FROM projeler p WHERE p.id::text = yuvalar -> y.k ->> 'id' AND p.gorsel IS NOT NULL);
    sira := sira + 1;
    yuvalar := jsonb_set(yuvalar, ARRAY[y.k], jsonb_build_object('id', adaylar[sira], 'x', y.x));
  END LOOP;

  IF sira > 0 THEN
    INSERT INTO vitrin_ayarlari (anahtar, deger, guncelleme) VALUES ('hero_yuvalari', yuvalar::text, now())
      ON CONFLICT (anahtar) DO UPDATE SET deger = EXCLUDED.deger, guncelleme = now();
  END IF;

  IF cardinality(eski.secili) > 0 OR cardinality(eski.sabit) > 0 THEN
    INSERT INTO vitrin_ayarlari (anahtar, deger, guncelleme) VALUES ('hero_eski_liste', row_to_json(eski)::text, now())
      ON CONFLICT (anahtar) DO UPDATE SET deger = EXCLUDED.deger, guncelleme = now();
  END IF;

  DELETE FROM vitrin_listeleri WHERE ad = 'hero';
END $$;
