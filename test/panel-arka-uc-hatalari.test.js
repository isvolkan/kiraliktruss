// Yönetim paneli ve çalışmalar sayfasının düzeltilen arka uç / şablon hataları (her biri bir daha çıkmasın).
// Geçici çalışma, teklif ve olay satırları ekler, bitince siler. Çalıştırma: node --test test/panel-arka-uc-hatalari.test.js
require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { validationResult } = require('express-validator');
const pool = require('../db/pool');
const olay = require('../lib/olay');
const { projeKurallari } = require('../validators');
const izle = require('./kayit-temizle');
const { app, girisYap, geciciYonetici } = require('./yardimci/yonetim');

const ETIKET = 'TEST-panelhata-' + Date.now();
const PIKSEL = Buffer.from('89504e470d0a1a0a', 'hex'); // geçerli görsel değil; yalnız "fotoğraf var" için
let temizle, yonetici, oturum;

const proje = async (ad, sehir) => (await pool.query(
  `INSERT INTO projeler (musteri, etkinlik, sehir, yil, tur, gorsel, gorsel_kucuk, gorsel_tip)
   VALUES ($1, 'Deneme', $2, 2050, 'fuar', $3, $3, 'image/jpeg') RETURNING id`, [`${ETIKET} ${ad}`, sehir, PIKSEL])).rows[0].id;
const gonder = (yol, govde) => oturum.ajan.post(yol).type('form').send({ _csrf: oturum.jeton, ...govde });
const kaydetDugmesi = (html) => html.match(/<button class="btn btn-1[^"]*" type="submit"[^>]*>Kaydet/)[0];

before(async () => {
  temizle = await izle(pool);
  yonetici = await geciciYonetici(pool, ETIKET);
  oturum = await girisYap(yonetici.eposta, yonetici.sifre);
});

after(async () => {
  await pool.query('DELETE FROM projeler WHERE musteri LIKE $1', [ETIKET + '%']);
  await pool.query('DELETE FROM teklifler WHERE ad_soyad LIKE $1', [ETIKET + '%']);
  await pool.query('DELETE FROM olay_kayitlari WHERE yol LIKE $1', ['%' + ETIKET + '%']);
  await temizle();
  await yonetici.sil();
  await pool.end();
});

test('şehir adı "toString" / "constructor" olan çalışma, çalışmalar sayfasını ve önizlemesini düşürmez', async () => {
  await proje('S1', 'toString');
  await proje('S2', 'constructor');
  // Oturumlu istek: canlıda önizleme parametresi girişsiz ziyaretçide yok sayılır, önizleme yolu sınanmazdı
  for (const yol of ['/calismalar', '/calismalar?onizleme=1']) {
    const r = await oturum.ajan.get(yol);
    assert.strictEqual(r.status, 200, yol);
    assert.match(r.text, /toString/, yol);
  }
});

test('hareketler "Ana sayfa" süzgeci (?yol=/) yalnız "/" kayıtlarını getirir (liste ve CSV)', async () => {
  const { rows } = await pool.query(
    `INSERT INTO olay_kayitlari (tur, yol, cihaz) VALUES ('arama', '/', 'mobil'), ('arama', $1, 'mobil') RETURNING id`, ['/' + ETIKET]);
  try {
    for (const satirlar of [(await olay.liste({ yol: '/' })).satirlar, await olay.hepsi({ yol: '/' })]) {
      assert.ok(satirlar.length);
      assert.ok(satirlar.every((s) => s.yol === '/'));
    }
    assert.strictEqual((await olay.liste({ yol: ETIKET })).toplam, 1, 'diğer değerlerde "içerir" araması sürer');
  } finally {
    await pool.query('DELETE FROM olay_kayitlari WHERE id = ANY($1)', [rows.map((r) => r.id)]);
  }
});

test('yıl "2025.5" ve sıra "abc" / dizi: tek Türkçe hata, değer çevrilmez, "NaN" basılmaz', async () => {
  const req = { body: { musteri: 'Firma', tur: 'fuar', yil: '2025.5' } };
  for (const k of projeKurallari) await k.run(req);
  assert.deepStrictEqual(validationResult(req).array().map((h) => h.path), ['yil']);
  assert.strictEqual(req.body.yil, '2025.5');

  for (const govde of [{ ad: 'Geçerli Ad', sira: 'abc' }, { ad: 'Geçerli Ad', sira: ['1', '2'] }, { ad: ['a', 'b'] }]) {
    const r = await gonder('/yonetim/turler', govde);
    assert.strictEqual(r.status, 422, JSON.stringify(govde));
    assert.ok(!/value="NaN"|Invalid value/.test(r.text), JSON.stringify(govde));
  }
  assert.strictEqual((await pool.query(`SELECT count(*)::int AS n FROM turler WHERE ad = 'Geçerli Ad'`)).rows[0].n, 0);
});

test('pano "Takipte" başlığı listedeki 8 satırı değil gerçek toplamı yazar', async () => {
  await pool.query(
    `INSERT INTO teklifler (ad_soyad, telefon, eposta, etkinlik_turu, sehir, tarih, kvkk_onay, durum, okundu)
     SELECT $1 || ' ' || g, '05321234567', 'a@b.co', 'Diğer', 'İzmir', current_date + 30, true, 'arandi', true
     FROM generate_series(1, 9) g`, [ETIKET]);
  const { n } = (await pool.query(`SELECT count(*)::int AS n FROM teklifler WHERE durum IN ('arandi', 'teklif_verildi')`)).rows[0];
  const r = await oturum.ajan.get('/yonetim');
  assert.match(r.text, new RegExp(`Takipte · ${n}<`));
  const tablo = r.text.match(/id="takipte-baslik"[\s\S]*?<\/table>/)[0];
  assert.strictEqual((tablo.match(/data-etiket="Durum"/g) || []).length, 8);
});

