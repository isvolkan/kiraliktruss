// Ziyaretçi tarafı güvenlik denetimi regresyon testleri:
// A) /gorsel/:id farklı/yanlış ?v ile önbelleği ıskalamaz (DB okumaz) ve immutable almaz; gerçek ?v immutable kalır.
// B) Permissions-Policy başlığı camera=(), microphone=(), geolocation=() olarak döner.
require('dotenv').config();
const { test, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const app = require('../app');
const pool = require('../db/pool');
const onbellek = require('../lib/gorsel-onbellek');

after(() => pool.end());

async function sorguSay(fn) {
  const orijinal = pool.query;
  let n = 0;
  pool.query = function (...a) { n++; return orijinal.apply(this, a); };
  try { await fn(); } finally { pool.query = orijinal; }
  return n;
}

async function fotografliProje() {
  return (await pool.query(
    'SELECT id, floor(extract(epoch FROM guncelleme) * 1000)::bigint AS v FROM projeler WHERE gorsel IS NOT NULL ORDER BY id LIMIT 1',
  )).rows[0];
}

test('A: /gorsel/:id farklı v ile ikinci kez DB\'ye gitmez ve yanlış v immutable almaz', async () => {
  const p = await fotografliProje();
  const taban = `/gorsel/${p.id}?boy=kucuk`;
  onbellek.sil(p.id);

  // İlk istek gerçek sürümle: 1 yıllık immutable
  const gercek = await request(app).get(`${taban}&v=${p.v}`).expect(200);
  assert.strictEqual(gercek.headers['cache-control'], 'public, max-age=31536000, immutable');

  // Farklı / yanlış v değerleri: DB sorgusu 0, gövde aynı, immutable YOK
  let yanlis1, yanlis2;
  const dbSayisi = await sorguSay(async () => {
    yanlis1 = await request(app).get(`${taban}&v=1111111111111`).expect(200);
    yanlis2 = await request(app).get(`${taban}&v=2222222222222`).expect(200);
  });
  assert.strictEqual(dbSayisi, 0, 'farklı v ile bellek önbelleği ıskalanmamalı');
  for (const r of [yanlis1, yanlis2]) {
    assert.deepStrictEqual(r.body, gercek.body);
    assert.doesNotMatch(r.headers['cache-control'] || '', /immutable/);
    assert.strictEqual(r.headers['cache-control'], 'public, max-age=60');
  }

  // Önbellek boşken doğrudan yanlış v: ilk istekte de immutable almaz, ikincide DB'ye gitmez
  onbellek.sil(p.id);
  const bosYanlis = await request(app).get(`${taban}&v=3333333333333`).expect(200);
  assert.doesNotMatch(bosYanlis.headers['cache-control'] || '', /immutable/);
  assert.strictEqual(bosYanlis.headers['cache-control'], 'public, max-age=60');

  let tekrarGercek;
  const dbTekrar = await sorguSay(async () => {
    await request(app).get(`${taban}&v=4444444444444`).expect(200);
    tekrarGercek = await request(app).get(`${taban}&v=${p.v}`).expect(200);
  });
  assert.strictEqual(dbTekrar, 0, 'yanlış v sonrası farklı v ve gerçek v DB\'ye gitmemeli');
  assert.strictEqual(tekrarGercek.headers['cache-control'], 'public, max-age=31536000, immutable');
  await request(app).get(`${taban}&v=${p.v}`).set('If-None-Match', tekrarGercek.headers.etag).expect(304);
  assert.strictEqual((await request(app).get(taban).expect(200)).headers['cache-control'], 'no-cache');
});

test('B: Permissions-Policy başlığı ana sayfa, alt sayfa ve görsel yanıtlarında mevcut', async () => {
  const p = await fotografliProje();
  for (const yol of ['/', '/iletisim', `/gorsel/${p.id}?boy=kucuk`]) {
    const r = await request(app).get(yol).expect(200);
    assert.strictEqual(r.headers['permissions-policy'], 'camera=(), microphone=(), geolocation=()', yol);
  }
});
