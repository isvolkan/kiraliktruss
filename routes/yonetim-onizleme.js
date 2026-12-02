// Yönetim: canlı önizleme uçları (/yonetim/onizleme/...). routes/yonetim.js bu yönlendiriciyi giriş denetiminden ve CSRF'ten
// sonra bağlar: oturumsuz istek girişe yönlenir, jetonsuz POST 403 alır. Hiçbir uç veritabanına YAZMAZ ve ziyaret saymaz;
// yanıtlar no-store'dur (routes/yonetim.js). Mimari: docs/yonetim-elestiri/tasarim-yonu-son.md §3.
//
//   GET  /kabuk/:kesit?genislik=1440|390&tema=acik|koyu   iframe kabuğu: sitenin CSS'i + kesitin ilk çizimi (kayıtlı ayarla).
//        kesit: hero | serit | musteriler | hakkimizda (vitrin bölümleri), calisma (&id=), plan (&kalip=). Kabukta betik yoktur.
//   POST /vitrin    gövde: liste + vitrin formunun alanları (kaydedilmemiş)  → { html, idler, kareler }
//        liste=hero: idler dolu yuvaların çalışmaları; kareler her zaman 5 sahne (sahne, gorsel; boş yuvada hazır fotoğraf).
//   POST /calisma   gövde: çalışma formunun alanları (dosya hariç; id varsa kayıtlı fotoğraf)  → { html }
// Planlayıcının kesiti yalnız kabukta sunucuda çizilir; sonrasını tarayıcı PlanlaHesap ile yapar (planla-hesap.js ozetYaz, svgCiz).
const express = require('express');
const { matchedData } = require('express-validator');
const pool = require('../db/pool');
const vitrin = require('../lib/vitrin');
const P = require('../lib/planlayici');
const { projeKurallari, ETKINLIK_TURLERI } = require('../validators');
const { metin, sayi } = require('../lib/yonetim-yardim');
const { bugunIstanbul } = require('../lib/tarih');

const router = express.Router();
const SURUM = 'floor(extract(epoch FROM guncelleme) * 1000)::bigint AS v';
const KESITLER = ['hero', 'serit', 'musteriler', 'hakkimizda', 'calisma', 'plan'];

// Görünüm şablonunu dizeye çizer (res.locals: firma, gorselUrl, planlayiciAcik … dahil)
const ciz = (res, gorunum, yerel) => new Promise((tamam, hata) =>
  res.render(gorunum, { ...yerel, kesitOnizleme: true }, (err, html) => (err ? hata(err) : tamam(html))));

// Anasayfa.ejs'in hero'ya verdiği değerler (tarih alanının alt sınırı, dönen kelimeler) — sitedekiyle aynı
function heroYereli() {
  return {
    bugun: bugunIstanbul(),
    donenler: ['Fuar için.', 'Stand için.', 'Kongre için.', 'Konser için.', 'Düğün için.', 'Tanıtım için.'],
    turler: ETKINLIK_TURLERI,
  };
}

// Bir vitrin listesinin kesiti. ayarlar: dört listenin tam ayarı (kaydedilmemiş değer üstüne yazılmış olabilir).
// Dönüş: { html, liste, kareler? } — liste: kesitte görünen çalışmalar, sitedeki sırayla (hero: dolu yuvalar; kareleri ayrıca verilir).
async function vitrinKesiti(res, ad, ayarlar) {
  if (ad === 'hakkimizda') {
    const gosteri = await vitrin.hakkimizda(ayarlar);
    const html = gosteri.length
      ? `<section class="levha z-alu hakkinda y-kesit-gosteri"><div class="ic"><div class="hakkinda-duzen">${await ciz(res, 'parca/gosteri', { gosteri })}</div></div></section>`
      : '';
    return { html, liste: gosteri };
  }
  const v = await vitrin.anasayfa(ayarlar);
  if (ad === 'hero') {
    return { html: await ciz(res, 'parca/hero', { ...heroYereli(), heroFotolar: v.hero }), liste: v.hero, kareler: vitrin.acilisKareleri(v.hero) };
  }
  if (ad === 'serit') {
    const { rows } = await pool.query('SELECT count(*)::int AS proje FROM projeler');
    return { html: await ciz(res, 'parca/son-kurulumlar', { seritProjeler: v.serit, sayilar: rows[0] }), liste: v.serit };
  }
  return { html: await ciz(res, 'parca/kimler', { musteriler: v.musteriler }),
    liste: v.musteriler.map((m) => ({ id: m.id, v: m.v, musteri: m.ad, yil: m.yil })) };
}

