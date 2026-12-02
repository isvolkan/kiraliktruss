// Teklif türleri fotoğrafları (Vitrin · Teklif türleri): etkinlik türü başına çalışma seçimi (vitrin_ayarlari: teklif_tur_fotolari).
// Boş yuva bugünkü TUR_FOTO varsayılanına düşer (Düğün / Diğer: truss çizimi). Kayıt CSRF + doğrulama + işlem günlüğü;
// GET /teklif, 422 POST /teklif ve /teklif/tesekkurler seçimi anında kullanır. Test bitince eski hâline döndürür.
require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');

require('../lib/test-koruma').zorunlu();

const app = require('../app');
const pool = require('../db/pool');
const vitrin = require('../lib/vitrin');
const { ETKINLIK_TURLERI } = require('../validators');
const izle = require('./kayit-temizle');
const { girisYap, geciciYonetici } = require('./yardimci/yonetim');

const ETIKET = 'TEST-teklif-tur-' + Date.now();
const PIKSEL = Buffer.from('89504e470d0a1a0a', 'hex');
let temizle, yonetici, oturum, ayarYedek;
const p = {};
let ip = 10;

async function proje(ad, yil, { foto = true, etkinlik = 'Deneme Etkinliği', sehir = 'İzmir' } = {}) {
  const { rows } = await pool.query(
    `INSERT INTO projeler (musteri, etkinlik, sehir, yil, tur, gorsel, gorsel_kucuk, gorsel_tip)
     VALUES ($1, $2, $3, $4, 'fuar', $5, $5, 'image/jpeg') RETURNING id`,
    [`${ETIKET} ${ad}`, etkinlik, sehir, yil, foto ? PIKSEL : null]);
  return rows[0].id;
}
const ayarSatiri = async () => (await pool.query('SELECT * FROM vitrin_ayarlari WHERE anahtar = $1', [vitrin.TEKLIF_TUR_ANAHTARI])).rows[0];
const ayariBosalt = () => pool.query('DELETE FROM vitrin_ayarlari WHERE anahtar = $1', [vitrin.TEKLIF_TUR_ANAHTARI]);
const gunlukSayisi = async () => (await pool.query(
  `SELECT count(*)::int AS n FROM islem_kayitlari WHERE tur = 'vitrin_guncellendi' AND kullanici_id = $1`, [yonetici.id])).rows[0].n;

function govde(secim = {}) {
  const g = { teklif_turleri: vitrin.TEKLIF_TURLERI.map((t) => t.k).join(',') };
  for (const t of vitrin.TEKLIF_TURLERI) {
    if (secim[t.k] !== undefined) g['tur_' + t.k] = String(secim[t.k]);
  }
  return g;
}
function gonder(alanlar, { csrf = true } = {}) {
  const g = new URLSearchParams(csrf ? { _csrf: oturum.jeton } : {});
  for (const [k, v] of Object.entries(alanlar)) for (const x of [].concat(v)) g.append(k, x);
  return oturum.ajan.post('/yonetim/vitrin/teklif').type('form').send(g.toString());
}
function dosemeler(html) {
  return Object.fromEntries(
    [...html.matchAll(/<label class="tkf-tur( tkf-tur-yazili)?"([^>]*)>\s*<input[^>]*value="([^"]+)"/g)]
      .map(([, yazili, nit, tur]) => [tur, { yazili: Boolean(yazili), nit }]));
}

before(async () => {
  temizle = await izle(pool);
  ayarYedek = await ayarSatiri();
  await ayariBosalt();
  yonetici = await geciciYonetici(pool, ETIKET);
  oturum = await girisYap(yonetici.eposta, yonetici.sifre);
  p.A = await proje('A', 2095, { etkinlik: 'Fuar Deneme' });
  p.B = await proje('B', 2096, { etkinlik: 'Düğün Deneme' });
  p.F = await proje('Fotoğrafsız', 2097, { foto: false });
});

after(async () => {
  await ayariBosalt();
  if (ayarYedek) {
    await pool.query('INSERT INTO vitrin_ayarlari (anahtar, deger, guncelleme) VALUES ($1, $2, $3)',
      [ayarYedek.anahtar, ayarYedek.deger, ayarYedek.guncelleme]);
  }
  await pool.query('DELETE FROM teklifler WHERE ad_soyad LIKE $1', [ETIKET + '%']);
  await temizle();
  await pool.query('DELETE FROM projeler WHERE musteri LIKE $1', [ETIKET + '%']);
  await yonetici.sil();
  await pool.end();
});

