// Footer imzasının fotoğraf listesi (GET /footer-foto.json): geçerli seçkinin (yönetimde seçilenler, boş yuvalar
// config/footer-fotolar.js varsayılanında; lib/vitrin-imza.js secki) sürümlü görsel adresleri. Silinmiş ya da fotoğrafsız
// çalışma listeden düşer (harfe yer tutucu görsel dolmaz). harfler: adresler; odaklar: aynı sırada dikey odak (0 üst … 1 alt).
const pool = require('../db/pool');
const { secki } = require('./vitrin-imza');
const gorselUrl = require('./gorsel-url');

module.exports = async function footerFoto() {
  const s = await secki();
  const { rows } = await pool.query(
    `SELECT id, floor(extract(epoch FROM guncelleme) * 1000)::bigint AS v
       FROM projeler WHERE id = ANY($1::int[]) AND gorsel IS NOT NULL`, [[...s.harfler.map((h) => h.id), s.tek.id].filter(Boolean)]);
  const isler = new Map(rows.map((r) => [r.id, r]));
  const harfler = s.harfler.filter((h) => isler.has(h.id));
  const tek = isler.get(s.tek.id);
  return {
    harfler: harfler.map((h) => gorselUrl(isler.get(h.id), true)),
    odaklar: harfler.map((h) => h.odak),
    tek: tek ? { adres: gorselUrl(tek), odak: s.tek.odak } : null,
  };
};
