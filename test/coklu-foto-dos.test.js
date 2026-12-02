// Veritabanı / görsel kaynaklı DoS korumaları: havuz zaman aşımları, galeri ve plan görüntüsü önbelleği, hız sınırları.
// Geçici çalışma eklediği için seri koşar (ad scripts/test.js SERI desenine uyar). Çalıştırma: node --test test/coklu-foto-dos.test.js
require('dotenv').config();
process.env.CF_IP_GUVEN = 'true'; // testler istemciyi CF-Connecting-IP ile ayırır
process.env.DB_SORGU_ZAMAN_ASIMI_MS = '2000';
delete process.env.DB_BAGLANTI_ZAMAN_ASIMI_MS;
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const path = require('path');
const zlib = require('zlib');
const express = require('express');
const { spawnSync } = require('child_process');

require('../lib/test-koruma').zorunlu();

const app = require('../app');
const pool = require('../db/pool');
const onbellek = require('../lib/gorsel-onbellek');
const sikistir = require('../lib/sikistir');
const kayitIzle = require('./kayit-temizle');
const { girisYap, geciciYonetici } = require('./yardimci/yonetim');

const ETIKET = 'TEST-dos-' + Date.now();
const PLAN = 'dosPlan' + String(Date.now()).slice(-3);
const BAYT = Buffer.from('dos-koruma-test-gorseli');
let projeId, fotoId;

before(async () => {
  await require('../db/goc')();
  projeId = (await pool.query(
    "INSERT INTO projeler (musteri, etkinlik, tur) SELECT $1, '', anahtar FROM turler ORDER BY sira LIMIT 1 RETURNING id",
    [ETIKET])).rows[0].id;
  fotoId = (await pool.query(
    'INSERT INTO proje_fotolar (proje_id, gorsel, gorsel_kucuk) VALUES ($1, $2, $2) RETURNING id', [projeId, BAYT])).rows[0].id;
  await pool.query("INSERT INTO planlayici_planlar (id, kalip, veri, gorsel) VALUES ($1, 'duz', '{}', $2)", [PLAN, BAYT]);
});

after(async () => {
  await pool.query('DELETE FROM projeler WHERE id = $1', [projeId]);
  await pool.query('DELETE FROM planlayici_planlar WHERE id = $1', [PLAN]);
  await pool.query('DELETE FROM teklifler WHERE ad_soyad = $1', [ETIKET]); // bağlı planlar CASCADE
  await pool.end();
});

// Verilen tabloya giden sorgu sayısı
async function say(tablo, is) {
  const asil = pool.query;
  let n = 0;
  pool.query = function (q, ...a) { if (String(q.text || q).includes(tablo)) n++; return asil.call(this, q, ...a); };
  try { await is(); } finally { pool.query = asil; }
  return n;
}

test('havuz: bağlantı ve sorgu zaman aşımı ayarlı; uzun sorgu sunucuda kesilir', async () => {
  assert.strictEqual(pool.options.connectionTimeoutMillis, 10000);
  assert.strictEqual(pool.options.query_timeout, 7000);
  assert.strictEqual((await pool.query('SHOW statement_timeout')).rows[0].statement_timeout, '2s');
  await assert.rejects(pool.query('SELECT pg_sleep(4)'), { code: '57014' });
});

test('galeri fotoğrafı: eşzamanlı ve sorgu dizeli istekler ile 304 tek veritabanı okumasından sunulur', async () => {
  onbellek.temizle();
  const adres = `/gorsel/foto/${fotoId}`;
  const n = await say('proje_fotolar', async () => {
    await Promise.all([1, 2, 3, 4, 5].map((i) => request(app).get(`${adres}?r=${i}`).expect(200)));
    const r = await request(app).get(adres + '?baska=' + Math.random()).expect(200);
    await request(app).get(adres + '?x=1').set('If-None-Match', r.headers.etag).expect(304);
  });
  assert.strictEqual(n, 1);
});

