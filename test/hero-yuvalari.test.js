// Açılış yuvalarının veri bağlantısı (test/hero-yonetim.test.js'i tamamlar): şeritten yalnız açılışta görünen işlerin
// düşmesi, eski "hero" listesinin yuvalara göçü (db/goc/012) ve paneldeki "sayfa hangi sahneyle açılır" bilgisi.
// Testler vitrin_ayarlari, vitrin_listeleri ("serit", "hero") satırlarını değiştirir; bitince eski hâline döndürür.
// Siteyi herkes için değiştirdiği için diğer dosyalarla aynı anda koşmaz (scripts/test.js SERI).
require('dotenv').config();
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const request = require('supertest');

require('../lib/test-koruma').zorunlu(); // satır silen test: yalnız yerel / test veritabanı

const app = require('../app');
const pool = require('../db/pool');
const vitrin = require('../lib/vitrin');
const izle = require('./kayit-temizle');
const { girisYap, geciciYonetici } = require('./yardimci/yonetim');

const ETIKET = 'TEST-yuva-' + Date.now();
const PIKSEL = Buffer.from('89504e470d0a1a0a', 'hex'); // geçerli görsel değil; yalnız "fotoğraf var" için
const GOC = path.join(__dirname, '..', 'db', 'goc', '012-hero-eski-liste.sql');
const ARSIV = 'hero_eski_liste';
let temizle, yonetici, oturum, ayarYedek, listeYedek;
const p = {};

async function proje(ad, yil, { foto = true, musteri } = {}) {
  const { rows } = await pool.query(
    `INSERT INTO projeler (musteri, etkinlik, sehir, yil, tur, gorsel, gorsel_kucuk, gorsel_tip)
     VALUES ($1, 'Deneme Fuarı', 'İzmir', $2, 'fuar', $3, $3, 'image/jpeg') RETURNING id`,
    [musteri || `${ETIKET} ${ad}`, yil, foto ? PIKSEL : null]);
  return rows[0].id;
}
const ayar = async (anahtar) => (await pool.query('SELECT deger FROM vitrin_ayarlari WHERE anahtar = $1', [anahtar])).rows[0];
const ayarYaz = (anahtar, deger) => pool.query(
  `INSERT INTO vitrin_ayarlari (anahtar, deger) VALUES ($1, $2) ON CONFLICT (anahtar) DO UPDATE SET deger = $2`, [anahtar, deger]);
const eskiSatir = async () => (await pool.query(`SELECT * FROM vitrin_listeleri WHERE ad = 'hero'`)).rows[0];
const eskiYaz = (mod, secili, sabit = []) => pool.query(
  `INSERT INTO vitrin_listeleri (ad, mod, sinir, secili, sabit) VALUES ('hero', $1, 12, $2, $3)
   ON CONFLICT (ad) DO UPDATE SET mod = $1, secili = $2, sabit = $3`, [mod, secili, sabit]);
const goc = () => pool.query(fs.readFileSync(GOC, 'utf8'));
const sifirla = async () => {
  await pool.query('DELETE FROM vitrin_ayarlari WHERE anahtar = ANY($1)', [[vitrin.YUVA_ANAHTARI, ARSIV]]);
  await pool.query(`DELETE FROM vitrin_listeleri WHERE ad = 'hero'`);
};

function govde(secim = {}) {
  const g = {};
  for (const y of vitrin.YUVALAR) {
    g['odak_' + y.k] = String(y.x);
    if (secim[y.k] !== undefined) g['yuva_' + y.k] = String(secim[y.k]);
  }
  return g;
}
const kaydet = (secim) => oturum.ajan.post('/yonetim/vitrin/hero').type('form')
  .send({ _csrf: oturum.jeton, ...govde(secim) }).expect(302);
