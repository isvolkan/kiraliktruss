// Açılış fotoğrafları (Vitrin · Açılış): 5 sabit yuva. Dolu yuva ana sayfada çalışmanın fotoğrafı ve künyesiyle, boş yuva hazır
// fotoğrafla çizilir; kayıt CSRF + doğrulama + işlem günlüğü; şerit dışlaması; og:image; önizleme; rozet ve pano.
// Testler vitrin_ayarlari (hero_yuvalari) ve "serit" listesini değiştirir; bitince eski hâline döndürür. Siteyi herkes için
// değiştirdiği için diğer dosyalarla aynı anda koşmaz (scripts/test.js SERI). Yerel veritabanı çalışıyor olmalı.
require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');

require('../lib/test-koruma').zorunlu(); // satır silen test: yalnız yerel / test veritabanı

const app = require('../app');
const pool = require('../db/pool');
const vitrin = require('../lib/vitrin');
const izle = require('./kayit-temizle');
const { girisYap, geciciYonetici } = require('./yardimci/yonetim');

const ETIKET = 'TEST-hero-' + Date.now();
const PIKSEL = Buffer.from('89504e470d0a1a0a', 'hex'); // geçerli görsel değil; yalnız "fotoğraf var" için
const ANAHTARLAR = ['fuar', 'stand', 'toplanti', 'tanitim', 'etkinlik'];
let temizle, yonetici, oturum, yuvaYedek, seritYedek;
const p = {};

async function proje(ad, yil, { foto = true, etkinlik = 'Deneme Fuarı', sehir = 'İzmir', musteri } = {}) {
  const { rows } = await pool.query(
    `INSERT INTO projeler (musteri, etkinlik, sehir, yil, tur, gorsel, gorsel_kucuk, gorsel_tip)
     VALUES ($1, $2, $3, $4, 'fuar', $5, $5, 'image/jpeg') RETURNING id`,
    [musteri || `${ETIKET} ${ad}`, etkinlik, sehir, yil, foto ? PIKSEL : null]);
  return rows[0].id;
}
const yuvaSatiri = async () => (await pool.query('SELECT * FROM vitrin_ayarlari WHERE anahtar = $1', [vitrin.YUVA_ANAHTARI])).rows[0];
const yuvalariBosalt = () => pool.query('DELETE FROM vitrin_ayarlari WHERE anahtar = $1', [vitrin.YUVA_ANAHTARI]);
const gunlukSayisi = async () => (await pool.query(
  `SELECT count(*)::int AS n FROM islem_kayitlari WHERE tur = 'vitrin_guncellendi' AND kullanici_id = $1`, [yonetici.id])).rows[0].n;

// Formun gönderdiği gövde: 5 odak alanı hep, yuva alanı yalnız dolu yuvada
function govde(secim = {}, odak = {}) {
  const g = {};
  for (const y of vitrin.YUVALAR) {
    g['odak_' + y.k] = String(odak[y.k] ?? y.x);
    if (secim[y.k] !== undefined) g['yuva_' + y.k] = String(secim[y.k]);
  }
  return g;
}
function gonder(alanlar, { yol = '/yonetim/vitrin/hero', csrf = true } = {}) {
  const g = new URLSearchParams(csrf ? { _csrf: oturum.jeton } : {});
  for (const [k, v] of Object.entries(alanlar)) for (const x of [].concat(v)) g.append(k, x);
  return oturum.ajan.post(yol).type('form').send(g.toString());
}

const anaSayfa = async () => (await request(app).get('/').expect(200)).text;
const heroBolumu = (html) => html.match(/<section class="hero [\s\S]*?<\/section>/)[0];
const sahneler = (html) => Object.fromEntries([...heroBolumu(html).matchAll(/<img [^>]*data-sahne="([a-z]+)"[^>]*>/g)].map((m) => [m[1], m[0]]));
const dugme = (html, k) => heroBolumu(html).match(new RegExp(`<button type="button"[^>]*data-hero-sec="${k}"[^>]*>[^<]*</button>`))[0];
const og = (html) => html.match(/<meta property="og:image" content="([^"]*)">/)[1];

