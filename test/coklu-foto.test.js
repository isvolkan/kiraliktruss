// [coklu-foto] Çalışma galerisi: çoklu yükleme, galeri fotoğrafını silme, kapak seçme, /gorsel/foto/:id ve çalışma sayfasının galerisi.
// Eski (galerisiz) çalışma sayfası değişmez. Çalıştırma: node --test test/coklu-foto.test.js (yerel veritabanı açık olmalı)
require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const pool = require('../db/pool');
const kayitIzle = require('./kayit-temizle');
const { app, girisYap } = require('./yardimci/yonetim');

const ETIKET = 'TEST-coklufoto-' + Date.now();
const KLASOR = path.join(__dirname, '..', 'veri', 'eski-gorseller');
const [F1, F2, F3] = fs.readdirSync(KLASOR).filter((d) => d.endsWith('.jpg')).slice(0, 3).map((d) => path.join(KLASOR, d));
let kayitTemizle = async () => {};
let oturum;

before(async () => {
  // Göç 011 (tekrar çalıştırmak güvenli): npm test açılışta zaten uygular; tek dosya çalıştırılınca da tablo olsun
  await pool.query("SELECT pg_advisory_xact_lock(hashtext('kiraliktruss:goc'));\n"
    + fs.readFileSync(path.join(__dirname, '..', 'db', 'goc', '011-proje-fotolar.sql'), 'utf8'));
  kayitTemizle = await kayitIzle(pool);
  oturum = await girisYap();
});

after(async () => {
  await kayitTemizle();
  await pool.query('DELETE FROM projeler WHERE musteri LIKE $1', [ETIKET + '%']); // galeri satırları CASCADE ile düşer
  await pool.end();
});

const projeBul = async (musteri) => (await pool.query('SELECT id FROM projeler WHERE musteri = $1', [musteri])).rows[0];
const galeri = async (id) => (await pool.query('SELECT id, sira, octet_length(gorsel) AS boy FROM proje_fotolar WHERE proje_id = $1 ORDER BY sira, id', [id])).rows;

test('galerisiz (eski) çalışma sayfası eskisi gibi: tek fotoğraf ışık kutusu, galeri yok', async () => {
  const { ajan, jeton } = oturum;
  const musteri = ETIKET + ' Eski';
  await ajan.post('/yonetim/projeler').field('_csrf', jeton).field('musteri', musteri).field('tur', 'fuar').attach('gorsel', F1).expect(302);
  const { id } = await projeBul(musteri);
  assert.strictEqual((await galeri(id)).length, 0);
  const r = await request(app).get('/calismalar/' + id).expect(200);
  assert.match(r.text, /data-foto-ac>/);
  assert.doesNotMatch(r.text, /galeri-serit|data-galeri-kutu|galeri\.js/);
});

