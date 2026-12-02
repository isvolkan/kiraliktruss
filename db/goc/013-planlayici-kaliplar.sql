-- Planlayıcı kalıpları yönetimden yönetilir (/yonetim/planlayici → Kalıplar): hangi kalıp sitede görünür ve hangi sırayla.
-- Kalıpların kendisi (ad, ölçü sınırları, varsayılan ölçüler) public/js/planla-hesap.js KALIPLAR'dadır; burada yalnız
-- kalıp başına görünürlük ve sıra tutulur: [{ "kod": "duz", "acik": true }, …] (dizideki yer = sitedeki sıra).
-- Okuma lib/planlayici.js kalipListesi(): bilinmeyen kod atılır, listede olmayan (yeni eklenen) kalıp sona açık olarak eklenir.
-- Tekrar çalıştırmak güvenli: sütun yoksa eklenir; listede olmayan bilinen kalıplar sona açık eklenir, var olan ayar ezilmez.
ALTER TABLE planlayici_ayarlar ADD COLUMN IF NOT EXISTS kaliplar JSONB NOT NULL DEFAULT '[]';

UPDATE planlayici_ayarlar p
   SET kaliplar = (CASE WHEN jsonb_typeof(p.kaliplar) = 'array' THEN p.kaliplar ELSE '[]'::jsonb END) || e.liste
  FROM (
    SELECT coalesce(jsonb_agg(jsonb_build_object('kod', k.kod, 'acik', true) ORDER BY k.n), '[]'::jsonb) AS liste
      FROM unnest(ARRAY['duz', 'kale', 'cerceve', 'sahne', 'daire']) WITH ORDINALITY AS k(kod, n)
     WHERE NOT EXISTS (
       SELECT 1 FROM planlayici_ayarlar x,
              jsonb_array_elements(CASE WHEN jsonb_typeof(x.kaliplar) = 'array' THEN x.kaliplar ELSE '[]'::jsonb END) AS el
        WHERE x.id = 1 AND jsonb_typeof(el) = 'object' AND el ->> 'kod' = k.kod)
  ) e
 WHERE p.id = 1 AND e.liste <> '[]'::jsonb;