test('teklif türleri: liste ETKINLIK_TURLERI ile eşleşir; boşken varsayılan fotoğraflar ve çizimler görünür', async () => {
  assert.deepStrictEqual(vitrin.TEKLIF_TURLERI.map((t) => t.ad), ETKINLIK_TURLERI);
  const d = dosemeler((await request(app).get('/teklif').expect(200)).text);
  assert.ok(!d['Fuar standı'].yazili && d['Fuar standı'].nit.includes('data-kunye="Interni, Sırha Fuarı"'));
  assert.ok(!d['Konser / sahne'].yazili && d['Konser / sahne'].nit.includes('data-kunye="Sabah, Yeni Yayın Dönemi"'));
  assert.ok(d['Düğün / özel gün'].yazili && !d['Düğün / özel gün'].nit.includes('data-foto'));
  assert.ok(d['Diğer'].yazili && !d['Diğer'].nit.includes('data-foto'));
});

test('teklif türleri: yönetimde kaydedilen fotoğraf /teklif, 422 POST /teklif ve /teklif/tesekkurler sayfalarında görünür', async () => {
  const once = await gunlukSayisi();
  const r = await gonder(govde({ fuar: p.A, dugun: p.B }));
  assert.strictEqual(r.status, 302);
  assert.strictEqual(r.headers.location, '/yonetim/vitrin?liste=teklif');
  assert.match((await oturum.ajan.get(r.headers.location)).text, /Teklif türleri kaydedildi/);
  assert.deepStrictEqual(JSON.parse((await ayarSatiri()).deger), { fuar: p.A, dugun: p.B });
  assert.strictEqual(await gunlukSayisi(), once + 1);
  const k = (await pool.query('SELECT mesaj FROM islem_kayitlari WHERE kullanici_id = $1 ORDER BY id DESC LIMIT 1', [yonetici.id])).rows[0];
  assert.strictEqual(k.mesaj, `Teklif türleri: 2 türde seçili çalışma (Fuar standı: No. ${p.A}, Düğün / özel gün: No. ${p.B})`);

  // GET /teklif: seçilenler yeni fotoğrafla, boşlar varsayılanla
  const getHtml = (await request(app).get('/teklif').expect(200)).text;
  const d = dosemeler(getHtml);
  assert.ok(!d['Fuar standı'].yazili && d['Fuar standı'].nit.includes(`data-foto="/gorsel/${p.A}?boy=kucuk`));
  assert.ok(d['Fuar standı'].nit.includes(`data-kunye="${ETIKET} A, Fuar Deneme"`));
  assert.ok(!d['Düğün / özel gün'].yazili && d['Düğün / özel gün'].nit.includes(`data-foto="/gorsel/${p.B}?boy=kucuk`));
  assert.ok(!d['Konser / sahne'].yazili && d['Konser / sahne'].nit.includes('data-kunye="Sabah, Yeni Yayın Dönemi"'));
  assert.ok(d['Diğer'].yazili);

  // POST /teklif 422 hata ile yeniden çizildiğinde de aynı fotoğraflar
  const hatali = await request(app).post('/teklif').set('X-Forwarded-For', `198.18.9.${++ip}`)
    .type('form').send({ sehir: 'İzmir', telefon: '123' }).expect(422);
  const d422 = dosemeler(hatali.text);
  assert.ok(d422['Fuar standı'].nit.includes(`data-foto="/gorsel/${p.A}?boy=kucuk`));
  assert.ok(d422['Düğün / özel gün'].nit.includes(`data-foto="/gorsel/${p.B}?boy=kucuk`));

  // Geçerli POST /teklif → /teklif/tesekkurler seçilen fotoğrafı gösterir
  const yarin = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  const ziyaretci = request.agent(app);
  const postOk = await ziyaretci.post('/teklif').set('X-Forwarded-For', `198.18.9.${++ip}`).type('form').send({
    ad_soyad: ETIKET + ' Müşteri', telefon: '0555 111 22 33', eposta: 'ornek@example.com',
    etkinlik_turu: 'Düğün / özel gün', sehir: 'Ankara', tarih: yarin, gun_sayisi: '1', kvkk: 'on',
  });
  assert.strictEqual(postOk.status, 302);
  assert.strictEqual(postOk.headers.location, '/teklif/tesekkurler');
  const tks = (await ziyaretci.get('/teklif/tesekkurler').expect(200)).text;
  assert.match(tks, new RegExp(`src="/gorsel/${p.B}\\?boy=kucuk&amp;v=\\d+"`));
  assert.ok(tks.includes(`İşlerimizden: ${ETIKET} B, Düğün Deneme`));

  // Boşa geri alınca varsayılanlara döner
  assert.strictEqual((await gonder(govde())).status, 302);
  assert.deepStrictEqual(JSON.parse((await ayarSatiri()).deger), {});
  const geri = dosemeler((await request(app).get('/teklif').expect(200)).text);
  assert.ok(geri['Fuar standı'].nit.includes('data-kunye="Interni, Sırha Fuarı"'));
  assert.ok(geri['Düğün / özel gün'].yazili);
});

