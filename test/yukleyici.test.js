// Sayfa yükleyici (views/parca/yukleyici.ejs + public/js/erken.js): herkese açık sayfalarda bir kez, gövdenin başında;
// yönetimde yok; satır içi SVG + CSS 3 KB'ın altında; satır içi betik yok (CSP script-src 'self'); JS yoksa gizli;
// hareket azaltmada durgun; geri/ileri (bfcache) dönüşünde kapanır.
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { test, after } = require('node:test');
const assert = require('node:assert');
const ejs = require('ejs');
const request = require('supertest');
const app = require('../app');
const pool = require('../db/pool');

const KOK = path.join(__dirname, '..');
const oku = (d) => fs.readFileSync(path.join(KOK, d), 'utf8');

after(async () => {
  await pool.end();
});

test('yükleyici: site sayfalarında bir kez, <body> açılır açılmaz ve role="status" ile', async () => {
  for (const yol of ['/', '/hakkimizda', '/calismalar', '/iletisim']) {
    const r = await request(app).get(yol);
    assert.strictEqual(r.status, 200, yol);
    assert.strictEqual((r.text.match(/class="yk"/g) || []).length, 1, yol + ' tek yükleyici');
    assert.match(r.text, /<body[^>]*>\s*<style>\.yk\{display:none/, yol + ' gövdenin ilk öğesi, varsayılan gizli');
    assert.match(r.text, /<div class="yk" role="status">/, yol);
    assert.ok(r.text.indexOf('src="/js/erken.js"') < r.text.indexOf('class="yk"'), yol + ' erken.js önce yüklenir');
  }
});

test('yükleyici: satır içi SVG + CSS 3 KB altında, satır içi betik yok, hareket azaltmada durgun', async () => {
  const dosya = path.join(KOK, 'views/parca/yukleyici.ejs');
  const html = await ejs.renderFile(dosya, {});
  assert.ok(Buffer.byteLength(html) < 3072, 'parça ' + Buffer.byteLength(html) + ' bayt');
  assert.doesNotMatch(html, /<script/i, 'CSP: satır içi betik olmamalı');
  assert.match(html, /@media \(prefers-reduced-motion:reduce\)\{[^}]*animation:none/);
  assert.match(html, /\.yk-acik \.yk\{display:flex\}/, 'yalnız JS sınıfı ekleyince görünür');
  assert.match(html, /aria-hidden="true"[^>]*>Kuruluyor|class="yk-t" aria-hidden="true">Kuruluyor/);
  assert.match(html, /class="gizli">Sayfa yükleniyor/);
});

test('yükleyici: erken.js eşik, tavan, bfcache ve kapatma kuralları', () => {
  const js = oku('public/js/erken.js');
  assert.match(js, /ac\(6000\)/, 'en çok 6 sn');
  assert.match(js, /, 300\)/, '300 ms eşiği');
  assert.match(js, /back_forward/, 'geri/ileri gezinmede açılmaz');
  assert.match(js, /pageshow[\s\S]*persisted/, 'bfcache dönüşünde kapanır');
  assert.match(js, /addEventListener\('load'/);
  assert.match(js, /Escape/, 'Esc kapatır');
});

test('yükleyici: yönetim paneline eklenmez', async () => {
  assert.doesNotMatch(oku('views/yonetim/_bas.ejs'), /yukleyici/);
  const html = await ejs.renderFile(path.join(KOK, 'views/yonetim/_bas.ejs'), { baslik: 'X' });
  assert.doesNotMatch(html, /class="yk"/);
});
