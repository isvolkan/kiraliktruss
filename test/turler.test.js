// Çalışma türleri (turler tablosu, db/goc/007-turler.sql, routes/yonetim-tur.js, lib/turler.js) ve süzgeç önizlemesi
// (/calismalar?onizleme=1|2, lib/calismalar-onizleme.js).
// Siteyi herkes için değiştirir (geçici tür + çalışma): scripts/test.js bu dosyayı diğerlerinden sonra tek başına çalıştırır.
require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { Client } = require('pg');
const request = require('supertest');
const pool = require('../db/pool');
const kayitIzle = require('./kayit-temizle');
const { app, girisYap } = require('./yardimci/yonetim');
const turler = require('../lib/turler');
const onizleme = require('../lib/calismalar-onizleme');
const { projeKurallari } = require('../validators');
const { validationResult } = require('express-validator');

const KOK = path.join(__dirname, '..');
const DAMGA = Date.now();
const ETIKET = 'TEST-tur-' + DAMGA;
const FOTO = path.join(KOK, 'veri', 'eski-gorseller', '1543314354_ari-makina-foteg-2013.jpg');
let kayitTemizle = async () => {};

before(async () => { kayitTemizle = await kayitIzle(pool); });
after(async () => {
  await kayitTemizle();
  await pool.query('DELETE FROM projeler WHERE musteri LIKE $1', [ETIKET + '%']);
  await pool.query(`DELETE FROM turler WHERE anahtar LIKE $1`, ['test-tur-' + DAMGA + '%']);
  turler.temizle();
  await pool.end();
});

let ortak;
async function yonetici() { if (!ortak) ortak = await girisYap(); return ortak; }

// ---------- Yardımcılar (saf) ----------

test('tür anahtarı: Türkçe harfler dönüştürülür, işaretler tireye, baş/son tire yok', () => {
  assert.strictEqual(turler.anahtarUret('Konser'), 'konser');
  assert.strictEqual(turler.anahtarUret('Düğün & Nişan'), 'dugun-nisan');
  assert.strictEqual(turler.anahtarUret('  İç Mekân / Sahne  '), 'ic-mekan-sahne');
  assert.strictEqual(turler.anahtarUret('ŞIK GÖSTERİ çağrı'), 'sik-gosteri-cagri');
  assert.strictEqual(turler.anahtarUret('&&'), '');
  assert.ok(turler.anahtarUret('a'.repeat(80)).length <= 40);
  assert.strictEqual(turler.adBul({ konser: 'Konser' }, 'konser'), 'Konser');
  assert.strictEqual(turler.adBul({}, 'ic-mekan'), 'İc mekan', 'tabloda yoksa güvenli varsayılan: anahtardan ad');
  assert.strictEqual(turler.adBul(null, 'constructor'), 'Constructor');
});

// ---------- Göç ----------