test('teklif türleri: eksik / bozuk gövde 400, olmayan / fotoğrafsız çalışma 422, CSRF / yetkisiz reddedilir', async () => {
  await gonder(govde({ fuar: p.A }));
  const once = await ayarSatiri(), gunluk = await gunlukSayisi();

  for (const [ad, g] of Object.entries({
    'boş gövde': {},
    'işaretçi yok': { tur_fuar: String(p.B) },
    'dizi alan': { ...govde(), tur_fuar: [String(p.A), String(p.B)] },
    'eski işaretçi (1)': { teklif_turleri: '1' },
    'işaretçi dizi': { teklif_turleri: ['fuar', 'konser'] },
    'metin id': govde({ fuar: 'abc' }),
    'taşan id': govde({ fuar: '99999999999' }),
  })) {
    assert.strictEqual((await gonder(g)).status, 400, ad);
  }

  for (const id of [p.F, 2147483000]) {
    const r = await gonder(govde({ fuar: p.B, konser: id }));
    assert.strictEqual(r.status, 422, 'No. ' + id);
    assert.ok(r.text.includes(`Konser / sahne türündeki çalışma (No. ${id}) bulunamadı ya da fotoğrafı yok.`));
    assert.match(r.text, /href="#tur_konser"/);
    assert.ok(r.text.includes(`name="tur_fuar" value="${p.B}"`), 'geçerli seçim formda korunur');
    assert.ok(!r.text.includes('name="tur_konser"'));
  }

  assert.strictEqual((await gonder(govde({ fuar: p.B }), { csrf: false })).status, 403);
  assert.strictEqual((await request(app).get('/yonetim/vitrin?liste=teklif')).status, 302);
  assert.ok([302, 403].includes((await request(app).post('/yonetim/vitrin/teklif').type('form').send(govde({ fuar: p.B }))).status));
  assert.deepStrictEqual(await ayarSatiri(), once);
  assert.strictEqual(await gunlukSayisi(), gunluk);
});

test('teklif türleri: silinen çalışma ve bozuk JSON varsayılana düşer; yönetim sekmesi doğru çizilir', async () => {
  const gecici = await proje('Silinecek', 2094);
  await gonder(govde({ fuar: gecici }));
  await pool.query('DELETE FROM projeler WHERE id = $1', [gecici]);

  const d = dosemeler((await request(app).get('/teklif').expect(200)).text);
  assert.ok(d['Fuar standı'].nit.includes('data-kunye="Interni, Sırha Fuarı"'));

  const panel = (await oturum.ajan.get('/yonetim/vitrin?liste=teklif').expect(200)).text;
  assert.strictEqual((panel.match(/<h1[\s>]/g) || []).length, 1);
  assert.match(panel, /aria-current="page" title="Teklif türleri">Teklif türleri</);
  assert.match(panel, /action="\/yonetim\/vitrin\/teklif"/);
  assert.strictEqual((panel.match(/data-secici [^>]*data-tek/g) || []).length, ETKINLIK_TURLERI.length);
  assert.match(panel, /Seçili çalışma silinmiş ya da fotoğrafsız/);
  assert.match((await oturum.ajan.get('/yonetim/vitrin').expect(200)).text, /href="\/yonetim\/vitrin\?liste=teklif"/);

  for (const bozuk of ['{', 'null', '"x"', '[1]', '{"fuar":"a"}', '{"fuar":null,"yok":1}']) {
    await pool.query('UPDATE vitrin_ayarlari SET deger = $2 WHERE anahtar = $1', [vitrin.TEKLIF_TUR_ANAHTARI, bozuk]);
    assert.deepStrictEqual(await vitrin.teklifTurOku(), {}, bozuk);
    await request(app).get('/teklif').expect(200);
  }
});

test('teklif türleri: geçerli işaretçi ile gelen öneksiz alan (fuar=999999) yok sayılır, kaydedilmez', async () => {
  const bos = await gonder({ ...govde(), fuar: '999999' });
  assert.strictEqual(bos.status, 302);
  assert.deepStrictEqual(JSON.parse((await ayarSatiri()).deger), {});

  await gonder(govde({ fuar: p.A }));
  const mevcut = await gonder({ ...govde({ fuar: p.A }), fuar: '999999' });
  assert.strictEqual(mevcut.status, 302);
  assert.deepStrictEqual(JSON.parse((await ayarSatiri()).deger), { fuar: p.A });
});