before(async () => {
  temizle = await izle(pool);
  await vitrin.oku();
  yuvaYedek = await yuvaSatiri();
  seritYedek = (await pool.query(`SELECT * FROM vitrin_listeleri WHERE ad = 'serit'`)).rows[0];
  await yuvalariBosalt();
  yonetici = await geciciYonetici(pool, ETIKET);
  oturum = await girisYap(yonetici.eposta, yonetici.sifre);
  // yıl 2095+: gerçek veriden hep daha yeni (şerit "en yeniler" modunda dışlanmasalar en başta görünürlerdi)
  p.A = await proje('A', 2095, { etkinlik: 'Konya Tarım', sehir: 'Konya' });
  p.B = await proje('B', 2096);
  p.C = await proje('C', 2097, { sehir: null });
  p.F = await proje('Fotoğrafsız', 2098, { foto: false });
});

after(async () => {
  await yuvalariBosalt();
  if (yuvaYedek) {
    await pool.query('INSERT INTO vitrin_ayarlari (anahtar, deger, guncelleme) VALUES ($1, $2, $3)', [yuvaYedek.anahtar, yuvaYedek.deger, yuvaYedek.guncelleme]);
  }
  const s = seritYedek;
  await pool.query(`UPDATE vitrin_listeleri SET mod = $1, sinir = $2, secili = $3, sabit = $4, tekil = $5, guncelleme = $6 WHERE ad = 'serit'`,
    [s.mod, s.sinir, s.secili, s.sabit, s.tekil, s.guncelleme]);
  await temizle();
  await pool.query('DELETE FROM projeler WHERE musteri LIKE $1', [ETIKET + '%']);
  await yonetici.sil();
  await pool.end();
});

