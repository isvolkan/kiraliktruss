// Yükleme sınırı aşılınca (21+ galeri fotoğrafı, >3 MB dosya): metin alanları korunur, hata DOĞRU alanın altında çıkar;
// dosya alanları formun sonunda; galeri fotoğrafı önbelleği kısa ve silinen fotoğraf 304 ile kalmaz; süresi dolan içe aktarma
// taslakları temizlenir. Çalıştırma: node --test test/yukleme-sinir.test.js (yerel veritabanı açık olmalı)
require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const pool = require('../db/pool');
const kayitIzle = require('./kayit-temizle');
const temizlik = require('../lib/temizlik');
const projeFoto = require('../lib/proje-foto');
const { app, girisYap } = require('./yardimci/yonetim');

const ETIKET = 'TEST-yuklemesinir-' + Date.now();
const KLASOR = path.join(__dirname, '..', 'veri', 'eski-gorseller');
const [F1, F2] = fs.readdirSync(KLASOR).filter((d) => d.endsWith('.jpg')).slice(0, 2).map((d) => path.join(KLASOR, d));
const KUCUK = Buffer.from([0xff, 0xd8, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const BUYUK = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(3 * 1024 * 1024 + 10)]);
let kayitTemizle = async () => {};
let oturum;

before(async () => {
  await pool.query("SELECT pg_advisory_xact_lock(hashtext('kiraliktruss:goc'));\n"
    + fs.readFileSync(path.join(__dirname, '..', 'db', 'goc', '011-proje-fotolar.sql'), 'utf8'));
  kayitTemizle = await kayitIzle(pool);
  oturum = await girisYap();
});
after(async () => {
  await kayitTemizle();
  await pool.query('DELETE FROM projeler WHERE musteri LIKE $1', [ETIKET + '%']);
  await pool.end();
});

const alanHatasi = (html, ad) => new RegExp(`<p class="alan-hata" id="${ad}-hata">`).test(html);

test('form: dosya alanları metin alanlarından SONRA gelir (multer sınırı metni kesmesin)', async () => {
  const { ajan } = oturum;
  const r = await ajan.get('/yonetim/projeler/yeni').expect(200);
  const i = (s) => r.text.indexOf(s);
  assert.ok(i('name="_csrf"') < i('name="musteri"'));
  assert.ok(i('name="aciklama"') < i('name="gorsel"'), 'gorsel metin alanlarından sonra');
  assert.ok(i('name="aciklama"') < i('name="fotolar"'), 'fotolar metin alanlarından sonra');
  assert.match(r.text, /name="fotolar"[^>]*data-yukle-en-cok="20"/);
  assert.match(r.text, /name="gorsel"[^>]*data-yukle-boy="3145728"/);
});

test('21 galeri fotoğrafı: 422, girilen metin korunur, hata fotolar alanının altında', async () => {
  const { ajan, jeton } = oturum;
  let istek = ajan.post('/yonetim/projeler').field('_csrf', jeton).field('musteri', ETIKET + ' Çok').field('etkinlik', 'Korunan etkinlik')
    .field('tur', 'fuar').field('aciklama', 'Korunan açıklama').attach('gorsel', F1);
  for (let i = 0; i < 21; i++) istek = istek.attach('fotolar', KUCUK, { filename: `f${i}.jpg`, contentType: 'image/jpeg' });
  const r = await istek;
  assert.strictEqual(r.status, 422);
  assert.match(r.text, new RegExp(`name="musteri" value="${ETIKET} Çok"`));
  assert.match(r.text, /value="Korunan etkinlik"/);
  assert.match(r.text, /Korunan açıklama<\/textarea>/);
  assert.ok(alanHatasi(r.text, 'fotolar'));
  assert.ok(!alanHatasi(r.text, 'gorsel'));
  assert.match(r.text, /en fazla 20 fotoğraf/);
});

