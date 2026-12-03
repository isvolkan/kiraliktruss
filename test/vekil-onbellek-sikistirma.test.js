// Vekil, önbellek ve sıkıştırma testleri:
// 1) TRUST_PROXY doğrulaması (0–5 tam sayı; geçersiz değerde 1'e düşer + tek satır uyarı)
// 2) vitrin-imza bellek içi kısa TTL önbelleği + eşzamanlı çağrıları tek sorguda birleştirme + kaydet() anında güncelleme
// 3) Dinamik HTTP sıkıştırmanın asenkron çalışması (senkron zlib çağrılmaz; başlıklar, ETag, Vary, 304, HEAD korunur)
require('dotenv').config();
const { test, after } = require('node:test');
const assert = require('node:assert');
const http = require('http');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');
const express = require('express');
const request = require('supertest');
const app = require('../app');
const pool = require('../db/pool');
const istemciIp = require('../lib/istemci-ip');
const imza = require('../lib/vitrin-imza');
const sikistir = require('../lib/sikistir');

const KOK = path.join(__dirname, '..');

after(() => pool.end());

// ---------- 1: TRUST_PROXY ----------

test('TRUST_PROXY: 0–5 arası tam sayıları kabul eder; tanımsız/boş uyarısız 1 döner; geçersiz değer 1\'e düşer ve tek satır uyarır', () => {
  const uyarilar = [];
  const uyar = (m) => uyarilar.push(m);

  assert.strictEqual(istemciIp.vekilSayisi(undefined, uyar), 1);
  assert.strictEqual(istemciIp.vekilSayisi('', uyar), 1);
  assert.strictEqual(istemciIp.vekilSayisi('0', uyar), 0);
  assert.strictEqual(istemciIp.vekilSayisi('1', uyar), 1);
  assert.strictEqual(istemciIp.vekilSayisi(' 3 ', uyar), 3);
  assert.strictEqual(istemciIp.vekilSayisi('5', uyar), 5);
  assert.strictEqual(uyarilar.length, 0, 'geçerli ve boş değerler uyarı üretmez');

  for (const kotu of ['true', 'false', 'loopback', 'abc', '-1', '6', '100', '1.5', '1e2', '   ', '1\nsatir2']) {
    uyarilar.length = 0;
    assert.strictEqual(istemciIp.vekilSayisi(kotu, uyar), 1, `geçersiz değer varsayılana düşer: ${JSON.stringify(kotu)}`);
    assert.strictEqual(uyarilar.length, 1, `tek uyarı: ${JSON.stringify(kotu)}`);
    assert.ok(!uyarilar[0].includes('\n'), `uyarı tek satır olmalı: ${JSON.stringify(kotu)}`);
  }
});

test('TRUST_PROXY: uygulama açılışında geçersiz değer 1\'e düşer ve tek satır uyarı yazar; geçerli değer (0, 2) uygulanır', () => {
  const calistir = (trustProxy) => {
    const env = { ...process.env, NODE_ENV: 'development', SESSION_SECRET: 'test-anahtar' };
    if (trustProxy === undefined) delete env.TRUST_PROXY;
    else env.TRUST_PROXY = trustProxy;
    return spawnSync(process.execPath, ['-e', "const a = require('./app'); console.log('TP=' + JSON.stringify(a.get('trust proxy')));"], {
      cwd: KOK, encoding: 'utf8', timeout: 20000, env,
    });
  };

  for (const kotu of ['true', 'bozuk-deger', '99', '-2']) {
    const r = calistir(kotu);
    assert.strictEqual(r.status, 0, `${kotu}: uygulama çökmeden başlar (${r.stderr})`);
    assert.match(r.stdout, /TP=1\b/, `${kotu}: trust proxy 1'e düşer`);
    const satirlar = r.stderr.split(/\r?\n/).filter((s) => /TRUST_PROXY/.test(s));
    assert.strictEqual(satirlar.length, 1, `${kotu}: başlangıçta tek satır uyarı`);
  }

  for (const gecerli of ['0', '2']) {
    const r = calistir(gecerli);
    assert.strictEqual(r.status, 0, `${gecerli}: başlar`);
    assert.match(r.stdout, new RegExp(`TP=${gecerli}\\b`));
    assert.doesNotMatch(r.stderr, /TRUST_PROXY/, `${gecerli}: uyarı yok`);
  }
});

// ---------- 2: vitrin-imza önbelleği ve eşzamanlı birleştirme ----------