// Yerel sunucuda geçici veritabanı: ESKİ şema (CHECK kısıtlı) + bir proje → göç iki kez → tablo, FK, veri korunur.
// Ayrıca boş veritabanında schema.sql + göç iki kez → aynı son durum.
test('göç 007-turler: eski şemada iki kez çalışır; CHECK kalkar, FOREIGN KEY gelir, proje verisi korunur; yeni kurulum da aynı', async () => {
  const adres = new URL(process.env.DATABASE_URL);
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(adres.hostname)) return;
  const bakim = new URL(adres); bakim.pathname = '/postgres';
  const c = new Client({ connectionString: bakim.toString() });
  await c.connect();
  const adlar = ['kiraliktruss_tur_eski_' + DAMGA, 'kiraliktruss_tur_yeni_' + DAMGA];
  for (const ad of adlar) await c.query(`CREATE DATABASE ${ad}`);
  const gocCalistir = (url) => {
    const g = spawnSync(process.execPath, ['-e', "require('./db/goc')().then(()=>require('./db/pool').end())"],
      { cwd: KOK, env: { ...process.env, DATABASE_URL: url, DATABASE_SSL: 'false' }, encoding: 'utf8' });
    assert.strictEqual(g.status, 0, 'göç başarısız:\n' + g.stdout + g.stderr);
  };
  const durum = async (t) => ({
    turler: (await t.query('SELECT anahtar, ad FROM turler ORDER BY sira')).rows.map((r) => r.anahtar + ':' + r.ad),
    check: (await t.query(`SELECT count(*)::int AS n FROM pg_constraint WHERE conrelid = 'projeler'::regclass AND contype = 'c'
                           AND pg_get_constraintdef(oid) ILIKE '%tur%'`)).rows[0].n,
    fk: (await t.query(`SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conrelid = 'projeler'::regclass AND contype = 'f'`)).rows.map((r) => r.d),
  });
  try {
    // 1) Eski şema + veri
    const eski = new URL(adres); eski.pathname = '/' + adlar[0];
    let t = new Client({ connectionString: eski.toString() });
    await t.connect();
    await t.query(fs.readFileSync(path.join(__dirname, 'fixtures', 'eski-schema.sql'), 'utf8'));
    await t.query(`INSERT INTO projeler (musteri, etkinlik, tur, yil) VALUES ('Eski Firma', 'Eski Toplantı', 'kurumsal', 2015), ('Eski Fuar', 'F', 'fuar', 2016)`);
    assert.strictEqual((await durum(t).catch(() => null)), null, 'deneme turler tablosu olmadan başlamalı');
    await t.end();
    gocCalistir(eski.toString());
    gocCalistir(eski.toString()); // ikinci kez: hata yok, değişiklik yok
    t = new Client({ connectionString: eski.toString() });
    await t.connect();
    const d = await durum(t);
    assert.deepStrictEqual(d.turler, ['fuar:Fuar', 'etkinlik:Etkinlik', 'kurumsal:Kurumsal']);
    assert.strictEqual(d.check, 0, 'tur CHECK kısıtı kalktı');
    assert.deepStrictEqual(d.fk, ['FOREIGN KEY (tur) REFERENCES turler(anahtar) ON UPDATE CASCADE ON DELETE RESTRICT']);
    assert.deepStrictEqual((await t.query('SELECT musteri, tur, yil FROM projeler ORDER BY id')).rows,
      [{ musteri: 'Eski Firma', tur: 'kurumsal', yil: 2015 }, { musteri: 'Eski Fuar', tur: 'fuar', yil: 2016 }], 'veri korunur');
    // Yeni tür eklenebilir, bilinmeyen tür FK ile reddedilir, projesi olan tür silinemez, anahtar değişince proje izler
    await t.query(`INSERT INTO turler (anahtar, ad) VALUES ('konser', 'Konser')`);
    await t.query(`UPDATE projeler SET tur = 'konser' WHERE musteri = 'Eski Fuar'`);
    await assert.rejects(t.query(`UPDATE projeler SET tur = 'uydurma' WHERE musteri = 'Eski Fuar'`), /foreign key/i);
    await assert.rejects(t.query(`DELETE FROM turler WHERE anahtar = 'konser'`), /foreign key/i);
    await t.query(`UPDATE turler SET anahtar = 'konser-sahne' WHERE anahtar = 'konser'`);
    assert.strictEqual((await t.query(`SELECT tur FROM projeler WHERE musteri = 'Eski Fuar'`)).rows[0].tur, 'konser-sahne', 'ON UPDATE CASCADE');
    // Silinen tür göç yeniden çalışınca geri gelmez (tohum yalnız boş tabloya)
    await t.query(`DELETE FROM turler WHERE anahtar = 'etkinlik'`);
    await t.end();
    gocCalistir(eski.toString());
    t = new Client({ connectionString: eski.toString() });
    await t.connect();
    assert.deepStrictEqual((await durum(t)).turler, ['fuar:Fuar', 'kurumsal:Kurumsal', 'konser-sahne:Konser']);
    await t.end();

    // 2) Boş veritabanı: schema.sql (iki kez) + göç (iki kez)
    const yeni = new URL(adres); yeni.pathname = '/' + adlar[1];
    t = new Client({ connectionString: yeni.toString() });
    await t.connect();
    const sema = fs.readFileSync(path.join(KOK, 'db', 'schema.sql'), 'utf8');
    await t.query(sema);
    await t.query(sema);
    await t.end();
    gocCalistir(yeni.toString());
    gocCalistir(yeni.toString());
    t = new Client({ connectionString: yeni.toString() });
    await t.connect();
    const y = await durum(t);
    assert.deepStrictEqual(y.turler, ['fuar:Fuar', 'etkinlik:Etkinlik', 'kurumsal:Kurumsal']);
    assert.strictEqual(y.check, 0);
    assert.strictEqual(y.fk.length, 1, 'tek yabancı anahtar (schema.sql ve göç ikisini birden eklemez)');
    await t.end();
  } finally {
    for (const ad of adlar) await c.query(`DROP DATABASE IF EXISTS ${ad} WITH (FORCE)`);
    await c.end();
  }
});