test('yeni çalışmaya 3 fotoğraf: kapak + 2 galeri; sayfada galeri, /gorsel/foto/:id sunar; biri silinir, kapak değişir', async () => {
  const { ajan, jeton } = oturum;
  const musteri = ETIKET + ' Galeri';
  const ekle = await ajan.post('/yonetim/projeler').field('_csrf', jeton).field('musteri', musteri).field('tur', 'fuar')
    .attach('gorsel', F1).attach('fotolar', F2).attach('fotolar', F3);
  assert.strictEqual(ekle.status, 302);
  const { id } = await projeBul(musteri);
  const g = await galeri(id);
  assert.strictEqual(g.length, 2);
  assert.deepStrictEqual(g.map((f) => f.sira), [1, 2]);

  // Çalışma sayfası: 3 küçük resim (kapak + 2), ışık kutusu, galeri betiği; kapak bağlantısı galeriyi açar
  const sayfa = await request(app).get('/calismalar/' + id).expect(200);
  assert.match(sayfa.text, /class="galeri-serit"/);
  assert.strictEqual((sayfa.text.match(/<li><a href="[^"]+" data-galeri-ac="\d"/g) || []).length, 3);
  assert.match(sayfa.text, /data-galeri-kutu/);
  assert.match(sayfa.text, /\/js\/galeri\.js/);
  assert.match(sayfa.text, /\/css\/galeri\.css/);
  assert.match(sayfa.text, new RegExp(`href="/gorsel/foto/${g[0].id}" data-galeri-ac="1"`));
  assert.match(sayfa.text, new RegExp(`data-src="/gorsel/foto/${g[1].id}"`));
  assert.match(sayfa.text, /<span data-galeri-no>1<\/span> \/ 3/);
  assert.doesNotMatch(sayfa.text, /data-foto-ac>/);

  // Fotoğraf ucu: WebP, bir gün önbellek, ETag ile 304; küçük boy ayrı; olmayan kimlik yer tutucuya
  const tam = await request(app).get('/gorsel/foto/' + g[0].id).buffer(true).parse((res, cb) => {
    const p = []; res.on('data', (c) => p.push(c)); res.on('end', () => cb(null, Buffer.concat(p)));
  }).expect(200);
  assert.strictEqual(tam.headers['content-type'], 'image/webp');
  assert.match(tam.headers['cache-control'], /max-age=86400/);
  assert.doesNotMatch(tam.headers['cache-control'], /immutable/); // fotoğraf silinebilir: kısa önbellek, 304'ten önce var mı bakılır
  assert.strictEqual(tam.body.subarray(8, 12).toString('latin1'), 'WEBP');
  await request(app).get('/gorsel/foto/' + g[0].id).set('If-None-Match', tam.headers.etag).expect(304);
  const kucuk = await request(app).get(`/gorsel/foto/${g[0].id}?boy=kucuk`).expect(200);
  assert.notStrictEqual(kucuk.headers.etag, tam.headers.etag);
  const yok = await request(app).get('/gorsel/foto/2147483000').expect(302);
  assert.strictEqual(yok.headers.location, '/img/gorsel-yok.svg');

  // Düzenleme sayfası: mevcut fotoğraflar, her galeri fotoğrafı için Kapak yap / Sil formu
  const duzen = await ajan.get(`/yonetim/projeler/${id}/duzenle`).expect(200);
  assert.match(duzen.text, /Mevcut fotoğraflar \(3\)/);
  for (const f of g) {
    assert.match(duzen.text, new RegExp(`id="foto-sil-${f.id}"[^>]*action="/yonetim/projeler/${id}/fotolar/${f.id}/sil"`));
    assert.match(duzen.text, new RegExp(`form="foto-kapak-${f.id}"`));
  }
  assert.match(duzen.text, /name="fotolar" multiple/);

  // Başka çalışmanın kimliğiyle silinemez
  const baska = await projeBul(ETIKET + ' Eski');
  await ajan.post(`/yonetim/projeler/${baska.id}/fotolar/${g[0].id}/sil`).type('form').send({ _csrf: jeton }).expect(302);
  assert.strictEqual((await galeri(id)).length, 2);
  // CSRF jetonu yoksa 403
  await ajan.post(`/yonetim/projeler/${id}/fotolar/${g[0].id}/sil`).type('form').send({}).expect(403);

  // Sil: galeri 1 fotoğrafa iner, düzenleme sayfasına döner
  const sil = await ajan.post(`/yonetim/projeler/${id}/fotolar/${g[0].id}/sil`).type('form').send({ _csrf: jeton }).expect(302);
  assert.strictEqual(sil.headers.location, `/yonetim/projeler/${id}/duzenle`);
  const kalan = await galeri(id);
  assert.deepStrictEqual(kalan.map((f) => f.id), [g[1].id]);
  const sayfa2 = await request(app).get('/calismalar/' + id).expect(200);
  assert.strictEqual((sayfa2.text.match(/<li><a href="[^"]+" data-galeri-ac="\d"/g) || []).length, 2);
  assert.doesNotMatch(sayfa2.text, new RegExp(`/gorsel/foto/${g[0].id}"`));

  // Kapak yap: galeri fotoğrafı kapağa geçer, eski kapak galeriye iner (aynı sırada, yeni satır); sürüm (guncelleme) ilerler
  const once = (await pool.query('SELECT md5(gorsel) AS kapak, guncelleme FROM projeler WHERE id = $1', [id])).rows[0];
  const secilen = (await pool.query('SELECT md5(gorsel) AS m FROM proje_fotolar WHERE id = $1', [kalan[0].id])).rows[0].m;
  await ajan.post(`/yonetim/projeler/${id}/fotolar/${kalan[0].id}/kapak`).type('form').send({ _csrf: jeton }).expect(302);
  const sonra = (await pool.query('SELECT md5(gorsel) AS kapak, guncelleme FROM projeler WHERE id = $1', [id])).rows[0];
  assert.strictEqual(sonra.kapak, secilen);
  assert.ok(sonra.guncelleme > once.guncelleme);
  const yeniGaleri = (await pool.query('SELECT id, sira, md5(gorsel) AS m FROM proje_fotolar WHERE proje_id = $1', [id])).rows;
  assert.strictEqual(yeniGaleri.length, 1);
  assert.strictEqual(yeniGaleri[0].m, once.kapak);
  assert.strictEqual(yeniGaleri[0].sira, kalan[0].sira);
  assert.notStrictEqual(yeniGaleri[0].id, kalan[0].id); // galeri satırı baytları değişmez: yeni kimlik

  // Düzenlemede galeriye fotoğraf eklenir (sona); alanlar korunur
  await ajan.post('/yonetim/projeler/' + id).field('_csrf', jeton).field('musteri', musteri).field('tur', 'fuar')
    .attach('fotolar', F2).expect(302);
  const son = await galeri(id);
  assert.strictEqual(son.length, 2);
  assert.ok(son[1].sira > son[0].sira);
});

test('kapak seçilmezse ilk galeri fotoğrafı kapak olur', async () => {
  const { ajan, jeton } = oturum;
  const musteri = ETIKET + ' Kapaksiz';
  await ajan.post('/yonetim/projeler').field('_csrf', jeton).field('musteri', musteri).field('tur', 'fuar')
    .attach('fotolar', F1).attach('fotolar', F2).expect(302);
  const { id } = await projeBul(musteri);
  const p = (await pool.query('SELECT gorsel IS NOT NULL AS var, gorsel_kucuk IS NOT NULL AS kucuk FROM projeler WHERE id = $1', [id])).rows[0];
  assert.deepStrictEqual(p, { var: true, kucuk: true });
  assert.strictEqual((await galeri(id)).length, 1);
});

test('doğrulama: fotoğraf olmayan dosya, 20 sınırı; hata varsa hiçbir şey eklenmez', async () => {
  const { ajan, jeton } = oturum;
  const musteri = ETIKET + ' Hatali';
  const sahte = await ajan.post('/yonetim/projeler').field('_csrf', jeton).field('musteri', musteri).field('tur', 'fuar')
    .attach('gorsel', F1).attach('fotolar', F2)
    .attach('fotolar', Buffer.from('Bu bir metin dosyası, fotoğraf değil.'), { filename: 'tatil.jpg', contentType: 'image/jpeg' });
  assert.strictEqual(sahte.status, 422);
  assert.match(sahte.text, /tatil\.jpg: yalnız JPEG, PNG ya da WebP/);
  assert.strictEqual(await projeBul(musteri), undefined);

  const tur = await ajan.post('/yonetim/projeler').field('_csrf', jeton).field('musteri', musteri).field('tur', 'fuar')
    .attach('gorsel', F1).attach('fotolar', Buffer.from('merhaba'), { filename: 'not.txt', contentType: 'text/plain' });
  assert.strictEqual(tur.status, 422);
  assert.strictEqual(await projeBul(musteri), undefined);

  let istek = ajan.post('/yonetim/projeler').field('_csrf', jeton).field('musteri', musteri).field('tur', 'fuar');
  for (let i = 0; i < 21; i++) istek = istek.attach('fotolar', Buffer.from([0xff, 0xd8, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0]), { filename: `f${i}.jpg`, contentType: 'image/jpeg' });
  const cok = await istek;
  assert.strictEqual(cok.status, 422);
  assert.match(cok.text, /en fazla 20 fotoğraf/);
  assert.strictEqual(await projeBul(musteri), undefined);
});

test('galeri uçları girişsiz kullanılamaz (CSRF 403 / girişe yönlenir)', async () => {
  const r = await request(app).post('/yonetim/projeler/1/fotolar/1/sil').type('form').send({});
  assert.strictEqual(r.status, 403);
  const k = await request(app).post('/yonetim/projeler/1/fotolar/1/kapak').type('form').send({ _csrf: 'a'.repeat(64) });
  assert.ok([302, 403].includes(k.status));
  if (k.status === 302) assert.strictEqual(k.headers.location, '/yonetim/giris');
});
