// Yönetim: vitrin (sitedeki çalışma listeleri). routes/yonetim.js içine bağlanır; giriş koruması ve CSRF oradan gelir.
// Dört bölüm (lib/vitrin.js), sitedeki sırayla: hero, serit, musteriler, hakkimizda; varsayılan sekme hero (Açılış fotoğrafları).
// hero: 5 sabit yuva (her birine bir çalışma ve yatay odak; boş yuva sitedeki hazır fotoğraf; views/yonetim/vitrin-acilis.ejs).
// Diğerleri liste: mod (yeni / eski / elle / rastgele), sayı sınırı, elle seçilen çalışmalar (sıra korunur), otomatik modlarda
// sabitlenen çalışmalar. Canlı önizleme: routes/yonetim-onizleme.js (POST /yonetim/onizleme/vitrin), sayfa betiği public/js/vitrin.js.
// Kayıt anında siteye yansır (önbellek yok).
const express = require('express');
const kayit = require('../lib/kayit'); // işlem günlüğü
const vitrin = require('../lib/vitrin'); // vitrin listeleri
const { metin, bildir } = require('../lib/yonetim-yardim');

const router = express.Router();

// Beşinci sekme "Alt bilgi": liste değil site ayarı (footer imzasının fotoğraf modu, lib/vitrin-imza.js)
const imza = require('../lib/vitrin-imza');
const IMZA_ORTAK = { LISTELER: vitrin.LISTELER, IMZA_MODLAR: imza.MODLAR, IMZA_ACIKLAMA: imza.MOD_ACIKLAMA, imzaBaslik: imza.BASLIK };

// Alt bilgi sekmesi. hatalar: { foto_<yuva>: mesaj } (yuva verisi res.locals.altbilgiYuvalari'nda; yonetim-altbilgi.js)
function imzaSayfasi(res, imzaMod, hatalar = {}) {
  res.render('yonetim/vitrin-imza', { baslik: 'Vitrin · Alt bilgi', ...IMZA_ORTAK, imzaMod, hatalar, ekCss: ['y-onizleme', 'y-vitrin'] });
}

// Açılış sekmesi. ayar: { yuvalar } (kayıtlı ya da hatalı gönderimde formdan gelen). Her yuva: seçili çalışma (en çok bir) + odak.
async function acilisSayfasi(res, ayar, hatalar = {}) {
  const yuvalar = await Promise.all(vitrin.YUVALAR.map(async (y) => {
    const s = ayar.yuvalar[y.k];
    return { ...y, odak: s ? s.x : y.x, ...(await vitrin.ozet(s ? [s.id] : [])) }; // satirlar, dusen
  }));
  const dolu = await vitrin.onizleme('hero', { hero: ayar });
  res.render('yonetim/vitrin-acilis', {
    baslik: 'Vitrin', ad: 'hero', ...IMZA_ORTAK, yuvalar, hatalar, ILK_YUVA: vitrin.ILK_YUVA,
    kareler: vitrin.acilisKareleri(dolu), ekCss: ['y-onizleme', 'y-vitrin'],
  });
}

// Teklif türleri sekmesi. secili: { fuar: id, ... } (kayıtlı ya da hatalı gönderimde formdan gelen).
async function teklifTurleriSayfasi(res, secili, hatalar = {}) {
  const turler = await Promise.all(vitrin.TEKLIF_TURLERI.map(async (t) => {
    const id = secili[t.k];
    return { ...t, ...(await vitrin.ozet(id ? [id] : [])) }; // satirlar, dusen
  }));
  res.render('yonetim/vitrin-teklif-turleri', {
    baslik: 'Vitrin · ' + vitrin.TEKLIF_TUR_BASLIK, ...IMZA_ORTAK,
    teklifBaslik: vitrin.TEKLIF_TUR_BASLIK, turler, hatalar,
    ekCss: ['y-onizleme', 'y-vitrin'],
  });
}

router.get('/vitrin', async (req, res) => {
  if (metin(req.query.liste) === 'imza') {
    return imzaSayfasi(res, await imza.oku());
  }
  if (metin(req.query.liste) === 'teklif') {
    return teklifTurleriSayfasi(res, await vitrin.teklifTurOku());
  }
  // Object.hasOwn: "toString" / "constructor" gibi devralınan anahtarlar liste sayılmaz
  const ad =Object.hasOwn(vitrin.LISTELER, metin(req.query.liste)) ? metin(req.query.liste) : vitrin.ADLAR[0];
  const ayarlar = await vitrin.oku();
  const a = ayarlar[ad];
  if (vitrin.LISTELER[ad].yuvali) return acilisSayfasi(res, a);
  const [onizleme, secili, sabit] = await Promise.all([vitrin.onizleme(ad, ayarlar), vitrin.ozet(a.secili), vitrin.ozet(a.sabit)]);
  res.render('yonetim/vitrin', {
    baslik: 'Vitrin', ad, a, ...IMZA_ORTAK, MODLAR: vitrin.MODLAR, MOD_ACIKLAMA: vitrin.MOD_ACIKLAMA,
    SINIR: [vitrin.SINIR_ENAZ, vitrin.SINIR_ENCOK], onizleme, secili, sabit,
    ekCss: ['y-onizleme', 'y-vitrin'], // önizleme düzeni (Düzenle · Önizle) + sayfanın kendi stili
  });
});