test('vitrin-imza: eşzamanlı ve ardışık oku() çağrıları tek DB sorgusunda birleşir; kaydet() anında günceller; TTL dolunca yenilenir', async () => {
  const asilSorgu = pool.query.bind(pool);
  const asilTtl = imza.ONBELLEK.ttlMs;
  let dbDeger = 'tek';
  let okumaSayisi = 0;

  pool.query = async (sql, params) => {
    const metin = String(sql);
    if (/SELECT deger FROM vitrin_ayarlari/.test(metin)) {
      okumaSayisi++;
      await new Promise((ok) => setTimeout(ok, 25)); // eşzamanlı çağrılar uçuşta çakışsın
      return { rows: [{ deger: dbDeger }] };
    }
    if (/INSERT INTO vitrin_ayarlari/.test(metin)) {
      dbDeger = params[1];
      return { rows: [] };
    }
    return asilSorgu(sql, params);
  };

  try {
    imza.onbellekTemizle();
    // 10 eşzamanlı çağrı → yalnız 1 DB sorgusu
    const eszamanli = await Promise.all(Array.from({ length: 10 }, () => imza.oku()));
    assert.deepStrictEqual(eszamanli, Array(10).fill('tek'));
    assert.strictEqual(okumaSayisi, 1, '10 eşzamanlı çağrı tek sorguda birleşti');

    // TTL içinde ardışık çağrılar → ek sorgu yok
    assert.strictEqual(await imza.oku(), 'tek');
    assert.strictEqual(await imza.oku(), 'tek');
    assert.strictEqual(okumaSayisi, 1, 'önbellek hit: ek DB sorgusu yok');

    // kaydet() önbelleği anında günceller
    assert.strictEqual(await imza.kaydet('harf'), 'harf');
    assert.strictEqual(await imza.oku(), 'harf');
    assert.strictEqual(okumaSayisi, 1, 'kaydet() sonrası SELECT atmadan yeni değer döner');

    // TTL dolunca DB'den tazelenir
    imza.ONBELLEK.ttlMs = 20;
    imza.onbellekTemizle();
    dbDeger = 'tek';
    assert.strictEqual(await imza.oku(), 'tek');
    assert.strictEqual(okumaSayisi, 2);
    await new Promise((ok) => setTimeout(ok, 35));
    dbDeger = 'harf';
    assert.strictEqual(await imza.oku(), 'harf');
    assert.strictEqual(okumaSayisi, 3, 'TTL dolunca yeni sorgu atılır');

    // Hata durumunda varsayılan döner ama önbelleği zehirlemez
    imza.ONBELLEK.ttlMs = asilTtl;
    imza.onbellekTemizle();
    let hataVer = true;
    pool.query = async (sql, params) => {
      if (/SELECT deger FROM vitrin_ayarlari/.test(String(sql))) {
        okumaSayisi++;
        if (hataVer) throw new Error('gecici db hatasi');
        return { rows: [{ deger: 'tek' }] };
      }
      return asilSorgu(sql, params);
    };
    assert.strictEqual(await imza.oku(), 'harf', 'hata → varsayılan');
    hataVer = false;
    assert.strictEqual(await imza.oku(), 'tek', 'hata önbelleklenmedi; sonraki istek gerçek değeri okudu');
  } finally {
    pool.query = asilSorgu;
    imza.ONBELLEK.ttlMs = asilTtl;
    imza.onbellekTemizle();
  }
});

test('app ara katmanı: ardışık GET / 404 isteklerinde vitrin_ayarlari en çok 1 kez sorgulanır', async () => {
  const asilSorgu = pool.query.bind(pool);
  let imzaSorgusu = 0;
  pool.query = (...args) => {
    if (/FROM vitrin_ayarlari\b/.test(String(args[0]))) imzaSorgusu++;
    return asilSorgu(...args);
  };
  try {
    imza.onbellekTemizle();
    await Promise.all([
      request(app).get('/kvkk').expect(200),
      request(app).get('/olmayan-sayfa-onbellek-test').expect(404),
      request(app).get('/kvkk').expect(200),
    ]);
    await request(app).get('/olmayan-sayfa-onbellek-test-2').expect(404);
    assert.strictEqual(imzaSorgusu, 1, '4 istekte yalnız 1 vitrin_ayarlari sorgusu');
  } finally {
    pool.query = asilSorgu;
    imza.onbellekTemizle();
  }
});

// ---------- 3: asenkron dinamik sıkıştırma ----------