test('galeri: yalnız veritabanına giden istekler sınırlanır; önbellekteki fotoğraf serbest', async () => {
  onbellek.temizle();
  process.env.GALERI_ISKA_SINIRI = '3';
  const al = (id) => request(app).get('/gorsel/foto/' + id).set('CF-Connecting-IP', '10.77.0.1');
  try {
    await al(fotoId).expect(200);
    await al(2147483001).expect(302);
    await al(2147483002).expect(302);
    const r = await al(2147483003);
    assert.strictEqual(r.status, 429);
    assert.ok(Number(r.headers['retry-after']) >= 1);
    await al(fotoId).expect(200);
  } finally { delete process.env.GALERI_ISKA_SINIRI; }
});

test('plan görüntüsü: önbellekten sunulur (sorgu dizesi atlatamaz), temizlik silince atılır', async () => {
  onbellek.temizle();
  const adres = `/planla/plan/${PLAN}.png`;
  const n = await say('SELECT gorsel FROM planlayici_planlar', async () => {
    await request(app).get(adres).expect(200);
    await request(app).get(adres + '?r=1').expect(200);
    await request(app).get(adres + '?r=2').expect(200);
  });
  assert.strictEqual(n, 1);
  await pool.query("UPDATE planlayici_planlar SET olusturma = now() - interval '10 days' WHERE id = $1", [PLAN]);
  await require('../lib/planlayici').eskiPlanlariTemizle();
  await request(app).get(adres).expect(404);
});

test('plan görüntüsü: istemci başına hız sınırı', async () => {
  process.env.PLAN_GORSEL_SINIRI = '3';
  const al = () => request(app).get('/planla/plan/yokyokyoky.png').set('CF-Connecting-IP', '10.77.0.2');
  try {
    for (let i = 0; i < 3; i++) assert.strictEqual((await al()).status, 404);
    const r = await al();
    assert.strictEqual(r.status, 429);
    assert.ok(Number(r.headers['retry-after']) >= 1);
  } finally { delete process.env.PLAN_GORSEL_SINIRI; }
});