test('açılış: boş yuvalarda ana sayfa hazır fotoğraflarla; yuva listesi şablondaki sahnelerle aynı', async () => {
  const html = await anaSayfa();
  const s = sahneler(html);
  assert.deepStrictEqual(Object.keys(s), vitrin.YUVALAR.map((y) => y.k), 'sıra');
  assert.deepStrictEqual(vitrin.YUVALAR.map((y) => y.k), ANAHTARLAR);
  for (const y of vitrin.YUVALAR) {
    assert.ok(s[y.k].includes(`src="/img/hero/${y.dosya}.webp"`), y.k + ' dosya');
    assert.ok(s[y.k].includes(`style="--x: ${y.x}%"`), y.k + ' odak');
    const d = dugme(html, y.k);
    assert.ok(d.endsWith(`>${y.kelime}</button>`), y.k + ' kelime');
    assert.ok(d.includes(`data-ad="${y.hazirAd.replace(/'/g, '&#39;')}"`), y.k + ' hazır ad: ' + d);
  }
  assert.match(s[vitrin.ILK_YUVA], /class="aktif" src=/);
  assert.doesNotMatch(heroBolumu(html), /\/gorsel\//);
  assert.match(og(html), /\/img\/hero\/fethi\.webp$/);
});

test('açılış: yönetimden kaydedilen yuvalar sitede fotoğraf, künye ve odakla görünür; boş yuva hazır kalır; og ilk dolu yuva', async () => {
  const once = await gunlukSayisi();
  const r = await gonder(govde({ stand: p.A, tanitim: p.C }, { stand: 10, tanitim: 90 }));
  assert.strictEqual(r.status, 302);
  assert.strictEqual(r.headers.location, '/yonetim/vitrin?liste=hero');
  assert.match((await oturum.ajan.get(r.headers.location)).text, /Açılış fotoğrafları kaydedildi/);
  assert.deepStrictEqual(JSON.parse((await yuvaSatiri()).deger), { stand: { id: p.A, x: 10 }, tanitim: { id: p.C, x: 90 } });
  assert.strictEqual(await gunlukSayisi(), once + 1);
  const k = (await pool.query('SELECT mesaj FROM islem_kayitlari WHERE kullanici_id = $1 ORDER BY id DESC LIMIT 1', [yonetici.id])).rows[0];
  assert.strictEqual(k.mesaj, `Açılış fotoğrafları: 2 yuvada seçili çalışma (Stand: No. ${p.A}, Tanıtım: No. ${p.C})`);

  const html = await anaSayfa();
  const s = sahneler(html);
  assert.match(s.stand, new RegExp(`data-src="/gorsel/${p.A}\\?v=\\d+"`), 'açılışta görünmeyen sahne yine sonradan iner');
  assert.doesNotMatch(s.stand, /\ssrc=/);
  assert.ok(s.stand.includes('style="--x: 10%"'));
  assert.ok(s.stand.includes(`alt="Kiralık Truss kurulumundan fotoğraf: ${ETIKET} A, Konya Tarım, Konya, 2095"`), s.stand);
  assert.ok(s.tanitim.includes(`/gorsel/${p.C}?v=`) && s.tanitim.includes('style="--x: 90%"'));
  const d = dugme(html, 'stand');
  assert.ok(d.includes(`data-ad="${ETIKET} A"`) && d.includes('data-yer="Konya"') && d.includes('data-yil="2095"'), d);
  assert.ok(d.includes('data-tur="Fuar standı"') && d.endsWith('>Stand</button>'), 'kelime ve teklif türü sahneden');
  assert.ok(dugme(html, 'tanitim').includes('data-yer=""'), 'şehirsiz çalışma');
  assert.ok(dugme(html, 'tanitim').includes('data-tur="Lansman / tanıtım"'));
  for (const bos of ['fuar', 'toplanti', 'etkinlik']) assert.match(s[bos], /\/img\/hero\//, bos + ' hazır');
  assert.match(s.etkinlik, /class="aktif" src="\/img\/hero\/fethi\.webp"[^>]*fetchpriority="high"/);
  assert.match(og(html), new RegExp(`/gorsel/${p.A}\\?v=\\d+$`), 'og: yuva sırasındaki ilk dolu yuva');
  assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);
});

test('açılış: sayfanın açıldığı yuva dolu ise ilk fotoğraf ve künye çalışmadan gelir (öncelikli yüklenir)', async () => {
  await gonder(govde({ etkinlik: p.B }));
  const html = await anaSayfa();
  const hero = heroBolumu(html);
  assert.match(sahneler(html).etkinlik, new RegExp(`class="aktif" src="/gorsel/${p.B}\\?v=\\d+"[^>]*fetchpriority="high"`));
  assert.strictEqual((hero.match(/fetchpriority="high"/g) || []).length, 1);
  assert.ok(hero.includes(`<b data-hero-ad>${ETIKET} B</b><span data-hero-ek> · İzmir · 2096</span>`));
  assert.ok(!hero.includes('/img/hero/fethi.webp'));
});

test('açılış: dolu yuvadaki çalışmalar "Son kurulumlar" şeridinde yinelenmez; boşalınca geri gelir', async () => {
  await vitrin.kaydet('serit', { mod: 'yeni', sinir: 5, tekil: 'on' });
  await gonder(govde({ fuar: p.C, stand: p.B }));
  let { hero, serit } = await vitrin.anasayfa();
  assert.deepStrictEqual(hero.map((r) => [r.yuva, r.id]), [['fuar', p.C], ['stand', p.B]]);
  assert.ok(!serit.some((r) => r.id === p.C || r.id === p.B));
  assert.strictEqual(serit[0].id, p.A, 'seçilmeyen en yeni iş şeritte');
  const seritHtml = (await anaSayfa()).match(/<ul class="serit-ray">[\s\S]*?<\/ul>/)[0];
  assert.ok(!seritHtml.includes(`/calismalar/${p.C}"`) && !seritHtml.includes(`/calismalar/${p.B}"`));

  await gonder(govde());
  ({ hero, serit } = await vitrin.anasayfa());
  assert.deepStrictEqual(hero, []);
  assert.deepStrictEqual(serit.slice(0, 3).map((r) => r.id), [p.C, p.B, p.A]);
  assert.doesNotMatch(heroBolumu(await anaSayfa()), /\/gorsel\//);
});

test('açılış: eksik / bozuk gövde 400, olmayan ya da fotoğrafsız çalışma 422; hiçbiri ayara dokunmaz ve günlüğe yazmaz', async () => {
  await gonder(govde({ fuar: p.A }, { fuar: 33 }));
  const once = await yuvaSatiri(), gunluk = await gunlukSayisi();
  const eksik = govde({ fuar: p.B });
  delete eksik.odak_stand;
  const bozuklar = {
    'boş gövde': {}, 'eski liste formu': { mod: 'yeni', sinir: '6' }, 'odak eksik': eksik,
    'odak 101': govde({ fuar: p.B }, { stand: 101 }), 'odak metin': govde({}, { stand: 'orta' }), 'odak dizi': { ...govde(), odak_fuar: ['1', '2'] },
    'yuva dizi': { ...govde(), yuva_fuar: [String(p.A), String(p.B)] }, 'yuva metin': govde({ fuar: 'abc' }),
    'yuva taşan': govde({ fuar: '99999999999' }),
  };
  for (const [ad, g] of Object.entries(bozuklar)) assert.strictEqual((await gonder(g)).status, 400, ad);
  for (const id of [p.F, 2147483000]) {
    const r = await gonder(govde({ fuar: p.B, stand: id }));
    assert.strictEqual(r.status, 422, 'No. ' + id);
    assert.ok(r.text.includes(`Stand yuvasındaki çalışma (No. ${id}) bulunamadı ya da fotoğrafı yok.`));
    assert.match(r.text, /href="#yuva_stand"/);
    assert.ok(r.text.includes(`name="yuva_fuar" value="${p.B}"`), 'geçerli seçim formda korunur');
    assert.ok(!r.text.includes('name="yuva_stand"'));
  }
  assert.strictEqual((await gonder(govde({ fuar: p.B }), { csrf: false })).status, 403);
  assert.ok([302, 403].includes((await request(app).post('/yonetim/vitrin/hero').type('form').send(govde({ fuar: p.B }))).status));
  assert.deepStrictEqual(await yuvaSatiri(), once);
  assert.strictEqual(await gunlukSayisi(), gunluk);
});

test('açılış: silinen çalışmanın yuvası ve bozuk kayıt hazır fotoğrafa düşer; site çökmez', async () => {
  const gecici = await proje('Silinecek', 2094);
  await gonder(govde({ fuar: gecici }));
  await pool.query('DELETE FROM projeler WHERE id = $1', [gecici]);
  const html = await anaSayfa();
  assert.match(sahneler(html).fuar, /\/img\/hero\/hisarlar\.webp/);
  assert.ok(dugme(html, 'fuar').includes('data-ad="Hisarlar"'));
  assert.match(og(html), /\/img\/hero\/fethi\.webp$/);
  const panel = (await oturum.ajan.get('/yonetim/vitrin?liste=hero').expect(200)).text;
  assert.match(panel, /Seçili çalışma silinmiş ya da fotoğrafsız/);
  assert.ok(!panel.includes('name="yuva_fuar"'));

  for (const bozuk of ['{', 'null', '"x"', '[1]', '{"fuar":{"id":"a"}}', '{"fuar":null,"yok":{"id":1}}']) {
    await pool.query('UPDATE vitrin_ayarlari SET deger = $2 WHERE anahtar = $1', [vitrin.YUVA_ANAHTARI, bozuk]);
    assert.deepStrictEqual((await vitrin.oku()).hero, { yuvalar: {} }, bozuk);
    await anaSayfa();
  }
});

test('açılış: çalışma adındaki HTML karakterleri hero\'da kaçırılır', async () => {
  const kotu = await proje('Kötü', 2091, { musteri: `${ETIKET} "><script>x</script>`, sehir: '"onload="y' });
  await gonder(govde({ etkinlik: kotu }));
  const hero = heroBolumu(await anaSayfa());
  assert.ok(!hero.includes('<script>') && !hero.includes('"onload="'));
  assert.ok(hero.includes('&#34;&gt;&lt;script&gt;'));
});

test('açılış yönetim sayfası: 5 yuva (seçici + odak), mod / sayı yok, 5 karelik film şeridi, pano ve "Sitede: Açılış" rozeti', async () => {
  await gonder(govde({ toplanti: p.A }, { toplanti: 70 }));
  const r = await oturum.ajan.get('/yonetim/vitrin').expect(200);
  assert.strictEqual((r.text.match(/<h1[\s>]/g) || []).length, 1);
  assert.match(r.text, /<form class="y-studyo y-vt" method="post" action="\/yonetim\/vitrin\/hero" data-vitrin-form data-izle data-liste="hero"/);
  assert.deepStrictEqual([...r.text.matchAll(/<legend class="y-etiket">(\d · [^<]+)<\/legend>/g)].map((m) => m[1]),
    ['1 · Fuar', '2 · Stand', '3 · Toplantı', '4 · Tanıtım', '5 · Etkinlik']);
  assert.strictEqual((r.text.match(/data-secici [^>]*data-tek/g) || []).length, 5);
  assert.doesNotMatch(r.text, /name="mod"|name="sinir"/);
  assert.match(r.text, new RegExp(`name="yuva_toplanti" value="${p.A}"`));
  assert.match(r.text, /name="odak_toplanti" min="0" max="100" step="1" value="70" data-varsayilan="50"/);
  assert.match(r.text, /name="odak_stand" min="0" max="100" step="1" value="60" data-varsayilan="60"/);
  assert.strictEqual((r.text.match(/data-film-sira="\d"/g) || []).length, 5);
  assert.match(r.text, new RegExp(`data-sahne="toplanti" data-id="${p.A}" aria-pressed="false"><img src="/gorsel/${p.A}\\?boy=kucuk&amp;v=\\d+"`));
  assert.match(r.text, /data-sahne="etkinlik" data-id="" aria-pressed="true"><img src="\/img\/hero\/fethi\.webp"/);
  assert.match(r.text, /<iframe src="\/yonetim\/onizleme\/kabuk\/hero\?genislik=1440"/);

  // Önizleme: kaydedilmemiş yuva kesite yansır, veritabanına yazılmaz
  const once = await yuvaSatiri();
  const o = await gonder({ liste: 'hero', ...govde({ fuar: p.B }, { fuar: 5 }) }, { yol: '/yonetim/onizleme/vitrin' });
  assert.strictEqual(o.status, 200);
  assert.deepStrictEqual(o.body.idler, [p.B]);
  assert.deepStrictEqual(o.body.kareler.map((k) => k.sahne), ANAHTARLAR);
  assert.strictEqual(o.body.kareler[0].id, p.B);
  assert.strictEqual(o.body.kareler[2].gorsel, '/img/hero/mali-musavirler.webp', 'gövdede olmayan yuva boş çizilir');
  assert.ok(o.body.html.includes(`/gorsel/${p.B}?v=`) && o.body.html.includes('style="--x: 5%"') && !o.body.html.includes(`/gorsel/${p.A}?`));
  assert.deepStrictEqual(await yuvaSatiri(), once);
  assert.ok((await oturum.ajan.get('/yonetim/onizleme/kabuk/hero').expect(200)).text.includes(`/gorsel/${p.A}?v=`), 'kabuk kayıtlı hâli çizer');

  assert.deepStrictEqual((await vitrin.sitedekiler()).get(p.A).filter((y) => y === 'Açılış'), ['Açılış']);
  const pano = (await oturum.ajan.get('/yonetim').expect(200)).text;
  assert.match(pano, new RegExp(`class="y-pano-kare"><img src="/gorsel/${p.A}\\?boy=kucuk`));
  await gonder(govde());
  assert.match((await oturum.ajan.get('/yonetim').expect(200)).text, /Açılış fotoğrafı seçilmedi: ana sayfada hazır fotoğraflar görünüyor\./);
});
