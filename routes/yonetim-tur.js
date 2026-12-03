// Yönetim: çalışma türleri (/yonetim/turler). Listele, ekle, adını / sırasını değiştir, sil (yalnız hiç çalışması yoksa).
// routes/yonetim.js içine bağlanır; giriş koruması ve CSRF oradan gelir. Tablo: turler (db/goc/007-turler.sql).
// Anahtar (adresteki ?tur= ve projeler.tur değeri) eklerken addan üretilir ve sonra değişmez: paylaşılmış süzgeç adresleri kırılmaz.
const express = require('express');
const { matchedData } = require('express-validator');
const pool = require('../db/pool');
const kayit = require('../lib/kayit'); // işlem günlüğü
const turler = require('../lib/turler');
const { hataNesnesi, bildir, yalnizMetin } = require('../lib/yonetim-yardim');
const { turKurallari } = require('../validators');

const router = express.Router();
const ANAHTAR = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Türler ve her birinin çalışma sayısı (sıra, ad)
async function liste() {
  const { rows } = await pool.query(
    `SELECT t.anahtar, t.ad, t.sira, count(p.id)::int AS n
     FROM turler t LEFT JOIN projeler p ON p.tur = t.anahtar
     GROUP BY t.anahtar, t.ad, t.sira ORDER BY t.sira, t.ad`);
  return rows;
}

// Sayfa: yeni: ekleme formunun değerleri; duzen: { anahtar, ad, sira } hatalı dönen yeniden adlandırma formu
async function ciz(res, durum, { hatalar = {}, yeni = {}, duzen = null } = {}) {
  res.status(durum).render('yonetim/turler', {
    baslik: 'Çalışma türleri', turler: await liste(), hatalar, yeni, duzen, ekCss: ['y-calisma'],
  });
}

// Aynı adda (büyük/küçük harf ayrımsız) ya da aynı anahtarda başka tür var mı? haric: düzenlenen türün anahtarı
async function cakisma(ad, anahtar, haric = null) {
  const { rows } = await pool.query(
    `SELECT anahtar, ad FROM turler WHERE (lower(ad) = lower($1) OR anahtar = $2) AND anahtar IS DISTINCT FROM $3 LIMIT 1`,
    [ad, anahtar, haric]);
  return rows[0] || null;
}

router.get('/turler', (req, res) => ciz(res, 200));

router.post('/turler', turKurallari, async (req, res) => {
  const hatalar = hataNesnesi(req);
  const ad = typeof req.body.ad === 'string' ? req.body.ad.trim() : '';
  const anahtar = turler.anahtarUret(ad);
  if (!hatalar.ad) {
    const var_ = await cakisma(ad, anahtar);
    if (var_) hatalar.ad = `“${var_.ad}” türü zaten var (adres: ${var_.anahtar}). Başka bir ad yazın.`;
  }
  if (Object.keys(hatalar).length) {
    return ciz(res, 422, { hatalar: { yeni_ad: hatalar.ad, yeni_sira: hatalar.sira }, yeni: yalnizMetin(req.body) });
  }
  const v = matchedData(req);
  // sira req.body'den okunur: matchedData "0" değerini boş sayıp atar
  const sira = Number.isInteger(req.body.sira) ? req.body.sira
    : (await pool.query('SELECT coalesce(max(sira), 0)::int + 10 AS s FROM turler')).rows[0].s;
  try {
    await pool.query('INSERT INTO turler (anahtar, ad, sira) VALUES ($1, $2, $3)', [anahtar, v.ad, sira]);
  } catch (err) {
    if (err.code !== '23505') throw err; // aynı anda eklenen eş tür
    turler.temizle();
    return ciz(res, 422, { hatalar: { yeni_ad: 'Bu adla bir tür zaten var.' }, yeni: yalnizMetin(req.body) });
  }
  turler.temizle();
  await kayit.kaydet({ tur: 'tur_eklendi', mesaj: `${v.ad} (${anahtar})`, kullanici_id: req.session.kullanici.id });
  bildir(req, `“${v.ad}” türü eklendi. Çalışma formunda seçilebilir; ilk çalışması eklenince sitedeki süzgeçte görünür.`);
  res.redirect('/yonetim/turler');
});