test('havuzlu (-pooler) adreste oturum SET\'i uygulanmaz; istemci sorgu zaman aşımı kalır', () => {
  const ayar = (url) => {
    const r = spawnSync(process.execPath, ['-e',
      "const p=require('./db/pool');console.log(JSON.stringify([typeof p.options.onConnect,p.options.query_timeout]))"],
    { cwd: path.join(__dirname, '..'), env: { ...process.env, DATABASE_URL: url, DATABASE_SSL: 'false' }, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.trim().split('\n').pop());
  };
  assert.deepStrictEqual(ayar('postgres://u:s@ep-deneme-pooler.eu.ornek.invalid/db'), ['undefined', 7000]);
  assert.deepStrictEqual(ayar('postgres://u:s-pooler@ep-deneme.eu.ornek.invalid/db'), ['function', 7000]);
});

test('göç: zaman aşımsız ayrı istemcide çalışır; kilidi sorgu sınırlarından uzun bekleyebilir', async () => {
  const kilit = await pool.connect();
  const asil = pool.query;
  let havuzdanGoc = 0;
  let is;
  try {
    await kilit.query('BEGIN');
    await kilit.query("SELECT pg_advisory_xact_lock(hashtext('kiraliktruss:goc'))");
    pool.query = function (q, ...a) { if (String(q.text || q).includes('pg_advisory_xact_lock')) havuzdanGoc++; return asil.call(this, q, ...a); };
    let bitti = false;
    is = require('../db/goc')().then(() => { bitti = true; return null; }, (e) => { bitti = true; return e; });
    await new Promise((ok) => setTimeout(ok, 7500)); // statement_timeout (2 sn) ve query_timeout (7 sn) aşılır
    assert.strictEqual(bitti, false, 'göç kilidi beklerken kesilmemeli');
  } finally {
    await kilit.query('ROLLBACK').catch(() => {});
    kilit.release();
    pool.query = asil;
  }
  assert.strictEqual(await is, null);
  assert.strictEqual(havuzdanGoc, 0);
});

test('HEAD isteğinde sıkıştırma yapılmaz', async () => {
  const asil = [zlib.brotliCompress, zlib.gzip];
  let n = 0;
  zlib.brotliCompress = (...a) => { n++; return asil[0](...a); };
  zlib.gzip = (...a) => { n++; return asil[1](...a); };
  try {
    const deneme = express();
    deneme.use(sikistir.dinamik);
    deneme.get('/', (req, res) => res.send('<p>truss</p>'.repeat(300)));
    for (const kod of ['br', 'gzip']) {
      const r = await request(deneme).head('/').set('Accept-Encoding', kod).expect(200);
      assert.strictEqual(r.headers['content-encoding'], undefined);
    }
    assert.strictEqual(n, 0);
  } finally { [zlib.brotliCompress, zlib.gzip] = asil; }
});

test('sıkıştırma sürerken gelen hata ikinci yanıt göndermez; yanıt verilmemişse hata işleyiciye gider', async () => {
  const govde = '<p>truss</p>'.repeat(300);
  let ikinci = 0;
  const deneme = express();
  deneme.use(sikistir.dinamik);
  deneme.get('/sonra', (req, res) => { res.send(govde); throw new Error('TEST: yanıttan sonra'); });
  deneme.get('/once', () => { throw new Error('TEST: yanıttan önce'); });
  deneme.use(sikistir.hataKoruma);
  deneme.use((err, req, res, next) => { ikinci++; res.status(500).send('hata'); });
  const r = await request(deneme).get('/sonra').set('Accept-Encoding', 'gzip').expect(200);
  assert.strictEqual(r.text, govde);
  assert.strictEqual(ikinci, 0);
  await request(deneme).get('/once').expect(500);
  assert.strictEqual(ikinci, 1);
  const kat = app.router.stack.map((k) => k.handle);
  assert.ok(kat.indexOf(sikistir.hataKoruma) >= 0 && kat.indexOf(sikistir.hataKoruma) < kat.indexOf(require('../lib/hata')));
});

test('teklif saklama temizliği ve panelden silme plan görüntüsünü önbellekten atar', async () => {
  const temizlik = require('../lib/temizlik');
  const planEkle = async (id, eski) => {
    const t = (await pool.query(
      `INSERT INTO teklifler (ad_soyad, telefon, eposta, etkinlik_turu, sehir, tarih, kvkk_onay, olusturma)
       VALUES ($1, '05550000000', 'a@ornek.invalid', 'Fuar', 'Deneme', now(), true, now() - $2::interval) RETURNING id`,
      [ETIKET, eski])).rows[0].id;
    await pool.query("INSERT INTO planlayici_planlar (id, kalip, veri, gorsel, teklif_id) VALUES ($1, 'duz', '{}', $2, $3)", [id, BAYT, t]);
    onbellek.temizle();
    await request(app).get(`/planla/plan/${id}.png`).expect(200);
    assert.ok(onbellek.varMi('p' + id, false));
    return t;
  };

  const eskiPlan = 'dosEski' + String(Date.now()).slice(-3);
  await planEkle(eskiPlan, '3 years');
  assert.ok(await temizlik.eskiTeklifleriSil() >= 1);
  assert.ok(!onbellek.varMi('p' + eskiPlan, false));
  await request(app).get(`/planla/plan/${eskiPlan}.png`).expect(404);

  const silPlan = 'dosSilx' + String(Date.now()).slice(-3);
  const teklifId = await planEkle(silPlan, '0 seconds');
  const gunlukTemizle = await kayitIzle(pool);
  const gecici = await geciciYonetici(pool, ETIKET);
  try {
    const { ajan, jeton } = await girisYap(gecici.eposta, gecici.sifre);
    await ajan.post(`/yonetim/teklifler/${teklifId}/sil`).type('form').send({ _csrf: jeton }).expect(302);
    assert.ok(!onbellek.varMi('p' + silPlan, false));
    await request(app).get(`/planla/plan/${silPlan}.png`).expect(404);
  } finally {
    await gunlukTemizle();
    await gecici.sil();
  }
});