test('göç: geliştirme veritabanında tablo ve yabancı anahtar yerinde; her projenin türü tabloda', async () => {
  await require('../db/goc')(); // bir kez daha: tekrar çalıştırmak güvenli
  const yetim = await pool.query('SELECT count(*)::int AS n FROM projeler p WHERE NOT EXISTS (SELECT 1 FROM turler t WHERE t.anahtar = p.tur)');
  assert.strictEqual(yetim.rows[0].n, 0);
  const fk = await pool.query(`SELECT 1 FROM pg_constraint WHERE conrelid = 'projeler'::regclass AND contype = 'f' AND confrelid = 'turler'::regclass`);
  assert.strictEqual(fk.rowCount, 1);
});

// ---------- Doğrulayıcı ----------

async function dogrula(govde) {
  const req = { body: { musteri: 'Deneme Firma', ...govde } };
  for (const k of projeKurallari) await k.run(req);
  return validationResult(req).array().map((h) => h.path);
}

test('doğrulayıcı: proje türü veritabanındaki türlerden; bilinmeyen / dizi / boş tür reddedilir', async () => {
  turler.temizle();
  assert.deepStrictEqual(await dogrula({ tur: 'fuar' }), []);
  assert.deepStrictEqual(await dogrula({ tur: 'kurumsal' }), []);
  assert.deepStrictEqual(await dogrula({ tur: 'uydurma' }), ['tur']);
  assert.deepStrictEqual(await dogrula({ tur: '' }), ['tur']);
  assert.deepStrictEqual(await dogrula({ tur: ['fuar'] }), ['tur']);
  assert.deepStrictEqual(await dogrula({ tur: 'constructor' }), ['tur']);
  assert.deepStrictEqual(await dogrula({}), ['tur']);
});

// ---------- Yönetim: tür CRUD ----------

test('yönetim → Türler: giriş ister, CSRF ister', async () => {
  const r = await request(app).get('/yonetim/turler');
  assert.strictEqual(r.status, 302);
  assert.match(r.headers.location, /\/yonetim\/giris/);
  const { ajan } = await yonetici();
  const yok = await ajan.post('/yonetim/turler').type('form').send({ ad: ETIKET });
  assert.strictEqual(yok.status, 403);
  assert.strictEqual((await pool.query('SELECT 1 FROM turler WHERE lower(ad) = lower($1)', [ETIKET])).rowCount, 0);
});

