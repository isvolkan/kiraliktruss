// Yönetim ↔ site eşitliği: yönetimde yönetilen listeler sitede görünenle aynı kümeyi gösterir.
//  - Planlayıcı kalıpları: /yonetim/planlayici kalıp listesi = /planla kalıp düğmeleri (önceden yönetimde sabit 3, sitede 5 vardı).
//    Kalıp kapat / aç / sıra yönetimden siteye yansır; kapalı kalıp adresten / kayıttan istenirse varsayılan açık kalıba düşer.
//  - Göç 013 (planlayici_ayarlar.kaliplar): tekrar çalıştırmak güvenli, var olan ayarı ezmez, eksik kalıbı sona ekler.
//  - Teklif türleri (formdaki kartlar = Vitrin · Teklif türleri), açılış yuvaları (hero sahneleri = Vitrin · Açılış yuvaları).
// Planlayıcı ayarı testten önce saklanır, sonunda geri yazılır.
require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const app = require('../app');
const pool = require('../db/pool');
const P = require('../lib/planlayici');
const H = require('../public/js/planla-hesap.js');
const vitrin = require('../lib/vitrin');
const { ETKINLIK_TURLERI } = require('../validators');

const GOC_013 = fs.readFileSync(path.join(__dirname, '..', 'db', 'goc', '013-planlayici-kaliplar.sql'), 'utf8');
const TUM = Object.keys(H.KALIPLAR);
let eski = null;
const planlar = [];

before(async () => {
  await require('../db/goc')();
  eski = (await pool.query('SELECT * FROM planlayici_ayarlar WHERE id = 1')).rows[0];
});

after(async () => {
  if (eski) {
    await pool.query(
      `UPDATE planlayici_ayarlar SET acik = $1, profiller = $2, boylar = $3, stok_metretul = $4, metretul_fiyat = $5,
         kurulum_ucreti = $6, para_notu = $7, varsayilan = $8, guncelleme = $9, kaliplar = $10 WHERE id = 1`,
      [eski.acik, JSON.stringify(eski.profiller), JSON.stringify(eski.boylar), eski.stok_metretul, eski.metretul_fiyat,
        eski.kurulum_ucreti, eski.para_notu, eski.varsayilan, eski.guncelleme, JSON.stringify(eski.kaliplar)]);
  }
  if (planlar.length) await pool.query('DELETE FROM planlayici_planlar WHERE id = ANY($1)', [planlar]);
  P.onbellegiTemizle();
  await pool.end();
});

async function kalipYaz(liste) {
  await pool.query('UPDATE planlayici_ayarlar SET kaliplar = $1, acik = true WHERE id = 1', [JSON.stringify(liste)]);
  P.onbellegiTemizle();
}
const kayitliKaliplar = async () => (await pool.query('SELECT kaliplar FROM planlayici_ayarlar WHERE id = 1')).rows[0].kaliplar;
// /planla'daki kalıp düğmeleri, sayfadaki sırayla
const siteKaliplari = (html) => [...html.matchAll(/name="kalip" value="([a-z]+)"/g)].map((m) => m[1]);
// /yonetim/planlayici kalıp satırları: [{ kod, acik }]
const yonetimKaliplari = (html) => [...html.matchAll(/<li class="y-pl-satir y-pl-kalip" data-kalip-satir="([a-z]+)">[\s\S]*?name="kalip_acik" value="\1"( checked)?/g)]
  .map((m) => ({ kod: m[1], acik: !!m[2] }));

async function girisliAjan() {
  const ajan = request.agent(app);
  const giris = await ajan.get('/yonetim/giris');
  const jeton = (html) => html.match(/name="_csrf" value="([0-9a-f]{64})"/)[1];
  await ajan.post('/yonetim/giris').type('form')
    .send({ _csrf: jeton(giris.text), eposta: process.env.ADMIN_EMAIL, sifre: process.env.ADMIN_PASSWORD }).expect(302);
  return { ajan, jeton };
}
// Formun şu anki değerleriyle POST gövdesi (yalnız kalıp alanları değişir)
function govde(a, j, kaliplar) {
  return {
    _csrf: j, acik: 'on', boylar: a.boylar.map(String).join('; '),
    profil_ad: a.profiller.map((p) => p.ad), profil_kesit: a.profiller.map((p) => String(p.kesit)),
    stok: a.stok === null ? '' : String(a.stok), metretul_fiyat: a.metretulFiyat === null ? '' : String(a.metretulFiyat),
    kurulum_ucreti: a.kurulumUcreti === null ? '' : String(a.kurulumUcreti), para_notu: a.paraNotu,
    kalip_kod: kaliplar.map((k) => k.kod), kalip_sira: kaliplar.map((k, i) => String(k.sira ?? i + 1)),
    kalip_acik: kaliplar.filter((k) => k.acik).map((k) => k.kod),
  };
}

// ---------- Göç 013 ----------