// Seçici araması (JSON): başlık / şehir / yıl. Yalnız yönetici (giriş denetimi routes/yonetim.js'te).
// kesildi: eşleşen daha var, yalnız ilk ARAMA_SINIRI gönderildi (bir fazlası çekilerek anlaşılır)
const ARAMA_SINIRI = 24;
router.get('/vitrin/ara', async (req, res) => {
  const rows = await vitrin.ara(metin(req.query.q), { sinir: ARAMA_SINIRI + 1 });
  res.json({
    sonuc: rows.slice(0, ARAMA_SINIRI).map((r) => ({
      id: r.id, musteri: r.musteri, etkinlik: r.etkinlik, sehir: r.sehir, yil: r.yil, v: r.v })),
    kesildi: rows.length > ARAMA_SINIRI,
  });
});

// Formları 422 dönebilen adresler yalnız POST: adres yeniden açılırsa 404 yerine ilgili sekme
for (const ad of ['hero', 'teklif', 'imza']) router.get('/vitrin/' + ad, (req, res) => res.redirect('/yonetim/vitrin?liste=' + ad));

router.post('/vitrin/imza', async (req, res, next) => {
  // Alan hiç gelmediyse (boş / eksik gövde) varsayılan yazılmaz: 400, ayar olduğu gibi kalır
  const ham = [].concat(req.body.imza_mod).pop();
  if (typeof ham !== 'string' || !ham) return next(Object.assign(new Error('imza_mod gerekli'), { status: 400 }));
  if (res.locals.altbilgiHatalari) {
    res.status(422);
    return imzaSayfasi(res, imza.temizle(ham), res.locals.altbilgiHatalari);
  }
  const mod = await imza.kaydet(req.body.imza_mod);
  await kayit.kaydet({
    tur: 'vitrin_guncellendi', kullanici_id: req.session.kullanici.id,
    mesaj: `${imza.BASLIK}: ${imza.MODLAR[mod]}`,
  });
  bildir(req, `${imza.BASLIK} kaydedildi; site güncellendi.`);
  res.redirect('/yonetim/vitrin?liste=imza');
});

router.post('/vitrin/teklif', async (req, res, next) => {
  // Eksik / bozuk gövde ayara dokunmaz (400); bulunamayan ya da fotoğrafsız çalışma formu 422 ile geri çizer
  const d = await vitrin.teklifTurDenetle(req.body);
  if (d.bozuk) return next(Object.assign(new Error('teklif türleri eksik ya da bozuk'), { status: 400 }));
  if (Object.keys(d.hatalar).length) {
    res.status(422);
    return teklifTurleriSayfasi(res, vitrin.teklifTurTemizle(req.body), d.hatalar);
  }
  const secili = await vitrin.teklifTurKaydet(req.body);
  const secilen = vitrin.TEKLIF_TURLERI.filter((t) => secili[t.k]).map((t) => `${t.ad}: No. ${secili[t.k]}`);
  await kayit.kaydet({
    tur: 'vitrin_guncellendi', kullanici_id: req.session.kullanici.id,
    mesaj: `${vitrin.TEKLIF_TUR_BASLIK}: ${secilen.length ? `${secilen.length} türde seçili çalışma (${secilen.join(', ')})` : 'bütün türler boş (varsayılan fotoğraflar)'}`,
  });
  bildir(req, `${vitrin.TEKLIF_TUR_BASLIK} kaydedildi; site güncellendi.`);
  res.redirect('/yonetim/vitrin?liste=teklif');
});

router.post('/vitrin/hero', async (req, res, next) => {
  // Eksik / bozuk gövde ayara dokunmaz (400); bulunamayan çalışma formu 422 ile geri çizer
  const d = await vitrin.yuvaDenetle(req.body);
  if (d.bozuk) return next(Object.assign(new Error('açılış yuvaları eksik ya da bozuk'), { status: 400 }));
  if (Object.keys(d.hatalar).length) {
    res.status(422);
    return acilisSayfasi(res, vitrin.temizle('hero', req.body), d.hatalar);
  }
  const { yuvalar } = await vitrin.kaydet('hero', req.body);
  const secilen = vitrin.YUVALAR.filter((y) => yuvalar[y.k]).map((y) => `${y.kelime}: No. ${yuvalar[y.k].id}`);
  await kayit.kaydet({
    tur: 'vitrin_guncellendi', kullanici_id: req.session.kullanici.id,
    mesaj: `${vitrin.LISTELER.hero.baslik}: ${secilen.length ? `${secilen.length} yuvada seçili çalışma (${secilen.join(', ')})` : 'bütün yuvalar boş (hazır fotoğraflar)'}`,
  });
  bildir(req, `${vitrin.LISTELER.hero.baslik} kaydedildi; site güncellendi.`);
  res.redirect('/yonetim/vitrin?liste=hero');
});

router.post('/vitrin/:liste', async (req, res, next) => {
  const ad = req.params.liste;
  if (!Object.hasOwn(vitrin.LISTELER, ad)) return next();
  const a = await vitrin.kaydet(ad, req.body);
  await kayit.kaydet({
    tur: 'vitrin_guncellendi', kullanici_id: req.session.kullanici.id,
    mesaj: `${vitrin.LISTELER[ad].baslik}: ${vitrin.MODLAR[a.mod]}, en çok ${a.sinir}${a.mod === 'elle' ? `, ${a.secili.length} çalışma seçili` : ''}`,
  });
  bildir(req, `${vitrin.LISTELER[ad].baslik} kaydedildi; site güncellendi.`);
  res.redirect('/yonetim/vitrin?liste=' + ad);
});

module.exports = router;