test('3 MB üstü kapak: hata gorsel altında; 3 MB üstü galeri dosyası: hata fotolar altında; metin korunur', async () => {
  const { ajan, jeton } = oturum;
  const kapak = await ajan.post('/yonetim/projeler').field('_csrf', jeton).field('musteri', ETIKET + ' Kapak').field('tur', 'fuar')
    .field('aciklama', 'Metin kalsın').attach('gorsel', BUYUK, { filename: 'b.jpg', contentType: 'image/jpeg' });
  assert.strictEqual(kapak.status, 422);
  assert.match(kapak.text, new RegExp(`name="musteri" value="${ETIKET} Kapak"`));
  assert.ok(alanHatasi(kapak.text, 'gorsel'));
  assert.ok(!alanHatasi(kapak.text, 'fotolar'));
  const galeri = await ajan.post('/yonetim/projeler').field('_csrf', jeton).field('musteri', ETIKET + ' Galeri').field('tur', 'fuar')
    .field('aciklama', 'Metin kalsın').attach('gorsel', F1).attach('fotolar', BUYUK, { filename: 'b.jpg', contentType: 'image/jpeg' });
  assert.strictEqual(galeri.status, 422);
  assert.match(galeri.text, new RegExp(`name="musteri" value="${ETIKET} Galeri"`));
  assert.ok(alanHatasi(galeri.text, 'fotolar'));
  assert.ok(!alanHatasi(galeri.text, 'gorsel'));
});

test('içe aktar: 3 MB üstü CSV iletisi CSV\'yi söyler; istemci ön uyarı nitelikleri var', async () => {
  const { ajan, jeton } = oturum;
  const s = await ajan.get('/yonetim/iceaktar').expect(200);
  assert.match(s.text, /name="fotolar"[^>]*data-yukle-en-cok="30"/);
  assert.match(s.text, /yonetim-calisma\.js/);
  const r = await ajan.post('/yonetim/iceaktar').field('_csrf', jeton).attach('csv', BUYUK, { filename: 'b.csv', contentType: 'text/csv' });
  assert.strictEqual(r.status, 422);
  assert.match(r.text, /CSV dosyası en fazla 1 MB/); // gerçek sınır lib/iceaktar.js CSV_EN_BUYUK
});

test('galeri fotoğrafı önbelleği: kısa, immutable yok; silinen fotoğraf ETag ile 304 almaz', async () => {
  const { ajan, jeton } = oturum;
  const musteri = ETIKET + ' Onbellek';
  await ajan.post('/yonetim/projeler').field('_csrf', jeton).field('musteri', musteri).field('tur', 'fuar')
    .attach('gorsel', F1).attach('fotolar', F2).expect(302);
  const id = (await pool.query('SELECT id FROM projeler WHERE musteri = $1', [musteri])).rows[0].id;
  const fid = (await pool.query('SELECT id FROM proje_fotolar WHERE proje_id = $1', [id])).rows[0].id;
  const ilk = await request(app).get('/gorsel/foto/' + fid).expect(200);
  assert.match(ilk.headers['cache-control'], /max-age=86400/);
  assert.doesNotMatch(ilk.headers['cache-control'], /immutable/);
  await request(app).get('/gorsel/foto/' + fid).set('If-None-Match', ilk.headers.etag).expect(304);
  await ajan.post(`/yonetim/projeler/${id}/fotolar/${fid}/sil`).type('form').send({ _csrf: jeton }).expect(302);
  const sonra = await request(app).get('/gorsel/foto/' + fid).set('If-None-Match', ilk.headers.etag);
  assert.strictEqual(sonra.status, 302);
  assert.strictEqual(sonra.headers.location, '/img/gorsel-yok.svg');
});

test('proje-foto: kullanılmayan url() yok; süresi dolan içe aktarma taslağı temizlikte silinir', async () => {
  assert.strictEqual(projeFoto.url, undefined);
  const kid = (await pool.query('SELECT id FROM kullanicilar ORDER BY id LIMIT 1')).rows[0].id;
  const eski = 'e'.repeat(32);
  const yeni = 'f'.repeat(32);
  await pool.query('DELETE FROM iceaktar_taslak WHERE belirtec = ANY($1)', [[eski, yeni]]);
  await pool.query("INSERT INTO iceaktar_taslak (belirtec, kullanici_id, satirlar, olusturma) VALUES ($1, $2, '[]', now() - interval '3 hours')", [eski, kid]);
  await pool.query("INSERT INTO iceaktar_taslak (belirtec, kullanici_id, satirlar) VALUES ($1, $2, '[]')", [yeni, kid]);
  try {
    const sonuc = await temizlik.calistir();
    assert.ok(sonuc.taslak >= 1);
    const kalan = (await pool.query('SELECT belirtec FROM iceaktar_taslak WHERE belirtec = ANY($1)', [[eski, yeni]])).rows.map((r) => r.belirtec);
    assert.deepStrictEqual(kalan, [yeni]);
  } finally {
    await pool.query('DELETE FROM iceaktar_taslak WHERE belirtec = ANY($1)', [[eski, yeni]]);
  }
});