// Adını ve sırasını değiştir (anahtar sabit kalır)
router.post('/turler/:anahtar', turKurallari, async (req, res, next) => {
  const anahtar = req.params.anahtar;
  if (!ANAHTAR.test(anahtar)) return next();
  const mevcut = (await pool.query('SELECT ad, sira FROM turler WHERE anahtar = $1', [anahtar])).rows[0];
  if (!mevcut) return next();
  const hatalar = hataNesnesi(req);
  const ad = typeof req.body.ad === 'string' ? req.body.ad.trim() : '';
  if (!hatalar.ad) {
    const var_ = await pool.query('SELECT ad FROM turler WHERE lower(ad) = lower($1) AND anahtar <> $2', [ad, anahtar]);
    if (var_.rows[0]) hatalar.ad = `“${var_.rows[0].ad}” adında başka bir tür var.`;
  }
  if (Object.keys(hatalar).length) {
    return ciz(res, 422, {
      hatalar: { ['ad-' + anahtar]: hatalar.ad, ['sira-' + anahtar]: hatalar.sira },
      duzen: { ...yalnizMetin(req.body), anahtar },
    });
  }
  const v = matchedData(req);
  const sira = Number.isInteger(req.body.sira) ? req.body.sira : mevcut.sira;
  let sonuc;
  try {
    sonuc = await pool.query('UPDATE turler SET ad = $1, sira = $2 WHERE anahtar = $3', [v.ad, sira, anahtar]);
  } catch (err) {
    if (err.code !== '23505') throw err; // aynı anda başka tür bu ada çevrildi / bu adla eklendi
    turler.temizle();
    return ciz(res, 422, {
      hatalar: { ['ad-' + anahtar]: `“${v.ad}” adında başka bir tür var.` },
      duzen: { ...yalnizMetin(req.body), anahtar },
    });
  }
  turler.temizle();
  if (!sonuc.rowCount) { bildir(req, 'Tür bulunamadı (zaten silinmiş olabilir).'); return res.redirect('/yonetim/turler'); }
  if (v.ad !== mevcut.ad || sira !== mevcut.sira) {
    const ne = v.ad !== mevcut.ad ? `${mevcut.ad} → ${v.ad}` : `${v.ad}: sıra ${mevcut.sira} → ${sira}`;
    await kayit.kaydet({ tur: 'tur_guncellendi', mesaj: `${ne} (${anahtar})`, kullanici_id: req.session.kullanici.id });
  }
  bildir(req, v.ad !== mevcut.ad ? `Tür adı “${v.ad}” oldu; sitede her yerde yeni ad görünür.` : 'Tür kaydedildi.');
  res.redirect('/yonetim/turler');
});

// Denetim ve silme tek işlemde. Tablo kilidi (okumayı engellemez) tür yazmalarını sıraya sokar: aynı anda gelen iki silme
// isteğinin ikisi de "2 tür var" görüp tabloyu boşaltamaz. Dönüş: { t: { ad, n, toplam } | undefined, silindi }
async function turSil(anahtar) {
  const c = await pool.connect();
  let hata;
  try {
    await c.query('BEGIN');
    await c.query('LOCK TABLE turler IN SHARE ROW EXCLUSIVE MODE');
    const t = (await c.query(
      `SELECT t.ad, (SELECT count(*)::int FROM projeler WHERE tur = t.anahtar) AS n, (SELECT count(*)::int FROM turler) AS toplam
       FROM turler t WHERE t.anahtar = $1`, [anahtar])).rows[0];
    const silinebilir = !!t && t.n === 0 && t.toplam > 1;
    if (silinebilir) await c.query('DELETE FROM turler WHERE anahtar = $1', [anahtar]);
    await c.query('COMMIT');
    return { t, silindi: silinebilir };
  } catch (err) {
    await c.query('ROLLBACK').catch((e) => { hata = e; }); // geri alınamayan bağlantı havuza dönmez
    // Sayımdan sonra türe çalışma atandıysa yabancı anahtar silmeyi durdurur
    if (err.code !== '23503') throw err;
    return { t: (await pool.query('SELECT ad FROM turler WHERE anahtar = $1', [anahtar])).rows[0], silindi: false, kullanimda: true };
  } finally {
    c.release(hata);
  }
}

// Sil: yalnız hiç çalışması yoksa ve son tür değilse (formda en az bir tür seçilebilmeli)
router.post('/turler/:anahtar/sil', async (req, res, next) => {
  const anahtar = req.params.anahtar;
  if (!ANAHTAR.test(anahtar)) return next();
  const { t, silindi, kullanimda } = await turSil(anahtar);
  turler.temizle();
  if (!silindi) {
    if (!t) bildir(req, 'Tür bulunamadı (zaten silinmiş olabilir).');
    else if (kullanimda) bildir(req, `“${t.ad}” silinemedi: bu türde çalışma var.`);
    else if (t.n > 0) bildir(req, `“${t.ad}” silinemedi: bu türde ${t.n} çalışma var. Önce o çalışmaların türünü değiştirin (Çalışmalar → ${t.ad}).`);
    else bildir(req, `“${t.ad}” silinemedi: en az bir tür kalmalı (çalışma formunda tür seçimi zorunlu).`);
    return res.redirect('/yonetim/turler');
  }
  await kayit.kaydet({ tur: 'tur_silindi', mesaj: `${t.ad} (${anahtar})`, kullanici_id: req.session.kullanici.id });
  bildir(req, `“${t.ad}” türü silindi.`);
  res.redirect('/yonetim/turler');
});

router.turSil = turSil; // test: eşzamanlı silme (test/turler-yaris.test.js)

module.exports = router;