test('yönetim → Türler: ekle, forma ve süzgece gelir, yeniden adlandır, projesi varken silinemez, sonra silinir', async () => {
  const { ajan, jeton } = await yonetici();
  const ad = `Test Tür ${DAMGA} Düğün & Nişan`;
  const anahtar = `test-tur-${DAMGA}-dugun-nisan`;

  // Ekle → anahtar addan üretilir; günlüğe yazılır
  await ajan.post('/yonetim/turler').type('form').send({ _csrf: jeton, ad }).expect(302);
  const satir = (await pool.query('SELECT anahtar, ad, sira FROM turler WHERE anahtar = $1', [anahtar])).rows[0];
  assert.ok(satir, 'tür eklendi');
  assert.strictEqual(satir.ad, ad);
  const sayfa = await ajan.get('/yonetim/turler').expect(200);
  assert.match(sayfa.text, /türü eklendi/);
  assert.match(sayfa.text, new RegExp(`\\?tur=${anahtar}`));
  assert.ok((await pool.query(`SELECT 1 FROM islem_kayitlari WHERE tur = 'tur_eklendi' AND mesaj LIKE $1`, ['%' + anahtar + '%'])).rowCount);

  // Aynı ad (büyük/küçük harf farklı) ve kısa / boş ad reddedilir
  const ayni = await ajan.post('/yonetim/turler').type('form').send({ _csrf: jeton, ad: ad.toUpperCase() });
  assert.strictEqual(ayni.status, 422);
  assert.match(ayni.text, /zaten var/);
  const kisa = await ajan.post('/yonetim/turler').type('form').send({ _csrf: jeton, ad: ' x ' });
  assert.strictEqual(kisa.status, 422);
  assert.match(kisa.text, /2–40 karakter/);
  const isaret = await ajan.post('/yonetim/turler').type('form').send({ _csrf: jeton, ad: '&& //' });
  assert.strictEqual(isaret.status, 422);
  assert.match(isaret.text, /en az bir harf/);

  // Çalışma formu: tür seçeneği veritabanından, yıl bu yıl dolu
  const form = await ajan.get('/yonetim/projeler/yeni').expect(200);
  assert.match(form.text, new RegExp(`name="tur" value="${anahtar}"`));
  assert.match(form.text, /name="tur" value="fuar" checked/);
  assert.match(form.text, new RegExp(`id="yil" name="yil"[^>]*value="${new Date().getFullYear()}"`));

  // Yeni türle çalışma eklenir → sitedeki süzgeçte adıyla görünür, çalışma sayfasının künyesinde de
  await ajan.post('/yonetim/projeler').field('_csrf', jeton).field('musteri', ETIKET + ' Firma').field('etkinlik', 'Tür Deneme')
    .field('yil', '2026').field('tur', anahtar).attach('gorsel', FOTO).expect(302);
  const proje = (await pool.query('SELECT id, tur FROM projeler WHERE musteri = $1', [ETIKET + ' Firma'])).rows[0];
  assert.strictEqual(proje.tur, anahtar);
  const site = await request(app).get('/calismalar').expect(200);
  const kac = (s) => s.replace(/&/g, '&amp;');
  assert.match(site.text, new RegExp(`tur=${anahtar}[^>]*>${kac(ad)}<sup class="tur-adet">1</sup>`), 'süzgeçte yeni tür (+ adet)');
  const detay = await request(app).get('/calismalar/' + proje.id).expect(200);
  assert.match(detay.text, new RegExp(`<dt>Tür</dt><dd>${kac(ad)}</dd>`));

  // Yeniden adlandır: anahtar sabit, sitede yeni ad
  const yeniAd = `Test Tür ${DAMGA} Konser`;
  await ajan.post('/yonetim/turler/' + anahtar).type('form').send({ _csrf: jeton, ad: yeniAd, sira: '55' }).expect(302);
  assert.deepStrictEqual((await pool.query('SELECT ad, sira FROM turler WHERE anahtar = $1', [anahtar])).rows[0], { ad: yeniAd, sira: 55 });
  assert.match((await request(app).get('/calismalar').expect(200)).text, new RegExp(`tur=${anahtar}[^>]*>${yeniAd}<sup`));
  // Başka türün adına çekilemez
  const cakisan = await ajan.post('/yonetim/turler/' + anahtar).type('form').send({ _csrf: jeton, ad: 'fuar' });
  assert.strictEqual(cakisan.status, 422);
  assert.match(cakisan.text, /adında başka bir tür var/);
  assert.match(cakisan.text, new RegExp(`id="ad-${anahtar}"[^>]*value="fuar"[^>]*aria-invalid="true"`));

  // Projesi varken silinemez: anlaşılır uyarı, satır yerinde
  await ajan.post(`/yonetim/turler/${anahtar}/sil`).type('form').send({ _csrf: jeton }).expect(302);
  const uyari = await ajan.get('/yonetim/turler');
  assert.match(uyari.text, /silinemedi: bu türde 1 çalışma var/);
  assert.strictEqual((await pool.query('SELECT 1 FROM turler WHERE anahtar = $1', [anahtar])).rowCount, 1);

  // Çalışma eski türe döner → tür silinebilir; süzgeçten kalkar
  await ajan.post('/yonetim/projeler/' + proje.id).field('_csrf', jeton).field('musteri', ETIKET + ' Firma').field('tur', 'fuar').expect(302);
  await ajan.post(`/yonetim/turler/${anahtar}/sil`).type('form').send({ _csrf: jeton }).expect(302);
  assert.strictEqual((await pool.query('SELECT 1 FROM turler WHERE anahtar = $1', [anahtar])).rowCount, 0);
  assert.ok((await pool.query(`SELECT 1 FROM islem_kayitlari WHERE tur = 'tur_silindi' AND mesaj LIKE $1`, ['%' + anahtar + '%'])).rowCount);
  assert.doesNotMatch((await request(app).get('/calismalar').expect(200)).text, new RegExp(`tur=${anahtar}`));
  // Silinen türle kayıt reddedilir (validator)
  const eski = await ajan.post('/yonetim/projeler/' + proje.id).field('_csrf', jeton).field('musteri', ETIKET + ' Firma').field('tur', anahtar);
  assert.strictEqual(eski.status, 422);
  assert.match(eski.text, /Tür seçin/);
});

