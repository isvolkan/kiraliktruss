// Yönetim: planlayıcı ayarları (/yonetim/planlayici). routes/yonetim.js içine bağlanır; giriş koruması, CSRF denetimi
// ve menü değişkenleri (okunmamış rozeti, yol) oradan gelir — bu dosya yalnız sayfayı çizer ve kaydeder.
// Canlı önizleme: kabuk (/yonetim/onizleme/kabuk/plan?kalip=kale) ilk çizimi sunucuda yapar; sonrasını tarayıcı
// public/js/planla-hesap.js (PlanlaHesap.hesapla, svgCiz, ozetYaz) + public/js/yonetim-planlayici.js anında çizer.
const express = require('express');
const P = require('../lib/planlayici');
const kayit = require('../lib/kayit'); // işlem günlüğü

const router = express.Router();

// Örnek kalıp seçenekleri (tasarim-yonu.md §6: H.KALIPLAR'dan ilk üçü; kale varsayılan)
const ORNEK_KALIPLAR = ['kale', 'cerceve', 'duz'].map((kod) => ({ kod, ad: P.H.KALIPLAR[kod].ad }));

// Formdaki değerler (ilk açılışta kayıttan, hata olursa gönderilenden)
function formDegeri(a) {
  const yaz = (n) => (n === null || n === undefined ? '' : String(n).replace('.', ','));
  return {
    acik: a.acik,
    profiller: a.profiller.map((p) => ({ ad: p.ad, kesit: yaz(p.kesit) })),
    boylar: a.boylar.map(yaz).join('; '),
    stok: yaz(a.stok), metretul_fiyat: yaz(a.metretulFiyat), kurulum_ucreti: yaz(a.kurulumUcreti), para_notu: a.paraNotu,
  };
}

// Canlı önizlemenin [Sitedeki] görünümü: kayıtlı ayar (formda ne yazıyor olursa olsun)
const kayitliVeri = (a) => ({
  profiller: a.profiller.map((p) => ({ ad: p.ad, kesit: p.kesit })),
  ayar: { boylar: a.boylar, stok: a.stok, metretulFiyat: a.metretulFiyat, kurulumUcreti: a.kurulumUcreti, paraNotu: a.paraNotu },
});

// Çip listesi için geçerli boyları çıkarır (sunucu ilk çizimi)
function gecerliBoylar(metin) {
  return P.H.boylariDuzenle(String(metin || '').split(/[;\s]+/).filter(Boolean));
}

router.get('/', async (req, res) => {
  const a = await P.ayarlar({ taze: true });
  const f = formDegeri(a);
  res.render('yonetim/planlayici', {
    baslik: 'Planlayıcı', a, f, boyListesi: a.boylar, hatalar: {}, kayitli: kayitliVeri(a),
    ORNEK_KALIPLAR, H: P.H,
    ekCss: ['y-onizleme', 'y-planlayici'],
  });
});

router.post('/', async (req, res) => {
  const { hatalar, deger } = P.ayarDogrula(req.body);
  if (Object.keys(hatalar).length) {
    const a = await P.ayarlar({ taze: true });
    const g = req.body || {};
    const dizi = (v) => (Array.isArray(v) ? v : v === undefined ? [] : [v]);
    const adlar = dizi(g.profil_ad), kesitler = dizi(g.profil_kesit);
    const f = {
      acik: g.acik === 'on',
      profiller: adlar.map((ad, i) => ({ ad: String(ad || ''), kesit: String(kesitler[i] || '') })).filter((p) => p.ad || p.kesit),
      boylar: String(g.boylar || ''), stok: String(g.stok || ''), metretul_fiyat: String(g.metretul_fiyat || ''),
      kurulum_ucreti: String(g.kurulum_ucreti || ''), para_notu: String(g.para_notu || ''),
    };
    return res.status(422).render('yonetim/planlayici', {
      baslik: 'Planlayıcı', a, f, boyListesi: gecerliBoylar(f.boylar), hatalar, kayitli: kayitliVeri(a),
      ORNEK_KALIPLAR, H: P.H,
      ekCss: ['y-onizleme', 'y-planlayici'],
    });
  }
  await P.ayarKaydet(deger);
  const fiyat = (n) => (n === null ? 'yok' : n.toLocaleString('tr-TR'));
  await kayit.kaydet({
    tur: 'planlayici_ayari', kullanici_id: req.session.kullanici.id,
    mesaj: `${deger.acik ? 'Sitede açık' : 'Sitede kapalı'}; metretül fiyatı ${fiyat(deger.metretulFiyat)}, kurulum ${fiyat(deger.kurulumUcreti)}`,
  });
  req.session.bildirim = deger.acik ? 'Planlayıcı ayarları kaydedildi.' : 'Kaydedildi. Planlayıcı sitede kapalı; bağlantıları da gizlendi.';
  res.redirect('/yonetim/planlayici');
});

module.exports = router;
