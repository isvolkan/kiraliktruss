// [coklu-foto] Çalışma galerisi: kapak dışındaki fotoğraflar (proje_fotolar, db/goc/011-proje-fotolar.sql).
// Yönetim (routes/yonetim-calisma.js), toplu içe aktarma (routes/yonetim-iceaktar.js) ve sitenin çalışma sayfası kullanır.
// Denetim tek fotoğraflı formla aynı sıkılıkta: istemcinin türü ilk eleme (multer), asıl denetim ilk baytlar (imzaKontrol),
// sonra sharp ile tam + küçük WebP (bozuk dosya hata verir). Satırın baytları hiç değişmez.
const pool = require('../db/pool');
const { imzaKontrol, hazirla } = require('./gorsel');

const PROJE_EN_COK = 60; // bir çalışmanın galerisinde en fazla bu kadar fotoğraf (kapak hariç)

// Görünen dosya adı: yol parçaları, denetim karakterleri atılır; en çok 120 karakter (yalnız ekranda ve eşleştirmede kullanılır)
function dosyaAdi(ad) {
  const s = String(ad || '').normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '');
  return s.split(/[\\/]/).pop().trim().slice(0, 120);
}

// Yüklenen dosyaların içeriğini denetler. Dönüş: { hata } ya da { dosyalar: [{ ad, buffer }] } (boş dizi: dosya yok)
async function denetle(dosyalar) {
  const liste = Array.isArray(dosyalar) ? dosyalar : [];
  for (const d of liste) {
    if (!(await imzaKontrol(d.buffer))) {
      return { hata: `${dosyaAdi(d.originalname) || 'Bir dosya'}: yalnız JPEG, PNG ya da WebP fotoğraf yüklenebilir; dosyanın içeriği fotoğraf değil.` };
    }
  }
  return { dosyalar: liste.map((d) => ({ ad: dosyaAdi(d.originalname), buffer: d.buffer })) };
}

// Sırayla işler (küçük sunucunun tek çekirdeği boğulmasın). Dönüş: { hata } ya da { fotolar: [{ ad, tam, kucuk, tur }] }
async function hazirlaHepsi(dosyalar) {
  const fotolar = [];
  for (const d of dosyalar) {
    try { fotolar.push({ ad: d.ad, ...(await hazirla(d.buffer)) }); } catch {
      return { hata: `${d.ad || 'Bir fotoğraf'}: okunamadı; dosya bozuk olabilir.` };
    }
  }
  return { fotolar };
}

// Fotoğrafları galerinin sonuna ekler. istemci: pool ya da işlem (transaction) içindeki bağlantı
async function ekle(istemci, projeId, fotolar) {
  if (!fotolar.length) return;
  const { rows } = await istemci.query('SELECT coalesce(max(sira), 0)::int AS s FROM proje_fotolar WHERE proje_id = $1', [projeId]);
  let sira = rows[0].s;
  for (const f of fotolar) {
    sira += 1;
    await istemci.query(
      'INSERT INTO proje_fotolar (proje_id, gorsel, gorsel_kucuk, gorsel_tip, sira) VALUES ($1, $2, $3, $4, $5)',
      [projeId, f.tam, f.kucuk, f.tur || 'image/webp', sira]);
  }
}

// Galerideki fotoğrafların kimlikleri, sırasıyla: [{ id }]
async function liste(projeId) {
  const { rows } = await pool.query('SELECT id FROM proje_fotolar WHERE proje_id = $1 ORDER BY sira, id', [projeId]);
  return rows;
}

const sayi = async (projeId) => (await pool.query('SELECT count(*)::int AS n FROM proje_fotolar WHERE proje_id = $1', [projeId])).rows[0].n;

module.exports = { PROJE_EN_COK, dosyaAdi, denetle, hazirlaHepsi, ekle, liste, sayi };
