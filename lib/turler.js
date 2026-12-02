// Çalışma türleri (turler tablosu, db/goc/007-turler.sql). Yönetimden eklenir / yeniden adlandırılır / silinir
// (routes/yonetim-tur.js); projeler.tur bu tablonun anahtarına bağlıdır (FOREIGN KEY). Sitede ve panelde türün görünen adı
// buradan gelir; kodda sabit tür listesi yok.
// Okuma kısa süre bellekte tutulur (her sayfa aynı küçük tabloyu sorgulamasın); yönetimden değişince temizle() çağrılır.
const pool = require('../db/pool');

const SURE_MS = 30 * 1000;
const ANAHTAR_UZUNLUK = 40;
let onbellek = null; // { zaman, liste }
let surum = 0; // temizle() sayacı: temizlikten önce başlamış okuma eski listeyi belleğe geri yazmasın

// "Düğün & Nişan" → "dugun-nisan". Türkçe harfler Latin karşılığına, geri kalan her şey tireye; baş/son tire atılır.
const HARF = { ç: 'c', Ç: 'c', ğ: 'g', Ğ: 'g', ı: 'i', I: 'i', İ: 'i', ö: 'o', Ö: 'o', ş: 's', Ş: 's', ü: 'u', Ü: 'u', â: 'a', Â: 'a', î: 'i', Î: 'i', û: 'u', Û: 'u' };
function anahtarUret(ad) {
  return String(ad || '')
    .replace(/[çÇğĞıIİöÖşŞüÜâÂîÎûÛ]/g, (h) => HARF[h])
    .normalize('NFKD').replace(/[̀-ͯ]/g, '') // kalan aksanlar (é → e)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, ANAHTAR_UZUNLUK)
    .replace(/-+$/, '');
}

// Anahtardan okunur ad (veritabanında karşılığı olmayan tür için güvenli varsayılan): "ic-mekan" → "İc mekan"
function anahtardanAd(tur) {
  const s = String(tur || '').replace(/[-_]+/g, ' ').trim();
  return s ? s.charAt(0).toLocaleUpperCase('tr-TR') + s.slice(1) : '';
}

// [{ anahtar, ad, sira }] sıra ve ada göre. taze: önbelleği atla.
async function liste({ taze = false } = {}) {
  if (!taze && onbellek && Date.now() - onbellek.zaman < SURE_MS) return onbellek.liste;
  const okunan = surum;
  const { rows } = await pool.query('SELECT anahtar, ad, sira FROM turler ORDER BY sira, ad');
  if (okunan === surum) onbellek = { zaman: Date.now(), liste: rows };
  return rows;
}

// { anahtar: ad } — görünümlere verilen ad eşlemesi (prototipsiz: "constructor" gibi anahtarlar kanmasın)
async function adlar(secenek) {
  const m = Object.create(null);
  for (const t of await liste(secenek)) m[t.anahtar] = t.ad;
  return m;
}

// Türün görünen adı: veritabanındaki ad; yoksa anahtardan üretilen ad
function adBul(adMap, tur) {
  if (!tur) return '';
  return (adMap && Object.hasOwn(adMap, tur) && adMap[tur]) || anahtardanAd(tur);
}

async function varMi(anahtar) {
  if (typeof anahtar !== 'string' || !anahtar) return false;
  return (await liste()).some((t) => t.anahtar === anahtar);
}

const temizle = () => { onbellek = null; surum++; };

// Site ve yönetim görünümleri için: res.locals.turAdlari ({ anahtar: ad }) ve res.locals.turAdi(tur)
async function yerelYaz(req, res, next) {
  try {
    const m = await adlar();
    res.locals.turAdlari = m;
    res.locals.turAdi = (tur) => adBul(m, tur);
  } catch (err) {
    // Tablo okunamazsa sayfa yine açılır: adlar anahtardan üretilir
    console.error('Tür adları okunamadı:', err.message);
    res.locals.turAdlari = Object.create(null);
    res.locals.turAdi = (tur) => anahtardanAd(tur);
  }
  next();
}

module.exports = { ANAHTAR_UZUNLUK, anahtarUret, anahtardanAd, liste, adlar, adBul, varMi, temizle, yerelYaz };