// ---------- Yarışlar ve form hataları ----------

test('yönetim → Türler: "0" sırası hatalı formda korunur ve 0 olarak kaydedilir', async () => {
  const { ajan, jeton } = await yonetici();
  const hatali = await ajan.post('/yonetim/turler').type('form').send({ _csrf: jeton, ad: 'x', sira: '0' });
  assert.strictEqual(hatali.status, 422);
  assert.match(hatali.text, /id="yeni_sira" name="sira"[^>]*value="0"/);
  const anahtar = `test-tur-${DAMGA}-sifir`;
  await ajan.post('/yonetim/turler').type('form').send({ _csrf: jeton, ad: `Test Tür ${DAMGA} Sıfır`, sira: '0' }).expect(302);
  const sira = async () => (await pool.query('SELECT sira FROM turler WHERE anahtar = $1', [anahtar])).rows[0].sira;
  assert.strictEqual(await sira(), 0);
  await ajan.post('/yonetim/turler/' + anahtar).type('form').send({ _csrf: jeton, ad: `Test Tür ${DAMGA} Sıfır`, sira: '7' }).expect(302);
  await ajan.post('/yonetim/turler/' + anahtar).type('form').send({ _csrf: jeton, ad: `Test Tür ${DAMGA} Sıfır`, sira: '0' }).expect(302);
  assert.strictEqual(await sira(), 0);
});

