// Yönetim: planlayıcı ayarları (/yonetim/planlayici). routes/yonetim.js içine bağlanır; giriş koruması, CSRF denetimi
// ve menü değişkenleri (okunmamış rozeti, yol) oradan gelir — bu dosya yalnız sayfayı çizer ve kaydeder.
// Canlı önizleme: kabuk (/yonetim/onizleme/kabuk/plan?kalip=kale) ilk çizimi sunucuda yapar; sonrasını tarayıcı
// public/js/planla-hesap.js (PlanlaHesap.hesapla, svgCiz, ozetYaz) + public/js/yonetim-planlayici.js anında çizer.
const express = require('express');
const P = require('../lib/planlayici');
const kayit = require('../lib/kayit'); // işlem günlüğü

const router = express.Router();

// Kalıp listesi sitedekiyle aynı kaynaktan: P.kalipListesi (H.KALIPLAR + kayıttaki görünürlük / sıra). Önceden burada sabit
// "ilk üç" (kale, çerçeve, düz) vardı; sitede 5 kalıp görünürken yönetimde 3'ü görünüyordu.
// Formdaki kalıp satırları (hata dönüşünde gönderilen hâl korunur)
function formKaliplari(g) {
  const dizi = (v) => (Array.isArray(v) ? v : v === undefined ? [] : [v]).map((x) => (typeof x === 'string' ? x : ''));
  const kodlar = dizi(g.kalip_kod), siralar = dizi(g.kalip_sira), aciklar = new Set(dizi(g.kalip_acik));
  // Gönderilen satırlar gönderildiği sırayla (sıra kutusu gönderildiği gibi); formda olmayan kalıp sona eklenir
  return P.kalipListesi(kodlar.map((kod) => ({ kod }))).map((k, i) => {
    const j = kodlar.indexOf(k.kod);
    return { ...k, acik: j >= 0 ? aciklar.has(k.kod) : true, sira: j >= 0 && siralar[j] !== undefined ? siralar[j] : String(i + 1) };
  });
}

// Formdaki değerler (ilk açılışta kayıttan, hata olursa gönderilenden)
function formDegeri(a) {
  const yaz = (n) => (n === null || n === undefined ? '' : String(n).replace('.', ','));
  return {
    acik: a.acik,
    kaliplar: a.kaliplar.map((k, i) => ({ ...k, sira: String(i + 1) })),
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
    H: P.H,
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
      kaliplar: g.kalip_kod === undefined ? formDegeri(a).kaliplar : formKaliplari(g),
      profiller: adlar.map((ad, i) => ({ ad: String(ad || ''), kesit: String(kesitler[i] || '') })).filter((p) => p.ad || p.kesit),
      boylar: String(g.boylar || ''), stok: String(g.stok || ''), metretul_fiyat: String(g.metretul_fiyat || ''),
      kurulum_ucreti: String(g.kurulum_ucreti || ''), para_notu: String(g.para_notu || ''),
    };
    return res.status(422).render('yonetim/planlayici', {
      baslik: 'Planlayıcı', a, f, boyListesi: gecerliBoylar(f.boylar), hatalar, kayitli: kayitliVeri(a),
      H: P.H,
      ekCss: ['y-onizleme', 'y-planlayici'],
    });
  }
  await P.ayarKaydet(deger);
  const fiyat = (n) => (n === null ? 'yok' : n.toLocaleString('tr-TR'));
  const kapali = (deger.kaliplar || []).filter((k) => !k.acik).map((k) => P.H.KALIPLAR[k.kod].ad);
  await kayit.kaydet({
    tur: 'planlayici_ayari', kullanici_id: req.session.kullanici.id,
    mesaj: `${deger.acik ? 'Sitede açık' : 'Sitede kapalı'}; metretül fiyatı ${fiyat(deger.metretulFiyat)}, kurulum ${fiyat(deger.kurulumUcreti)}`
      + (kapali.length ? `; kapalı kalıplar: ${kapali.join(', ')}` : ''),
  });
  req.session.bildirim = deger.acik ? 'Planlayıcı ayarları kaydedildi.' : 'Kaydedildi. Planlayıcı sitede kapalı; bağlantıları da gizlendi.';
  res.redirect('/yonetim/planlayici');
});

module.exports = router;
