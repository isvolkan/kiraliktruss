// Gerçek telefon testi düzeltmeleri (planlayıcı ve teklif dışı): sayfa etiketi, iletişim numarası, yatay ekran,
// proje fotoğrafı, 404 sırası, tema düğmesi, #harita, alt bilgi dokunma hedefleri.
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const app = require('../app');
const pool = require('../db/pool');

const oku = (y) => fs.readFileSync(path.join(__dirname, '..', y), 'utf8').replace(/\r\n/g, '\n');

after(async () => {
  await pool.end();
});

test('site mobil: 404 sayfasında bağlantılar telefondan önce gelir', async () => {
  const r = await request(app).get('/olmayan-sayfa');
  assert.strictEqual(r.status, 404);
  const main = r.text.match(/<main[\s\S]*?<\/main>/)[0];
  assert.ok(main.indexOf('class="levha z-alu yonler"') > 0);
  assert.ok(main.indexOf('class="levha z-alu yonler"') < main.indexOf('class="hata-tel"'));
});

test('site mobil: #harita ile gelişte harita açık başlar, seçim kaydedilmez', () => {
  const calistir = (hash) => {
    const sinif = new Set();
    const yazilan = [];
    const bos = () => {};
    const kok = { classList: { add: (c) => sinif.add(c), remove: bos, contains: (c) => sinif.has(c) }, setAttribute: bos };
    const kod = oku('public/js/erken.js').split('// Yükleyici')[0];
    vm.runInNewContext(kod, {
      document: { documentElement: kok }, location: { hash }, window: {},
      localStorage: { getItem: () => null, setItem: (k) => yazilan.push(k) },
    });
    return { acik: sinif.has('harita-acik'), yazilan };
  };
  assert.deepStrictEqual(calistir('#harita'), { acik: true, yazilan: [] });
  assert.strictEqual(calistir('#suzgec').acik, false);
  assert.strictEqual(calistir('').acik, false);
});

test('site mobil: CSS ve etiket betiği kuralları', () => {
  const site = oku('public/css/site.css');
  const sayfa = oku('public/css/sayfa.css');
  const js = oku('public/js/sayfa.js');
  assert.match(sayfa, /\.iletisim-tek \.dev-tel a \{ white-space: nowrap;/);
  assert.match(js, /baslikYukarida && !altGorunur/, 'etiket alt bilgide gizlenir');
  assert.doesNotMatch(js, /ust\.getBoundingClientRect/, 'üst çubuk boyu ölçülmez (WebKit yarışı)');
  assert.match(site, /@media \(orientation: landscape\) and \(max-height: 500px\) \{[^@]*\.hero-baslik \{/);
  assert.match(site, /@media \(min-width: 600px\) \{ \.calisma-foto \{ min-height: 200px; \} \}/);
  assert.doesNotMatch(site, /^\.tema-dugme:hover/m, 'tema düğmesi hover yalnız @media (hover: hover) altında');
  assert.match(site, /\.alt-liste a \{ min-width: 44px; min-height: 44px; \}/);
  assert.doesNotMatch(site, /:has\(input:focus-visible\),/, ':has seçici listesine katılmaz');
});