test('yönetim → Türler: aynı anda aynı ada çevirme 500 değil 422 (23505)', async () => {
  const { ajan, jeton } = await yonetici();
  const [a, b, hedef] = [`test-tur-${DAMGA}-a`, `test-tur-${DAMGA}-b`, `Test Tür ${DAMGA} Ortak`];
  await pool.query('INSERT INTO turler (anahtar, ad) VALUES ($1, $1), ($2, $2)', [a, b]);
  const c = await pool.connect();
  try {
    // Öteki istek adı almış ama henüz bitirmemiş: ön denetim görmez, UPDATE tekil indekste bekler
    await c.query('BEGIN');
    await c.query('UPDATE turler SET ad = $1 WHERE anahtar = $2', [hedef, a]);
    const istek = ajan.post('/yonetim/turler/' + b).type('form').send({ _csrf: jeton, ad: hedef }).then((r) => r);
    let bekliyor = false;
    for (let i = 0; i < 200 && !bekliyor; i++) {
      await new Promise((r) => setTimeout(r, 25));
      bekliyor = !!(await pool.query(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'
        AND query LIKE 'UPDATE turler SET ad = $1, sira%'`)).rowCount;
    }
    await c.query('COMMIT');
    const r = await istek;
    assert.ok(bekliyor, 'istek tekil indekste beklemeli');
    assert.strictEqual(r.status, 422);
    assert.match(r.text, /adında başka bir tür var/);
  } finally {
    await c.query('ROLLBACK');
    c.release();
  }
});

test('çalışma formu: gönderim sırasında silinmiş tür 500 değil anlaşılır form hatası (ekleme ve düzenleme)', async () => {
  const { ajan, jeton } = await yonetici();
  const anahtar = `test-tur-${DAMGA}-silinen`;
  const musteri = ETIKET + ' Silinen';
  const ekleVeSil = async () => {
    await pool.query('INSERT INTO turler (anahtar, ad) VALUES ($1, $1)', [anahtar]);
    await turler.liste({ taze: true }); // bellekte var
    await pool.query('DELETE FROM turler WHERE anahtar = $1', [anahtar]); // temizle() çağrılmadan silindi
  };
  const denetle = (r) => {
    assert.strictEqual(r.status, 422);
    assert.match(r.text, /Seçtiğiniz tür bu arada silinmiş/);
    assert.doesNotMatch(r.text, new RegExp(`name="tur" value="${anahtar}"`), 'liste tazelendi');
  };
  await ekleVeSil();
  denetle(await ajan.post('/yonetim/projeler').field('_csrf', jeton).field('musteri', musteri).field('tur', anahtar).attach('gorsel', FOTO));
  assert.strictEqual((await pool.query('SELECT 1 FROM projeler WHERE musteri = $1', [musteri])).rowCount, 0);

  await ajan.post('/yonetim/projeler').field('_csrf', jeton).field('musteri', musteri).field('tur', 'fuar').attach('gorsel', FOTO).expect(302);
  const { id } = (await pool.query('SELECT id FROM projeler WHERE musteri = $1', [musteri])).rows[0];
  await ekleVeSil();
  denetle(await ajan.post('/yonetim/projeler/' + id).field('_csrf', jeton).field('musteri', musteri).field('tur', anahtar));
  assert.strictEqual((await pool.query('SELECT tur FROM projeler WHERE id = $1', [id])).rows[0].tur, 'fuar');
});

// ---------- Önizleme ----------

test('önizleme modeli: 1 → 2020–2026 + Konser; 2 → 2009–2030 ve 8 tür; aynı girdi aynı çıktı', () => {
  const gercek = [{ id: 1, musteri: 'A', etkinlik: 'X', sehir: 'Bursa', yil: 2009, tur: 'fuar', v: 1 },
    { id: 2, musteri: 'B', etkinlik: 'Y', sehir: 'Konya', yil: 2019, tur: 'etkinlik', v: 1 },
    { id: 3, musteri: 'C', etkinlik: 'Z', sehir: 'Konya', yil: 2015, tur: 'kurumsal', v: 1 }];
  const ortak = { gercek, fotolar: [{ id: 1, v: 1 }, { id: 2, v: 1 }], filtre: {}, istenenSayfa: 1, sayfaBoyu: 24, adlar: { fuar: 'Fuar' } };
  const b = onizleme.hazirla({ ...ortak, sev: '1' });
  assert.deepStrictEqual([Math.min(...b.yillar), Math.max(...b.yillar)], [2009, 2026]);
  assert.ok(b.turSayilari.konser > 0);
  assert.strictEqual(b.turAdlari.konser, 'Konser');
  assert.ok(b.projeler.filter((p) => p.sahte).every((p) => p.id === 1 || p.id === 2), 'fotoğraf mevcut işlerden');
  const i = onizleme.hazirla({ ...ortak, sev: '2' });
  assert.deepStrictEqual([Math.min(...i.yillar), Math.max(...i.yillar)], [2009, 2030]);
  assert.strictEqual(Object.keys(i.turSayilari).filter((k) => k !== 'tumu').length, 8);
  assert.strictEqual(i.turAdlari['dugun-nisan'], 'Düğün & Nişan');
  assert.deepStrictEqual(onizleme.hazirla({ ...ortak, sev: '2' }), i);
  const s = onizleme.hazirla({ ...ortak, sev: '2', filtre: { tur: 'konser', yilMin: '2020', yilMax: '2022' } });
  assert.ok(s.toplam > 0 && s.projeler.every((p) => p.tur === 'konser' && p.yil >= 2020 && p.yil <= 2022));
});

test('önizleme: geliştirmede ve yönetici oturumunda açık; canlıda girişsiz ziyaretçi için parametre yok sayılır', async () => {
  const eski = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'development';
    assert.strictEqual(onizleme.seviye({ session: {} }, '1'), '1');
    assert.strictEqual(onizleme.seviye({ session: {} }, '3'), '');
    assert.strictEqual(onizleme.seviye({ session: {} }, ['1']), '');
    process.env.NODE_ENV = 'production';
    assert.strictEqual(onizleme.seviye({ session: {} }, '1'), '', 'canlı + girişsiz: kapalı');
    assert.strictEqual(onizleme.seviye({}, '2'), '');
    assert.strictEqual(onizleme.seviye({ session: { kullanici: { id: 1 } } }, '2'), '2', 'canlı + yönetici: açık');
    // Rota: canlı kipte girişsiz istek gerçek sayfayı çizer (şerit yok, sahte iş yok)
    const r = await request(app).get('/calismalar?onizleme=2').expect(200);
    assert.doesNotMatch(r.text, /ÖNİZLEME — gerçek veri değil/);
    assert.doesNotMatch(r.text, /Örnek müşteri/);
    assert.doesNotMatch(r.text, /onizleme=2/);
  } finally {
    process.env.NODE_ENV = eski;
  }
});

test('önizleme sayfası: şerit, sahte yıllar/türler, yatay kayan tür ve yıl şeritleri (birleşme ve açılır yok); bağlantılar önizlemede kalır; veritabanına yazmaz', async () => {
  const say = async () => (await pool.query(`SELECT (SELECT count(*) FROM projeler)::int AS p, (SELECT count(*) FROM turler)::int AS t,
    (SELECT coalesce(max(id), 0) FROM projeler)::int AS m, (SELECT coalesce(max(id), 0) FROM islem_kayitlari)::int AS k`)).rows[0];
  const once = await say();
  const bir = await request(app).get('/calismalar?onizleme=1').expect(200);
  assert.match(bir.text, /ÖNİZLEME — gerçek veri değil/);
  assert.match(bir.text, /tur=konser[^"]*onizleme=1[^>]*>Konser<sup/);
  assert.match(bir.text, /aria-label="2026[^"]*"/);
  assert.match(bir.text, /<div class="tur-satir kayar kayar-dar"/, '4 tür: şerit masaüstünde de kayar');
  assert.match(bir.headers['x-robots-tag'] || '', /noindex/);
  const iki = await request(app).get('/calismalar?onizleme=2').expect(200);
  // 2009–2030 ve 8 tür: hiçbir yıl birleşmez, hiçbir tür açılıra saklanmaz; iki şerit de yatay kayar
  assert.doesNotMatch(iki.text, /ks-aralik-li|ks-dugum aralik|yil_min=|data-tur-daha|tur-daha/);
  assert.match(iki.text, /<div class="ks-serit ks-serit-yil kayar kayar-dar" data-ks-serit style="--yil-n: 22;/);
  assert.strictEqual((iki.text.match(/<a class="tur-levha" href="[^"]*tur=/g) || []).length, 8, '8 türün hepsi şeritte');
  assert.match(iki.text, /aria-label="2030[^"]*"/);
  assert.match(iki.text, /name="onizleme" value="2"/, 'il / arama formu önizlemede kalır');
  // Kirişte sayı ve çubuk aynı veriden: sayısı olan her düğümün çubuk oranı sayı / en çok (en az 0,04)
  for (const html of [bir.text, iki.text]) {
    const d = [...html.matchAll(/style="--h: ([\d.]+); --i: \d+">[\s\S]*?class="ks-adet" aria-hidden="true">(\d*)</g)].map((m) => [+m[1], +m[2]]);
    const enCok = Math.max(...d.map(([, n]) => n));
    assert.ok(d.length >= 18);
    for (const [h, n] of d) assert.strictEqual(h, n ? +Math.max(0.04, n / enCok).toFixed(3) : 0);
  }
  // Süzme önizlemede de çalışır
  const suz = await request(app).get('/calismalar?onizleme=2&tur=dugun-nisan').expect(200);
  assert.match(suz.text, /class="sonuc-sayisi">\d+ sonuç/);
  assert.match(suz.text, /Düğün &amp; Nişan/);
  assert.deepStrictEqual(await say(), once, 'projeler, türler ve işlem günlüğü değişmedi');
});