test('göç 013: kalıp listesi bütün kalıpları içerir; tekrar çalıştırmak ayarı ezmez, eksik kalıbı sona açık ekler', async () => {
  const ilk = await kayitliKaliplar();
  assert.deepStrictEqual(ilk.map((k) => k.kod).sort(), [...TUM].sort(), 'göçten sonra beş kalıp kayıtlı');

  // Özel ayar: ters sıra, sahne kapalı → iki kez göç → aynen kalır
  const ozel = [...TUM].reverse().map((kod) => ({ kod, acik: kod !== 'sahne' }));
  await kalipYaz(ozel);
  await pool.query(GOC_013);
  await pool.query(GOC_013);
  assert.deepStrictEqual(await kayitliKaliplar(), ozel);

  // Eksik kayıt (eski sürüm / elle silinmiş): kale kapalı kalır, diğerleri sona açık eklenir; yineleme yok
  await kalipYaz([{ kod: 'kale', acik: false }]);
  await pool.query(GOC_013);
  await pool.query(GOC_013);
  const sonra = await kayitliKaliplar();
  assert.deepStrictEqual(sonra[0], { kod: 'kale', acik: false });
  assert.deepStrictEqual(sonra.map((k) => k.kod).sort(), [...TUM].sort());
  assert.ok(sonra.slice(1).every((k) => k.acik));

  // Bozuk değer (dizi değil) dizi olarak yeniden kurulur
  await pool.query(`UPDATE planlayici_ayarlar SET kaliplar = '{"x":1}' WHERE id = 1`);
  await pool.query(GOC_013);
  assert.deepStrictEqual((await kayitliKaliplar()).map((k) => k.kod), ['duz', 'kale', 'cerceve', 'sahne', 'daire']);
});

test('kalipListesi: bilinmeyen / yinelenen kod atılır, eksik kalıp sona açık eklenir, hepsi kapalıysa hepsi açık', () => {
  const l = P.kalipListesi([{ kod: 'daire', acik: false }, { kod: 'yok' }, { kod: 'daire' }, null, 'kale']);
  assert.deepStrictEqual(l.map((k) => k.kod), ['daire', ...TUM.filter((k) => k !== 'daire')]);
  assert.strictEqual(l[0].acik, false);
  assert.strictEqual(l[0].ad, H.KALIPLAR.daire.ad);
  assert.ok(P.kalipListesi(TUM.map((kod) => ({ kod, acik: false }))).every((k) => k.acik));
});

// ---------- Site = yönetim ----------

test('planlayıcı kalıpları: yönetim ve site aynı kalıp kümesini aynı sırayla gösterir (beşi de; daire dahil)', async () => {
  await kalipYaz(TUM.map((kod) => ({ kod, acik: true })));
  const { ajan } = await girisliAjan();
  const y = await ajan.get('/yonetim/planlayici');
  assert.strictEqual(y.status, 200);
  const yonetim = yonetimKaliplari(y.text);
  const site = siteKaliplari((await request(app).get('/planla')).text);
  assert.deepStrictEqual(yonetim.map((k) => k.kod), TUM, 'yönetim bütün kalıpları listeler');
  assert.deepStrictEqual(site, yonetim.filter((k) => k.acik).map((k) => k.kod), 'site = yönetimde açık olanlar, aynı sıra');
  assert.ok(site.includes('daire') && site.includes('sahne'));
  // Önizleme seçicisinde de her kalıp var
  for (const k of TUM) assert.match(y.text, new RegExp(`data-kalip-sec="${k}"`));
});

