// Yönetim: alt bilgi imzasının fotoğrafları (Vitrin · Alt bilgi sekmesi, lib/vitrin-imza.js). routes/yonetim.js içine bağlanır
// (yonetim-vitrin'den ÖNCE); giriş koruması ve CSRF oradan gelir. 12 harf yuvası + tek yuva: çalışma seçimi + dikey odak.
// Boş yuva config/footer-fotolar.js varsayılanına düşer. Kayıt anında siteye yansır: /footer-foto.json her istekte okunur.
//  - GET  /vitrin?liste=imza  : sekme sayfasına yuva verisini ekler (sayfayı yonetim-vitrin.js çizer)
//  - POST /vitrin/imza        : sekmenin tek formu (mod + yuvalar, tek "Kaydet ve yayınla"). Yuva alanları varsa önce burada kaydedilir,
//                               sonra yonetim-vitrin.js modu kaydedip yönlendirir. Geçersiz yuva → ne yuvalar ne mod kaydedilir:
//                               silinmiş / fotoğrafsız çalışma 422 ile form yeniden çizilir, bozuk gövde 400.
//  - POST /vitrin/altbilgi    : yalnız yuvalar (mod değişmez); doğrudan çağrı / betik için
const express = require('express');
const kayit = require('../lib/kayit'); // işlem günlüğü
const imza = require('../lib/vitrin-imza');
const { metin, bildir } = require('../lib/yonetim-yardim');

const router = express.Router();

const yuvaAlaniVar = (govde) => imza.YUVALAR.some((y) => govde['foto_' + y] !== undefined || govde['odak_' + y] !== undefined);

async function yuvalariKaydet(req) {
  const s = await imza.fotolariKaydet(req.body);
  // Geçersiz yuva (var olmayan / fotoğrafsız çalışma, aralık dışı odak, bozuk alan): hiçbir şey kaydedilmez
  if (s.hata) throw Object.assign(new Error('Alt bilgi fotoğrafları: ' + s.hata), { status: 400, eksik: s.eksik });
  await kayit.kaydet({
    tur: 'vitrin_guncellendi', kullanici_id: req.session.kullanici.id,
    mesaj: `${imza.BASLIK} fotoğrafları: ${s.ozel} yuva özel seçim, ${imza.YUVALAR.length - s.ozel} yuva varsayılan`,
  });
  return s;
}

// Sekme sayfası: şablon res.locals.altbilgiYuvalari'nı okur
router.get('/vitrin', async (req, res, next) => {
  if (metin(req.query.liste) === 'imza') res.locals.altbilgiYuvalari = await imza.yuvalar();
  next();
});

router.post('/vitrin/imza', async (req, res, next) => {
  if (!yuvaAlaniVar(req.body)) return next(); // yalnız mod gönderildi: eski davranış
  // Mod alanı yoksa yonetim-vitrin.js 400 verecek; yuvalar da kaydedilmesin
  const mod = [].concat(req.body.imza_mod).pop();
  if (typeof mod !== 'string' || !mod) return next();
  try {
    await yuvalariKaydet(req);
  } catch (err) {
    if (!err.eksik) throw err;
    // Formu yonetim-vitrin.js çizer (422); mod da kaydedilmez
    res.locals.altbilgiHatalari = err.eksik;
    res.locals.altbilgiYuvalari = await imza.yuvalar(req.body);
  }
  next();
});

router.post('/vitrin/altbilgi', async (req, res) => {
  await yuvalariKaydet(req);
  bildir(req, `${imza.BASLIK} fotoğrafları kaydedildi; site güncellendi.`);
  res.redirect('/yonetim/vitrin?liste=imza');
});

module.exports = router;