test('saklama süresi hatası kendi bölmesinde, alanın altında; form adresi yeniden açılınca hesap sayfası', async () => {
  const r = await gonder('/yonetim/hesap/saklama', { saklama_gun: '' });
  assert.strictEqual(r.status, 400);
  const [sifreBolmesi, saklamaBolmesi] = r.text.split('id="saklama-baslik"');
  assert.ok(!sifreBolmesi.includes('data-hata-ozet'), 'şifre bölmesinde hata yok');
  assert.match(saklamaBolmesi, /data-hata-ozet/);
  assert.match(saklamaBolmesi, /id="saklama_gun-hata"/);
  for (const yol of ['/yonetim/hesap/saklama', '/yonetim/hesap/sifre']) {
    const g = await oturum.ajan.get(yol);
    assert.strictEqual(g.status, 302, yol);
    assert.strictEqual(g.headers.location, '/yonetim/hesap', yol);
  }
});

test('içe aktarma: istemci CSV sınırı sunucununki (1 MB); bozuk fotoğrafta yalnız o dosyanın hatası', async () => {
  const sayfa = await oturum.ajan.get('/yonetim/iceaktar');
  assert.match(sayfa.text, /name="csv"[^>]*data-yukle-boy="1048576"/);
  const yukle = () => oturum.ajan.post('/yonetim/iceaktar').field('_csrf', oturum.jeton);
  const bozuk = await yukle()
    .attach('csv', Buffer.from('musteri;tur;fotograflar\nFirma;fuar;iyi.jpg\n'), 'a.csv')
    .attach('fotolar', Buffer.from('fotoğraf değil'), { filename: 'bozuk.jpg', contentType: 'image/jpeg' });
  assert.strictEqual(bozuk.status, 422);
  assert.match(bozuk.text, /bozuk\.jpg: yalnız JPEG/);
  assert.ok(!bozuk.text.includes('Eksik fotoğraf'));
});

test('alt bilgi: silinmiş çalışma seçiliyse 422 ile form geri çizilir, diğer yuvalar korunur, Kaydet görünür', async () => {
  const id = await proje('Yuva', 'İzmir');
  const once = (await pool.query('SELECT count(*)::int AS n FROM altbilgi_fotolar')).rows[0].n;
  const r = await gonder('/yonetim/vitrin/imza', { imza_mod: 'tek', foto_h6: String(id), odak_h6: '0.7', foto_h7: '999999999', odak_h7: '0.2' });
  assert.strictEqual(r.status, 422);
  assert.match(r.text, new RegExp(`name="foto_h6" value="${id}"`), 'kaydedilmemiş seçim formda');
  assert.match(r.text, /name="odak_h6"[^>]*value="0.7"/);
  assert.match(r.text, /name="foto_h7" value=""/, 'silinmiş seçim boşaltıldı');
  assert.match(r.text, /id="foto_h7-hata"/);
  assert.match(r.text, /name="imza_mod" value="tek" checked/);
  assert.ok(!kaydetDugmesi(r.text).includes('data-izle-goster'));
  assert.strictEqual((await pool.query('SELECT count(*)::int AS n FROM altbilgi_fotolar')).rows[0].n, once, 'hiçbir yuva kaydedilmedi');
});

test('vitrin: 422 dönüşünde "Kaydet ve yayınla" gizli kalmaz', async () => {
  const turler = ['fuar', 'konser', 'kongre', 'lansman', 'dugun', 'diger'].join(',');
  const teklif = await gonder('/yonetim/vitrin/teklif', { teklif_turleri: turler, tur_fuar: '999999999' });
  assert.strictEqual(teklif.status, 422);
  assert.ok(!kaydetDugmesi(teklif.text).includes('data-izle-goster'));
  const odaklar = Object.fromEntries(require('../lib/vitrin').YUVALAR.map((y) => ['odak_' + y.k, '50']));
  const hero = await gonder('/yonetim/vitrin/hero', { ...odaklar, yuva_etkinlik: '999999999' });
  assert.strictEqual(hero.status, 422);
  assert.ok(!kaydetDugmesi(hero.text).includes('data-izle-goster'));
});

test('çalışma araması: 24\'ten fazlası varsa kesildi: true, liste 24 satır', async () => {
  for (let i = 0; i < 25; i++) await proje(`Ara ${String(i).padStart(2, '0')}`, 'İzmir');
  const ara = async (q) => (await oturum.ajan.get('/yonetim/vitrin/ara?q=' + encodeURIComponent(q))).body;
  const cok = await ara(`${ETIKET} Ara`);
  assert.strictEqual(cok.sonuc.length, 24);
  assert.strictEqual(cok.kesildi, true);
  const az = await ara(`${ETIKET} Ara 00`);
  assert.strictEqual(az.sonuc.length, 1);
  assert.strictEqual(az.kesildi, false);
});

test('vitrin form adresleri (422 sonrası yeniden açılınca) 404 değil ilgili sekmeye yönlenir', async () => {
  for (const ad of ['hero', 'teklif', 'imza']) {
    const r = await oturum.ajan.get('/yonetim/vitrin/' + ad);
    assert.strictEqual(r.status, 302, ad);
    assert.strictEqual(r.headers.location, '/yonetim/vitrin?liste=' + ad, ad);
  }
});
