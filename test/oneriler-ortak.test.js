// Öneri haritasından seçilen ortak (üst bar, düğmeler, başa dön) değişikliklerinin korunması gereken noktaları.
// Veritabanı gerekmez: şablonlar sabit yerel değişkenlerle çizilir, CSS dosyaları okunur.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const ejs = require('ejs');
const firma = require('../config/firma');

const KOK = path.join(__dirname, '..');
const oku = (...p) => fs.readFileSync(path.join(KOK, ...p), 'utf8').replace(/\r\n/g, '\n');
const ciz = (parca, yerel) => ejs.renderFile(path.join(KOK, 'views', 'parca', parca + '.ejs'),
  { yol: '/', baslik: 'Deneme', firma, demo: false, siteUrl: '', planlayiciAcik: true, ...yerel });

test('üst bar: menü kalın ikizi, telefon taklası ve Barlow 700 dosyaları', async () => {
  const bas = await ciz('bas', { yol: '/hakkimizda' });
  assert.match(bas, /<li data-t="Hakkımızda"><a href="\/hakkimizda" aria-current="page">Hakkımızda<\/a><\/li>/);
  // Numara metin olarak bir kez; görsel kopya CSS'ten (data-t) gelir
  const tel = bas.match(/<a class="ust-tel"[\s\S]*?<\/a>/)[0];
  assert.strictEqual(tel.replace(/<[^>]+>/g, '').trim(), firma.telefon);
  assert.match(tel, /class="tel-kayan" data-t="/);
  const yazi = oku('public', 'css', 'yazi.css');
  for (const alt of ['latin', 'latin-ext']) {
    const ad = `barlow-700-${alt}.woff2`;
    assert.ok(yazi.includes(`/fonts/${ad}`), ad + ' yazi.css içinde');
    assert.strictEqual(fs.readFileSync(path.join(KOK, 'public', 'fonts', ad)).subarray(0, 4).toString(), 'wOF2', ad);
    assert.ok(bas.includes(`href="/fonts/${ad}"`), ad + ' önden yüklenir');
  }
});

test('öneri dosyaları her sayfada bağlı; stil dosyası sayfa sonunda (gövdedeki sayfa CSS dosyalarından sonra)', async () => {
  const bas = await ciz('bas');
  assert.match(bas, /<script src="\/js\/oneriler-sayfa\.js" defer><\/script>/);
  const son = await ciz('son');
  assert.match(son, /<link rel="stylesheet" href="\/css\/oneriler-sayfa\.css">\s*<\/body>/);
  assert.doesNotMatch(son, /class="cetvel"/);
});

test('hareket: kaydırmaya bağlı süsler yalnız destek varsa; dolum hover\'ı yalnız fareli cihazda ve yönetim dışında', () => {
  const css = oku('public', 'css', 'site.css');
  // @supports dışında kalsalar desteklemeyen tarayıcıda animasyon anında biter, çizgi hep dolu görünür
  for (const ad of ['ust-ilerle']) {
    const yer = css.indexOf(`animation: ${ad} `);
    assert.ok(yer > 0, ad);
    assert.ok(css.lastIndexOf('@supports (animation-timeline: scroll())', yer) > 0, ad + ' @supports içinde');
  }
  assert.doesNotMatch(css, /cetvel/);
  assert.match(css, /@media \(hover: hover\) \{\n\s*:where\(body:not\(\.yonetim-govde\)\) \.btn-1:hover/);
  assert.match(css, /@media \(hover: none\) \{ \.bag-ok::after \{ transform: none; \} \}/);
});