// Film şeridi için kesitteki kareler (panel küçük resimleri ve adları bu listeden çizer)
const kareler = (liste) => liste.map((r) => ({
  id: r.id, v: r.v != null ? String(r.v) : '', musteri: r.musteri,
  alt: r.alt != null ? r.alt : [r.sehir, r.yil].filter(Boolean).join(' · '),
}));

// Çalışma kesiti: sitedeki kart ve çalışma sayfasının üstü. p: { id?, v?, musteri, etkinlik, sehir, yil, tur, aciklama }
async function calismaKesiti(res, p) {
  const kart = await ciz(res, 'parca/kart', { p, hemen: true });
  const ust = await ciz(res, 'parca/calisma-ust', { p });
  return `<section class="levha z-beyaz y-kesit-kart" data-parca="kart"><div class="ic"><ul class="izgara"><li>${kart}</li></ul></div></section>`
    + `<div data-parca="ust">${ust}</div>`;
}

// Kayıtlı çalışma (fotoğrafının adresi için numara ve sürüm). Yoksa null.
async function kayitliCalisma(id) {
  if (!id) return null;
  const { rows } = await pool.query(`SELECT id, musteri, etkinlik, sehir, yil, tur, aciklama, ${SURUM} FROM projeler WHERE id = $1`, [id]);
  return rows[0] || null;
}
const BOS_CALISMA = { musteri: 'Müşteri adı', etkinlik: '', sehir: '', yil: null, tur: 'fuar', aciklama: '' };

// Planlayıcı kesiti: 2B çizim + plan özeti (kayıtlı ayarla; tarayıcı kaydedilmemiş ayarla yeniden yazar)
async function planKesiti(res, kalip) {
  const ayar = await P.ayarlar({ taze: true });
  const { h, profil } = P.planHesapla({ kalip, gun: '1' }, ayar, { hepsi: true }); // kapalı kalıp da önizlenir
  const ozet = await ciz(res, 'parca/plan-ozeti', { h, profil, ayar, gun: 1, H: P.H });
  return `<section class="levha z-alu planla y-kesit-plan"><div class="ic"><div class="pl-gorunum"><div class="pl-2d" data-cizim>`
    + `${P.H.svgCiz(h, { kesit: profil.kesit / 100 })}</div></div>${ozet}</div></section>`;
}

// ---- Kabuk ----
router.get('/kabuk/:kesit', async (req, res, next) => {
  const kesit = req.params.kesit;
  if (!KESITLER.includes(kesit)) return next(); // 404
  const genislik = metin(req.query.genislik) === '390' ? 390 : 1440;
  const tema = metin(req.query.tema) === 'koyu' ? 'koyu' : 'acik';
  let html;
  if (Object.hasOwn(vitrin.LISTELER, kesit)) html = (await vitrinKesiti(res, kesit, await vitrin.oku())).html;
  else if (kesit === 'calisma') html = await calismaKesiti(res, (await kayitliCalisma(sayi(req.query.id))) || BOS_CALISMA);
  else html = await planKesiti(res, metin(req.query.kalip));
  res.render('yonetim/onizleme-kabuk', { kesit, genislik, tema, html, baslik: 'Önizleme' });
});

// ---- Vitrin: kaydedilmemiş liste ayarıyla kesit ----
router.post('/vitrin', async (req, res, next) => {
  const ad = metin(req.body.liste);
  if (!Object.hasOwn(vitrin.LISTELER, ad)) return next();
  const ayarlar = await vitrin.oku();
  ayarlar[ad] = vitrin.temizle(ad, req.body); // kayıtla aynı doğrulama
  const kesit = await vitrinKesiti(res, ad, ayarlar);
  res.json({ html: kesit.html, idler: kesit.liste.map((r) => r.id), kareler: kesit.kareler || kareler(kesit.liste) });
});

// ---- Çalışma: kaydedilmemiş form alanlarıyla kart ve sayfa üstü ----
router.post('/calisma', projeKurallari, async (req, res) => {
  const d = matchedData(req, { onlyValidData: true }); // kayıtla aynı kurallar; geçersiz alan yer tutucuyla çizilir
  const kayitli = await kayitliCalisma(sayi(req.body.id));
  const p = {
    id: kayitli ? kayitli.id : undefined, v: kayitli ? kayitli.v : undefined,
    musteri: d.musteri || BOS_CALISMA.musteri, etkinlik: d.etkinlik || '', sehir: d.sehir || null, yil: d.yil || null,
    tur: d.tur || BOS_CALISMA.tur, aciklama: d.aciklama || null,
  };
  res.json({ html: await calismaKesiti(res, p) });
});

module.exports = router;