test('dinamik sıkıştırma: senkron zlib çağırmaz; br ve gzip çıktısı, başlıklar, ETag, Vary, 304 ve HEAD doğru çalışır', async () => {
  const deneme = express();
  deneme.use(sikistir.dinamik);
  const uzunHtml = '<!doctype html><html><body>' + '<p>Kiralık truss sahne sistemleri.</p>'.repeat(120) + '</body></html>';
  const uzunJson = { veri: 'truss-test-'.repeat(200) };
  deneme.get('/html', (req, res) => res.send(uzunHtml));
  deneme.get('/json', (req, res) => res.json(uzunJson));
  deneme.get('/kucuk', (req, res) => res.send('<p>kısa</p>'));
  deneme.get('/dokunma', (req, res) => { res.set('Cache-Control', 'no-store, no-transform'); res.send(uzunHtml); });

  const sunucu = await new Promise((ok) => { const s = deneme.listen(0, '127.0.0.1', () => ok(s)); });
  const istek = (metot, yol, basliklar = {}) => new Promise((ok, ret) => {
    const req = http.request({ host: '127.0.0.1', port: sunucu.address().port, method: metot, path: yol, headers: basliklar }, (r) => {
      const p = [];
      r.on('data', (c) => p.push(c));
      r.on('end', () => ok({ status: r.statusCode, headers: r.headers, body: Buffer.concat(p) }));
    });
    req.on('error', ret);
    req.end();
  });

  const asilBrSync = zlib.brotliCompressSync;
  const asilGzSync = zlib.gzipSync;
  zlib.brotliCompressSync = () => { throw new Error('brotliCompressSync çağrılmamalı'); };
  zlib.gzipSync = () => { throw new Error('gzipSync çağrılmamalı'); };

  try {
    // Brotli HTML
    const br = await istek('GET', '/html', { 'Accept-Encoding': 'br, gzip' });
    assert.strictEqual(br.status, 200);
    assert.strictEqual(br.headers['content-encoding'], 'br');
    assert.match(br.headers.vary, /Accept-Encoding/);
    assert.match(br.headers['content-type'], /text\/html; charset=utf-8/i);
    assert.strictEqual(zlib.brotliDecompressSync(br.body).toString('utf8'), uzunHtml);

    // Gzip HTML
    const gz = await istek('GET', '/html', { 'Accept-Encoding': 'gzip' });
    assert.strictEqual(gz.status, 200);
    assert.strictEqual(gz.headers['content-encoding'], 'gzip');
    assert.match(gz.headers.vary, /Accept-Encoding/);
    assert.strictEqual(zlib.gunzipSync(gz.body).toString('utf8'), uzunHtml);

    // Sıkıştırmasız HTML + ayrı ETag
    const duz = await istek('GET', '/html', { 'Accept-Encoding': 'identity' });
    assert.strictEqual(duz.headers['content-encoding'], undefined);
    assert.strictEqual(duz.body.toString('utf8'), uzunHtml);
    assert.ok(br.headers.etag && gz.headers.etag && duz.headers.etag);
    assert.notStrictEqual(br.headers.etag, duz.headers.etag, 'br ve sıkıştırmasız ayrı ETag');
    assert.notStrictEqual(br.headers.etag, gz.headers.etag, 'br ve gzip ayrı ETag');

    // 304 Not Modified
    const onbellekli = await istek('GET', '/html', { 'Accept-Encoding': 'br', 'If-None-Match': br.headers.etag });
    assert.strictEqual(onbellekli.status, 304);
    assert.strictEqual(onbellekli.body.length, 0);

    // HEAD: sıkıştırma yapılmaz, gövde boş
    const bas = await istek('HEAD', '/html', { 'Accept-Encoding': 'br' });
    assert.strictEqual(bas.status, 200);
    assert.strictEqual(bas.headers['content-encoding'], undefined);
    assert.match(bas.headers.vary, /Accept-Encoding/);
    assert.strictEqual(bas.body.length, 0);

    // JSON sıkıştırma
    const j = await istek('GET', '/json', { 'Accept-Encoding': 'br' });
    assert.strictEqual(j.headers['content-encoding'], 'br');
    assert.deepStrictEqual(JSON.parse(zlib.brotliDecompressSync(j.body).toString('utf8')), uzunJson);

    // Küçük yanıt ve no-transform sıkıştırılmaz
    const kucuk = await istek('GET', '/kucuk', { 'Accept-Encoding': 'br' });
    assert.strictEqual(kucuk.headers['content-encoding'], undefined);
    const dokunma = await istek('GET', '/dokunma', { 'Accept-Encoding': 'br' });
    assert.strictEqual(dokunma.headers['content-encoding'], undefined);
  } finally {
    zlib.brotliCompressSync = asilBrSync;
    zlib.gzipSync = asilGzSync;
    await new Promise((ok) => sunucu.close(ok));
  }
});
