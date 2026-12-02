// Performans bulguları P2, P4, P5 regresyon testleri:
// - P2: /gorsel/:id, /saglik, /robots.txt, /sitemap.xml oturum sorgusu atmaz.
// - P4: ana sayfa ve pano yinelenen vitrin/teklif sorgularını paylaşır/birleştirir.
// - P5: yönetim ve önizleme kabuğu yerel /css/yazi.css kullanır, CSP'de Google Fonts yoktur, /vendor 1 yıl immutable.
require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const app = require('../app');
const pool = require('../db/pool');
const { girisYap, geciciYonetici } = require('./yardimci/yonetim');
const izle = require('./kayit-temizle');

const ETIKET = 'TEST-perf-' + Date.now();
let temizle, yonetici, oturum;

async function sorgulariTopla(fn) {
  const s = [];
  const asil = pool.query.bind(pool);
  pool.query = (...a) => { s.push(String(a[0]).replace(/\s+/g, ' ').trim()); return asil(...a); };
  try { return { sonuc: await fn(), sorgular: s }; } finally { pool.query = asil; }
}

before(async () => {
  temizle = await izle(pool);
  yonetici = await geciciYonetici(pool, ETIKET);
  oturum = await girisYap(yonetici.eposta, yonetici.sifre);
});

after(async () => {
  await temizle();
  await yonetici.sil();
  await pool.end();
});

test('P2: /gorsel/:id, /saglik, /robots.txt, /sitemap.xml oturumlu istekte oturumlar tablosuna dokunmaz', async () => {
  const { ajan } = oturum;
  const p = (await pool.query('SELECT id FROM projeler WHERE gorsel IS NOT NULL ORDER BY id LIMIT 1')).rows[0];
  await ajan.get(`/gorsel/${p.id}?boy=kucuk`).expect(200); // bellek önbelleğini ısıt

  const oturumSorgusu = (q) => /oturumlar/i.test(q);
  for (const yol of [`/gorsel/${p.id}?boy=kucuk`, '/saglik', '/robots.txt', '/sitemap.xml']) {
    const { sorgular } = await sorgulariTopla(() => ajan.get(yol).expect(200));
    assert.strictEqual(sorgular.filter(oturumSorgusu).length, 0, `${yol} oturum sorgusu atmamalı`);
  }
  // Önbellekten dönen görsel, sağlık ve robots toplamda 0 DB sorgusu
  const g = await sorgulariTopla(() => ajan.get(`/gorsel/${p.id}?boy=kucuk`).expect(200));
  assert.strictEqual(g.sorgular.length, 0, 'önbellekteki görsel 0 DB sorgusu');
  assert.strictEqual((await sorgulariTopla(() => ajan.get('/saglik').expect(200))).sorgular.length, 0);
  assert.strictEqual((await sorgulariTopla(() => ajan.get('/robots.txt').expect(200))).sorgular.length, 0);
  // Geçersiz görsel kimliği hâlâ 404 döner
  await ajan.get('/gorsel/gecersiz').expect(404);
});

test('P4: ana sayfada vitrin havuz sorgusu yinelenmez; panoda yalnız hero ve tek teklif özet sorgusu çalışır', async () => {
  const havuzDeseni = /FROM projeler WHERE gorsel IS NOT NULL AND musteri <> ''/;
  const ana = await sorgulariTopla(() => request(app).get('/').expect(200));
  assert.ok(ana.sorgular.filter((q) => havuzDeseni.test(q)).length <= 1, 'ana sayfada havuz sorgusu en çok 1 kez');

  const pano = await sorgulariTopla(() => oturum.ajan.get('/yonetim').expect(200));
  assert.ok(pano.sorgular.filter((q) => havuzDeseni.test(q)).length <= 1, 'panoda havuz sorgusu en çok 1 kez');
  assert.strictEqual(
    pano.sorgular.filter((q) => /FROM teklifler\b/.test(q) && /FILTER/.test(q)).length,
    1,
    'pano teklif sayaçları tek FILTER sorgusunda birleştirilmiş',
  );
  assert.strictEqual(
    pano.sorgular.filter((q) => /^SELECT olusturma FROM teklifler ORDER BY/.test(q)).length,
    0,
    'ayrı sonTeklif sorgusu yok',
  );
});

test('P5: yönetim ve önizleme kabuğu yerel yazi.css kullanır, CSP Google Fonts içermez, /vendor 1 yıl immutable', async () => {
  const { ajan } = oturum;
  for (const yol of ['/yonetim/giris', '/yonetim', '/yonetim/onizleme/kabuk/hero']) {
    const istemci = yol === '/yonetim/giris' ? request(app) : ajan;
    const r = await istemci.get(yol).expect(200);
    // _bas.ejs ve önizleme kabuğu adresi içerik özetli verir (lib/varlik.js)
    assert.match(r.text, /<link rel="stylesheet" href="\/css\/yazi\.css\?v=[0-9a-f]{10}">/, yol);
    assert.doesNotMatch(r.text, /fonts\.googleapis\.com|fonts\.gstatic\.com/, yol);
    assert.doesNotMatch(r.headers['content-security-policy'] || '', /fonts\.googleapis\.com|fonts\.gstatic\.com/, yol);
  }
  const ana = await request(app).get('/').expect(200);
  assert.doesNotMatch(ana.headers['content-security-policy'] || '', /fonts\.googleapis\.com|fonts\.gstatic\.com/);

  const v = await request(app).get('/vendor/three-0.160.0/three.module.js').expect(200);
  assert.match(v.headers['cache-control'] || '', /max-age=31536000/);
  assert.match(v.headers['cache-control'] || '', /immutable/);
});

test('O2: routes/site.js artık /gorsel, /saglik, /robots.txt, /sitemap.xml kopyalarını taşımaz (asıl hâlleri app.js\'te)', () => {
  const yollar = require('../routes/site').stack.filter((k) => k.route).map((k) => k.route.path);
  for (const y of ['/gorsel/:id', '/saglik', '/robots.txt', '/sitemap.xml']) assert.ok(!yollar.includes(y), y + ' site.js\'te kaldı');
});