const anaSayfa = async () => (await request(app).get('/').expect(200)).text;
const heroBolumu = (html) => html.match(/<section class="hero [\s\S]*?<\/section>/)[0];
const seritBolumu = (html) => html.match(/<ul class="serit-ray">[\s\S]*?<\/ul>/)[0];
const seritte = (html, id) => new RegExp(`/calismalar/${id}"`).test(seritBolumu(html));

before(async () => {
  temizle = await izle(pool);
  await vitrin.oku();
  ayarYedek = (await pool.query('SELECT * FROM vitrin_ayarlari WHERE anahtar = ANY($1)', [[vitrin.YUVA_ANAHTARI, ARSIV]])).rows;
  listeYedek = (await pool.query(`SELECT * FROM vitrin_listeleri WHERE ad IN ('hero', 'serit')`)).rows;
  yonetici = await geciciYonetici(pool, ETIKET);
  oturum = await girisYap(yonetici.eposta, yonetici.sifre);
  // yıl 2095+: gerçek veriden hep daha yeni
  p.A = await proje('A', 2095);
  p.B = await proje('B', 2096);
  p.ESKI = await proje('Ortak eski', 2097, { musteri: `${ETIKET} Ortak` });
  p.YENI = await proje('Ortak yeni', 2099, { musteri: `${ETIKET} Ortak` });
  p.C = await proje('C', 2093);
  p.D = await proje('D', 2092);
  p.E = await proje('E', 2091);
  p.FOTOSUZ = await proje('Fotoğrafsız', 2094, { foto: false });
});

beforeEach(sifirla);

after(async () => {
  await sifirla();
  for (const a of ayarYedek) {
    await pool.query('INSERT INTO vitrin_ayarlari (anahtar, deger, guncelleme) VALUES ($1, $2, $3)', [a.anahtar, a.deger, a.guncelleme]);
  }
  for (const s of listeYedek) {
    await pool.query(
      `INSERT INTO vitrin_listeleri (ad, mod, sinir, secili, sabit, tekil, guncelleme) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (ad) DO UPDATE SET mod = $2, sinir = $3, secili = $4, sabit = $5, tekil = $6, guncelleme = $7`,
      [s.ad, s.mod, s.sinir, s.secili, s.sabit, s.tekil, s.guncelleme]);
  }
  await temizle();
  await pool.query('DELETE FROM projeler WHERE musteri LIKE $1', [ETIKET + '%']);
  await yonetici.sil();
  await pool.end();
});

test('yuva seçilince hero ve og o fotoğrafla; boşalınca hazır görsel döner ve iş şeride geri gelir', async () => {
  await vitrin.kaydet('serit', { mod: 'yeni', sinir: 6, tekil: 'on' });
  await kaydet({ etkinlik: p.B });
  let html = await anaSayfa();
  assert.match(heroBolumu(html), new RegExp(`class="aktif" src="/gorsel/${p.B}\\?v=\\d+"`));
  assert.match(html, new RegExp(`<meta property="og:image" content="[^"]*/gorsel/${p.B}\\?v=\\d+">`));
  assert.ok(!seritte(html, p.B), 'açılıştaki iş şeritte yinelenmez');
  assert.ok(seritte(html, p.A), 'seçilmeyen iş şeritte');

  await kaydet({});
  html = await anaSayfa();
  assert.match(heroBolumu(html), /class="aktif" src="\/img\/hero\/fethi\.webp"/);
  assert.match(html, /<meta property="og:image" content="[^"]*\/img\/hero\/fethi\.webp">/);
  assert.ok(seritte(html, p.B));
});

test('şeritten yalnız açılışta görünen iş düşer: aynı müşterinin seçilmeyen işi görünür', async () => {
  await kaydet({ fuar: p.YENI });
  for (const tekil of ['on', '0']) {
    await vitrin.kaydet('serit', { mod: 'yeni', sinir: 8, tekil });
    const { serit } = await vitrin.anasayfa();
    const idler = serit.map((r) => r.id);
    assert.ok(!idler.includes(p.YENI), 'tekil=' + tekil + ': açılıştaki iş yok');
    assert.strictEqual(idler[0], p.ESKI, 'tekil=' + tekil + ': müşterinin diğer işi şeritte');
  }
  // tekil açıkken müşteri yine bir kez
  await kaydet({});
  await vitrin.kaydet('serit', { mod: 'yeni', sinir: 8, tekil: 'on' });
  const idler = (await vitrin.anasayfa()).serit.map((r) => r.id);
  assert.ok(idler.includes(p.YENI) && !idler.includes(p.ESKI));
});

test('göç 012: eski listedeki elle seçim boş yuvalara sırayla taşınır, dolu yuva ezilmez, eski kayıt arşivde kalır', async () => {
  await ayarYaz(vitrin.YUVA_ANAHTARI, JSON.stringify({ stand: { id: p.A, x: 10 } }));
  // fotoğrafsız, silinmiş, yinelenen ve zaten yuvada olan numaralar atlanır; 5 yuvadan fazlası sığmaz
  const secili = [p.B, p.FOTOSUZ, 2147483000, p.B, p.A, p.C, p.D, p.E, p.ESKI];
  await eskiYaz('elle', secili);
  await goc();
  assert.deepStrictEqual((await vitrin.oku()).hero.yuvalar, {
    fuar: { id: p.B, x: 50 }, stand: { id: p.A, x: 10 }, toplanti: { id: p.C, x: 50 }, tanitim: { id: p.D, x: 55 }, etkinlik: { id: p.E, x: 40 },
  });
  assert.strictEqual(await eskiSatir(), undefined, 'okunmayan satır kaldırıldı');
  assert.deepStrictEqual(JSON.parse((await ayar(ARSIV)).deger).secili, secili, 'tam eski liste saklı');

  // her açılışta yeniden çalışır: panelden boşaltılan yuva geri dolmaz
  await kaydet({});
  await goc();
  assert.deepStrictEqual((await vitrin.oku()).hero.yuvalar, {});
});

test('göç 012: otomatik modda yalnız sabitlenenler taşınır; seçimsiz eski satır yuvalara dokunmaz', async () => {
  await eskiYaz('yeni', [p.C], [p.A]);
  await goc();
  assert.deepStrictEqual((await vitrin.oku()).hero.yuvalar, { fuar: { id: p.A, x: 50 } });

  await sifirla();
  await eskiYaz('yeni', []);
  await goc();
  assert.strictEqual(await ayar(vitrin.YUVA_ANAHTARI), undefined);
  assert.strictEqual(await ayar(ARSIV), undefined);
  assert.strictEqual(await eskiSatir(), undefined);
});

test('göç 012: bozuk ya da silinmiş işi gösteren yuva boş sayılır, göç hata vermez', async () => {
  for (const bozuk of ['{', '[1]', 'null', '{"fuar":{"id":2147483000,"x":5}}']) {
    await sifirla();
    await ayarYaz(vitrin.YUVA_ANAHTARI, bozuk);
    await eskiYaz('elle', [p.A]);
    await goc();
    assert.deepStrictEqual((await vitrin.oku()).hero.yuvalar, { fuar: { id: p.A, x: 50 } }, bozuk);
  }
});

test('panel: açılış sekmesi tek form (5 yuva) ve sayfanın hangi sahneyle açıldığını söyler', async () => {
  const html = (await oturum.ajan.get('/yonetim/vitrin?liste=hero').expect(200)).text;
  assert.strictEqual((html.match(/<fieldset class="y-studyo-bolum y-vt-yuva"/g) || []).length, 5);
  assert.doesNotMatch(html, /name="(secili|sabit|mod)"/, 'eski liste arayüzü yok');
  const etkinlik = html.match(/<fieldset [^>]*id="yuva_etkinlik"[\s\S]*?<\/fieldset>/)[0];
  assert.match(etkinlik, /Ana sayfa bu sahneyle açılır\./);
  assert.strictEqual((html.match(/Ana sayfa bu sahneyle açılır\./g) || []).length, 1);
  assert.match(html, /Diğer sahnelerin fotoğrafı ziyaretçi “Ne için\?” düğmesine basınca görünür\./);
});
