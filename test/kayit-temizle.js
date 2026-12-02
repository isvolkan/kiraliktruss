// Test yardımcısı (test dosyası değil): testlerin işlem günlüğüne yazdığı kayıtlar bitince silinsin.
// izle() başlangıçtaki en büyük kayıt numarasını hatırlar; dönen işlev, ondan sonra eklenen her kaydı siler.
// `npm test` (scripts/test.js) dosyaları AYNI ANDA çalıştırır; "id > başlangıç" silmesi o sırada çalışan başka dosyaların satırlarını da
// götürür (O3). Bu yüzden toplu çalıştırmada (TEST_TOPLU=1) dosya hiçbir şey silmez; genel temizlik süit sonunda scripts/test.js'te tek sefer
// yapılır. Tek dosya çalıştırmada (TEST_TOPLU yok) eski davranış sürer.
const { zorunlu } = require('../lib/test-koruma');
module.exports = async function izle(pool) {
  zorunlu(); // uzak (canlı) veritabanında silme yapılmasın
  const { rows } = await pool.query('SELECT coalesce(max(id), 0)::int AS n FROM islem_kayitlari');
  if (process.env.TEST_TOPLU === '1') return async () => {};
  return () => pool.query('DELETE FROM islem_kayitlari WHERE id > $1', [rows[0].n]);
};