test('yönetimden kalıp kapat / sırala → /planla\'ya yansır; kapalı kalıp istenirse varsayılana düşer; geri açılır', async () => {
  await kalipYaz(TUM.map((kod) => ({ kod, acik: true })));
  const { ajan, jeton } = await girisliAjan();
  const j = jeton((await ajan.get('/yonetim/planlayici')).text);
  const a = await P.ayarlar({ taze: true });

  // Daire 1. sıraya, sahne ve kale kapalı
  const yeni = [
    { kod: 'duz', acik: true, sira: 2 }, { kod: 'kale', acik: false, sira: 3 }, { kod: 'cerceve', acik: true, sira: 4 },
    { kod: 'sahne', acik: false, sira: 5 }, { kod: 'daire', acik: true, sira: 1 },
  ];
  const r = await ajan.post('/yonetim/planlayici').type('form').send(govde(a, j, yeni));
  assert.strictEqual(r.status, 302);
  assert.deepStrictEqual(await kayitliKaliplar(), [
    { kod: 'daire', acik: true }, { kod: 'duz', acik: true }, { kod: 'kale', acik: false }, { kod: 'cerceve', acik: true }, { kod: 'sahne', acik: false },
  ]);
  const s = await request(app).get('/planla');
  assert.deepStrictEqual(siteKaliplari(s.text), ['daire', 'duz', 'cerceve']);
  assert.match(s.text, /data-varsayilan-kalip="daire"/, 'kale kapalı: varsayılan ilk açık kalıp');
  assert.match(s.text, /name="kalip" value="daire" checked/);
  // Yönetim listesi yine beşini gösterir (kapalılar işaretsiz) ve siteyle tutarlı
  const y = yonetimKaliplari((await ajan.get('/yonetim/planlayici')).text);
  assert.deepStrictEqual(y.map((k) => k.kod), ['daire', 'duz', 'kale', 'cerceve', 'sahne']);
  assert.deepStrictEqual(y.filter((k) => k.acik).map((k) => k.kod), siteKaliplari(s.text));

  // Adresten kapalı kalıp: varsayılana düşer; kayıt da kapalı kalıbı yazmaz
  assert.match((await request(app).get('/planla?kalip=sahne&en=10')).text, /name="kalip" value="daire" checked/);
  const k = await request(app).post('/planla/kaydet').send({ kalip: 'sahne', en: '10', boy: '8', yukseklik: '6', profil: '0' });
  assert.strictEqual(k.status, 201);
  planlar.push(k.body.id);
  assert.strictEqual((await P.planGetir(k.body.id)).kalip, 'daire');
  // Teklif sayfasındaki metretül önayarlarında kapalı kalıp yok
  const t = await request(app).get('/teklif');
  assert.doesNotMatch(t.text, new RegExp(`tkf-onayar-ad">${H.KALIPLAR.sahne.ad}<`));
  assert.match(t.text, new RegExp(`tkf-onayar-ad">${H.KALIPLAR.cerceve.ad}<`));
  // Yönetim önizlemesi kapalı kalıbı da çizer
  const o = await ajan.get('/yonetim/onizleme/kabuk/plan?kalip=sahne');
  assert.strictEqual(o.status, 200);
  assert.match(o.text, new RegExp(H.KALIPLAR.sahne.ad));

  // Hepsini kapatmak reddedilir (422, kayıt değişmez)
  const h = await ajan.post('/yonetim/planlayici').type('form').send(govde(a, j, TUM.map((kod) => ({ kod, acik: false }))));
  assert.strictEqual(h.status, 422);
  assert.match(h.text, /En az bir kalıp sitede açık kalmalı/);
  assert.deepStrictEqual(yonetimKaliplari(h.text).map((x) => x.acik), [false, false, false, false, false], 'hata dönüşünde form gönderildiği gibi');
  assert.strictEqual((await kayitliKaliplar()).filter((x) => x.acik).length, 3);

  // Kalıp alanı olmayan eski form kalıp ayarına dokunmaz
  const eskiForm = govde(a, j, []);
  delete eskiForm.kalip_kod; delete eskiForm.kalip_sira; delete eskiForm.kalip_acik;
  assert.strictEqual((await ajan.post('/yonetim/planlayici').type('form').send(eskiForm)).status, 302);
  assert.strictEqual((await kayitliKaliplar()).filter((x) => x.acik).length, 3);

  // Geri aç: beşi de sitede
  const ac = await ajan.post('/yonetim/planlayici').type('form').send(govde(a, j, TUM.map((kod) => ({ kod, acik: true }))));
  assert.strictEqual(ac.status, 302);
  assert.deepStrictEqual(siteKaliplari((await request(app).get('/planla')).text), TUM);
});

// ---------- Diğer listeler ----------

test('teklif türleri: formdaki kartlar = Vitrin · Teklif türleri (aynı ad, aynı sıra)', async () => {
  assert.deepStrictEqual(vitrin.TEKLIF_TURLERI.map((t) => t.ad), ETKINLIK_TURLERI);
  const { ajan } = await girisliAjan();
  const y = await ajan.get('/yonetim/vitrin?liste=teklif');
  assert.strictEqual(y.status, 200);
  assert.match(y.text, new RegExp(`value="${vitrin.TEKLIF_TURLERI.map((t) => t.k).join(',')}"`));
  const t = await request(app).get('/teklif');
  const kartlar = [...t.text.matchAll(/name="etkinlik_turu" value="([^"]+)"/g)].map((m) => m[1].replace(/&#3[49];/g, "'"));
  assert.deepStrictEqual(kartlar, ETKINLIK_TURLERI);
});

test('açılış yuvaları: ana sayfadaki sahneler = Vitrin · Açılış yuvaları (aynı anahtar, aynı sıra)', async () => {
  const s = await request(app).get('/');
  const sahneler = [...s.text.matchAll(/data-hero-sec="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(sahneler, vitrin.YUVALAR.map((y) => y.k));
  const { ajan } = await girisliAjan();
  const y = await ajan.get('/yonetim/vitrin?liste=hero');
  assert.strictEqual(y.status, 200);
  assert.deepStrictEqual([...y.text.matchAll(/id="yuva_([a-z]+)" data-yuva=/g)].map((m) => m[1]), sahneler);
});
