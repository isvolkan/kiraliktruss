// Eksik otomatik testler (grup A): toplu içe aktarma yetkisi / belirteç sahipliği / süre, CSV formül enjeksiyonu (teklifler.csv,
// gunluk.csv; içe aktarılan metin DB'de ham kalır), çalışma fotoğrafı IDOR + kapak değişimi, teklif "okundu" POST'u,
// Hesap > saklama süresi (sınırlar, onay, gerçek silme) ve lib/temizlik.js süre temizlikleri.
// Veri yazar (saklama ayarını, taslak / olay / teklif satırlarını) → scripts/test.js SERI listesinde tek tek koşar.
// Çalıştırma: node --test test/eksik-a.test.js (yerel veritabanı açık olmalı)
require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const pool = require('../db/pool');
const kayitIzle = require('./kayit-temizle');
const olay = require('../lib/olay');
const temizlik = require('../lib/temizlik');
const { app, girisYap, geciciYonetici, jetonu } = require('./yardimci/yonetim');

const ETIKET = 'TEST-eksikA-' + Date.now();
const KISA = 'ea' + Date.now().toString(36); // olay günlüğü "yol" süzgeci için kısa etiket (süzgeç 60 karakterle sınırlı)
const KLASOR = path.join(__dirname, '..', 'veri', 'eski-gorseller');
const [F1, F2, F3] = fs.readdirSync(KLASOR).filter((d) => d.endsWith('.jpg')).slice(0, 3).map((d) => fs.readFileSync(path.join(KLASOR, d)));
let kayitTemizle = async () => {};
let A; // asıl yönetici oturumu { ajan, jeton }
let B; // geçici ikinci yönetici oturumu
let gecici;
let ilkSaklama; // test öncesi olay_ayarlari.saklama_gun satırı (geri yüklenir)

before(async () => {
  kayitTemizle = await kayitIzle(pool);
  ilkSaklama = (await pool.query(`SELECT deger FROM olay_ayarlari WHERE anahtar = 'saklama_gun'`)).rows[0] || null;
  A = await girisYap();
  gecici = await geciciYonetici(pool, ETIKET);
  const ajan = request.agent(app);
  const g = await ajan.get('/yonetim/giris');
  await ajan.post('/yonetim/giris').type('form').send({ _csrf: jetonu(g.text), eposta: gecici.eposta, sifre: gecici.sifre }).expect(302);
  B = { ajan, jeton: jetonu((await ajan.get('/yonetim')).text) };
});

after(async () => {
  await kayitTemizle();
  await pool.query('DELETE FROM projeler WHERE musteri LIKE $1', [ETIKET + '%']); // galeri satırları CASCADE ile düşer
  await pool.query('DELETE FROM teklifler WHERE ad_soyad LIKE $1', [ETIKET + '%']);
  await pool.query('DELETE FROM olay_kayitlari WHERE yol LIKE $1', ['%' + KISA + '%']);
  await pool.query('DELETE FROM islem_kayitlari WHERE mesaj LIKE $1', ['%' + ETIKET + '%']);
  await gecici.sil(); // B'nin içe aktarma taslağı kullanici_id yabancı anahtarıyla düşer
  await pool.query('DELETE FROM iceaktar_taslak WHERE satirlar::text LIKE $1', ['%' + ETIKET + '%']);
  if (ilkSaklama) await olay.saklamaGunYaz(ilkSaklama.deger);
  else await pool.query(`DELETE FROM olay_ayarlari WHERE anahtar = 'saklama_gun'`);
  await pool.end();
});

// ---------- Ortak yardımcılar ----------
const BOM = '﻿';
const hucre = (h) => (/[;"\r\n]/.test(h) ? `"${h.replace(/"/g, '""')}"` : h);
const csvBuf = (satirlar) => Buffer.from(BOM + satirlar.map((s) => s.map(hucre).join(';')).join('\r\n') + '\r\n', 'utf8');
const BASLIK = ['yil', 'sehir', 'musteri', 'etkinlik', 'tur', 'aciklama', 'fotograflar'];
const onizle = (oturum, csv, fotolar = []) => {
  let r = oturum.ajan.post('/yonetim/iceaktar').field('_csrf', oturum.jeton).attach('csv', csv, { filename: 'c.csv', contentType: 'text/csv' });
  for (const [ad, buf] of fotolar) r = r.attach('fotolar', buf, { filename: ad, contentType: 'image/jpeg' });
  return r;
};
const belirtecAl = (html) => (html.match(/name="belirtec" value="([0-9a-f]{32})"/) || [])[1];
const projeSayisi = async (onek) => (await pool.query('SELECT count(*)::int AS n FROM projeler WHERE musteri LIKE $1', [onek + '%'])).rows[0].n;
const onayla = (oturum, belirtec) => oturum.ajan.post('/yonetim/iceaktar/onayla').type('form').send({ _csrf: oturum.jeton, belirtec });

// Girişsiz istemci: önce giriş formundan bir (girişsiz) CSRF jetonu alır; jeton geçerli olsa da giriş yoksa /yonetim/giris'e yönlenir
async function girissizAjan() {
  const ajan = request.agent(app);
  const g = await ajan.get('/yonetim/giris');
  return { ajan, jeton: jetonu(g.text) };
}

// =====================================================================
// 1) İçe aktarma: yetki, CSRF, belirteç sahipliği, süre
// =====================================================================
test('içe aktarma: girişsiz POST giriş sayfasına yönlenir; CSRF jetonsuz 403; hiçbir şey eklenmez', async () => {
  const taslakOnce = (await pool.query('SELECT count(*)::int AS n FROM iceaktar_taslak')).rows[0].n;
  const csv = csvBuf([BASLIK, ['2019', 'İzmir', ETIKET + ' Girişsiz', '', 'fuar', '', 'a.jpg']]);

  const { ajan, jeton } = await girissizAjan();
  // Girişsiz istekte çok parçalı gövde çözülmez (yalnız girişliyken); jeton bu yüzden urlencoded gider
  const r1 = await ajan.post('/yonetim/iceaktar').type('form').send({ _csrf: jeton });
  assert.strictEqual(r1.status, 302);
  assert.strictEqual(r1.headers.location, '/yonetim/giris');
  const r2 = await ajan.post('/yonetim/iceaktar/onayla').type('form').send({ _csrf: jeton, belirtec: 'a'.repeat(32) });
  assert.strictEqual(r2.status, 302);
  assert.strictEqual(r2.headers.location, '/yonetim/giris');

  // Oturumsuz ve jetonsuz: CSRF kapısı önce çalışır (403)
  const r3 = await request(app).post('/yonetim/iceaktar').attach('csv', csv, { filename: 'c.csv', contentType: 'text/csv' });
  assert.strictEqual(r3.status, 403);
  const r4 = await request(app).post('/yonetim/iceaktar/onayla').type('form').send({ belirtec: 'a'.repeat(32) });
  assert.strictEqual(r4.status, 403);

  // Girişli ama jetonsuz / yanlış jetonlu: 403
  await A.ajan.post('/yonetim/iceaktar').attach('csv', csv, { filename: 'c.csv', contentType: 'text/csv' }).expect(403);
  await A.ajan.post('/yonetim/iceaktar/onayla').type('form').send({ belirtec: 'a'.repeat(32) }).expect(403);
  await A.ajan.post('/yonetim/iceaktar/onayla').type('form').send({ _csrf: 'f'.repeat(64), belirtec: 'a'.repeat(32) }).expect(403);

  assert.strictEqual(await projeSayisi(ETIKET), 0);
  assert.strictEqual((await pool.query('SELECT count(*)::int AS n FROM iceaktar_taslak')).rows[0].n, taslakOnce, 'taslak yazılmaz');
});

let belirtecA; // yönetici A'nın geçerli önizleme belirteci (sonraki iki test kullanır)
const ICE_CSV = () => csvBuf([BASLIK, ['2019', 'Bursa', ETIKET + ' Ice', 'Fuar', 'fuar', 'açıklama', 'ice.jpg']]);

test('içe aktarma: yönetici B, A\'nın önizleme belirteciyle onaylayamaz; hiçbir şey eklenmez, A\'nın taslağı yerinde kalır', async () => {
  const r = await onizle(A, ICE_CSV(), [['ice.jpg', F1]]);
  assert.strictEqual(r.status, 200, r.text.slice(0, 300));
  belirtecA = belirtecAl(r.text);
  assert.ok(belirtecA, 'önizleme belirteç verir');

  const baska = await onayla(B, belirtecA);
  assert.strictEqual(baska.status, 409);
  assert.match(baska.text, /önizleme bulunamadı/);
  assert.strictEqual(await projeSayisi(ETIKET), 0, 'B onayında çalışma eklenmez');
  const taslak = (await pool.query('SELECT kullanici_id FROM iceaktar_taslak WHERE belirtec = $1', [belirtecA])).rows;
  assert.strictEqual(taslak.length, 1, 'A\'nın taslağı B tarafından silinmez');
  assert.notStrictEqual(taslak[0].kullanici_id, gecici.id);
  // B'nin kendi önizlemesi A'nın taslağına dokunmaz (her yönetici yalnız kendi önceki taslağını siler)
  const rb = await onizle(B, csvBuf([BASLIK, ['2018', 'Muğla', ETIKET + ' IceB', '', 'fuar', '', 'b.jpg']]), [['b.jpg', F2]]);
  assert.strictEqual(rb.status, 200);
  assert.ok(belirtecAl(rb.text));
  assert.strictEqual((await pool.query('SELECT count(*)::int AS n FROM iceaktar_taslak WHERE belirtec = $1', [belirtecA])).rows[0].n, 1);
});

test('içe aktarma: süresi (2 saat) dolmuş belirteç reddedilir; süresi dolmamış olan geçer; taslak temizliği yalnız eskiyi siler', async () => {
  assert.ok(belirtecA, 'önceki test belirteç üretmiş olmalı');
  // A'nın taslağı 3 saat öncesine çekilir (süre 2 saat)
  await pool.query(`UPDATE iceaktar_taslak SET olusturma = now() - interval '3 hours' WHERE belirtec = $1`, [belirtecA]);
  const r = await onayla(A, belirtecA);
  assert.strictEqual(r.status, 409);
  assert.match(r.text, /süresi \(2 saat\) dolmuş/);
  assert.strictEqual(await projeSayisi(ETIKET), 0, 'süresi dolmuş belirteçle çalışma eklenmez');

  // lib/temizlik.js: eski taslak silinir (fotoğrafları CASCADE ile), B'nin yeni taslağı kalır
  const bTaslak = (await pool.query('SELECT belirtec FROM iceaktar_taslak WHERE kullanici_id = $1', [gecici.id])).rows;
  assert.strictEqual(bTaslak.length, 1);
  const silinen = await temizlik.eskiIceAktarTaslaklariniSil();
  assert.ok(silinen >= 1);
  assert.strictEqual((await pool.query('SELECT count(*)::int AS n FROM iceaktar_taslak WHERE belirtec = $1', [belirtecA])).rows[0].n, 0);
  assert.strictEqual((await pool.query('SELECT count(*)::int AS n FROM iceaktar_taslak_foto WHERE belirtec = $1', [belirtecA])).rows[0].n, 0, 'foto satırı da düşer');
  assert.strictEqual((await pool.query('SELECT count(*)::int AS n FROM iceaktar_taslak WHERE belirtec = $1', [bTaslak[0].belirtec])).rows[0].n, 1, 'yeni taslağa dokunulmaz');

  // Süresi dolmamış (1 saat 59 dk) taslak onaylanır: kendi sahibiyle geçer
  await pool.query(`UPDATE iceaktar_taslak SET olusturma = now() - interval '119 minutes' WHERE belirtec = $1`, [bTaslak[0].belirtec]);
  const ok = await onayla(B, bTaslak[0].belirtec);
  assert.strictEqual(ok.status, 302);
  assert.strictEqual(await projeSayisi(ETIKET + ' IceB'), 1);
});

// =====================================================================
// 2) CSV formül enjeksiyonu
// =====================================================================
const TEHLIKELI = ['=1+1', '+SUM(1;2)', '-2+3', '@SUM(A1)', '\tsekme', '\rcr', '=HYPERLINK("http://kotu.invalid";"t")'];
// Bir hücrenin dışa aktarımda zararsız olduğu: ham değer hiçbir hâlinde satır / hücre başında formül karakteriyle başlamaz
const zararsiz = (icerik) => !/^[=+\-@\t\r]/.test(icerik.replace(/^"/, ''));

test('içe aktarma: formül gibi başlayan metin DB\'de olduğu gibi saklanır (veri bozulmaz)', async () => {
  const musteri = ETIKET + ' Formül';
  const satirlar = [BASLIK, ['2020', 'Ankara', musteri, '@SUM(1)', 'fuar', '=HYPERLINK("http://kotu.invalid";"t")', 'f.jpg']];
  const r = await onizle(A, csvBuf(satirlar), [['f.jpg', F3]]);
  assert.strictEqual(r.status, 200, r.text.slice(0, 300));
  const onay = await onayla(A, belirtecAl(r.text));
  assert.strictEqual(onay.status, 302);
  const p = (await pool.query('SELECT etkinlik, aciklama FROM projeler WHERE musteri = $1', [musteri])).rows[0];
  assert.strictEqual(p.etkinlik, '@SUM(1)');
  assert.strictEqual(p.aciklama, '=HYPERLINK("http://kotu.invalid";"t")');
});

test('teklifler.csv: =, +, -, @ ve sekme / CR ile başlayan değerler zararsızlaştırılır; DB\'deki değer ham kalır', async () => {
  const ids = [];
  for (const [i, d] of TEHLIKELI.entries()) {
    const { rows } = await pool.query(
      `INSERT INTO teklifler (ad_soyad, firma, telefon, eposta, etkinlik_turu, sehir, tarih, kvkk_onay, mesaj, yonetici_notu)
       VALUES ($1, $2, '05321234567', 'a@ornek.com', 'Fuar standı', $3, now() + interval '7 days', true, $4, $5) RETURNING id`,
      [ETIKET + ' Csv' + i, d, d, d, d]);
    ids.push(rows[0].id);
  }
  // Satır başında ve boşluktan sonra gelen formül de (csvHucre: baştaki boşluk ardından)
  await pool.query(`INSERT INTO teklifler (ad_soyad, firma, telefon, eposta, etkinlik_turu, sehir, tarih, kvkk_onay, mesaj)
    VALUES ($1, '  =2+2', '05321234567', 'a@ornek.com', 'Fuar standı', 'İzmir', now() + interval '7 days', true, 'normal - metin = bir')`, [ETIKET + ' CsvBosluk']);

  const r = await A.ajan.get('/yonetim/teklifler.csv?q=' + encodeURIComponent(ETIKET + ' Csv')).buffer(true).parse((res, cb) => {
    const parcalar = []; res.on('data', (c) => parcalar.push(c)); res.on('end', () => cb(null, Buffer.concat(parcalar).toString('utf8')));
  });
  assert.strictEqual(r.status, 200);
  const metin = r.body;
  assert.match(r.headers['content-type'], /text\/csv/);
  assert.ok(metin.startsWith(BOM));
  // Çıktıda formül karakteriyle başlayan HÜCRE kalmamalı: ayırıcı (;) / satır başı sonrası ilk karakter (tırnaklıysa tırnaktan sonrası)
  const hucreBaslari = [...metin.slice(1).matchAll(/(?:^|;|\r\n)"?(.)/g)].map((m) => m[1]);
  for (const c of hucreBaslari) assert.ok(zararsiz(c), `hücre formül karakteriyle başlıyor: ${JSON.stringify(c)}`);
  // Tehlikeli değerlerin hepsi tek tırnakla öne alınmış olarak çıkar
  for (const d of ['=1+1', '+SUM(1;2)', '-2+3', '@SUM(A1)']) {
    assert.ok(metin.includes("'" + d) || metin.includes(`"'${d.replace(/"/g, '""')}"`), `zararsızlaştırılmamış: ${d}`);
  }
  assert.ok(metin.includes("'\tsekme"), 'sekme ile başlayan');
  assert.ok(metin.includes("'\rcr") || metin.includes(`"'\rcr"`), 'CR ile başlayan');
  assert.ok(metin.includes(`"'=HYPERLINK(""http://kotu.invalid"";""t"")"`), 'tırnaklı formül: önce tek tırnak, sonra CSV tırnaklaması');
  assert.ok(metin.includes("'  =2+2"), 'baştaki boşluktan sonra gelen formül');
  assert.ok(metin.includes('normal - metin = bir'), 'ortada = ve - içeren sıradan metne dokunulmaz');
  // DB ham kalır
  const { rows } = await pool.query('SELECT firma, mesaj, yonetici_notu FROM teklifler WHERE id = $1', [ids[0]]);
  assert.deepStrictEqual(rows[0], { firma: '=1+1', mesaj: '=1+1', yonetici_notu: '=1+1' });
});

test('gunluk.csv (olay günlüğü): formül karakteriyle başlayan sayfa yolu zararsızlaştırılır; DB\'deki yol ham kalır', async () => {
  const yollar = ['=cmd|calc' + KISA, '+1' + KISA, '-1' + KISA, '@x' + KISA, '\tsekme' + KISA, '\rcr' + KISA];
  for (const y of yollar) await pool.query(`INSERT INTO olay_kayitlari (tur, yol, cihaz) VALUES ('arama', $1, 'mobil')`, [y]);
  const r = await A.ajan.get('/yonetim/gunluk.csv?yol=' + encodeURIComponent(KISA)).buffer(true).parse((res, cb) => {
    const parcalar = []; res.on('data', (c) => parcalar.push(c)); res.on('end', () => cb(null, Buffer.concat(parcalar).toString('utf8')));
  });
  assert.strictEqual(r.status, 200);
  const metin = r.body;
  const satirlar = metin.slice(1).split('\r\n').filter(Boolean);
  assert.strictEqual(satirlar.length, 1 + yollar.length, 'başlık + 6 kayıt');
  for (const y of yollar) {
    const kayit = y.replace(/[\t\r]/, ''); // sekme / CR hücreyi tırnaklatabilir; yolun görünür kısmıyla ara
    assert.ok(metin.includes("'" + y) || metin.includes(`"'${y}"`), `zararsızlaştırılmamış: ${JSON.stringify(y)} (${kayit})`);
  }
  assert.strictEqual((await pool.query('SELECT count(*)::int AS n FROM olay_kayitlari WHERE yol = $1', ['=cmd|calc' + KISA])).rows[0].n, 1);
  // Girişsiz erişim yok
  const yok = await request(app).get('/yonetim/gunluk.csv');
  assert.strictEqual(yok.status, 302);
  assert.strictEqual(yok.headers.location, '/yonetim/giris');
});

// =====================================================================
// 3) Fotoğraf IDOR + kapak
// =====================================================================
async function calismaEkle(ad, kapak, galeri = []) {
  const musteri = ETIKET + ' ' + ad;
  let r = A.ajan.post('/yonetim/projeler').field('_csrf', A.jeton).field('musteri', musteri).field('tur', 'fuar')
    .attach('gorsel', kapak, { filename: 'k.jpg', contentType: 'image/jpeg' });
  for (const [i, g] of galeri.entries()) r = r.attach('fotolar', g, { filename: `g${i}.jpg`, contentType: 'image/jpeg' });
  const yanit = await r;
  assert.strictEqual(yanit.status, 302, yanit.text.slice(0, 200));
  return (await pool.query('SELECT id FROM projeler WHERE musteri = $1', [musteri])).rows[0].id;
}
const galeri = async (id) => (await pool.query('SELECT id, sira, md5(gorsel) AS m FROM proje_fotolar WHERE proje_id = $1 ORDER BY sira, id', [id])).rows;
const kapakMd5 = async (id) => (await pool.query('SELECT md5(gorsel) AS m FROM projeler WHERE id = $1', [id])).rows[0].m;

test('fotoğraf IDOR: başka çalışmanın fotoğraf kimliği, kendi yolundan silinemez / kapak yapılamaz', async () => {
  const x = await calismaEkle('IdorX', F1, [F2, F3]);
  const y = await calismaEkle('IdorY', F2, [F3]);
  const gx = await galeri(x);
  const gy = await galeri(y);
  assert.strictEqual(gx.length, 2);
  assert.strictEqual(gy.length, 1);
  const xKapak = await kapakMd5(x), yKapak = await kapakMd5(y);
  const logOnce = (await pool.query(`SELECT count(*)::int AS n FROM islem_kayitlari WHERE proje_id IN ($1, $2)`, [x, y])).rows[0].n;

  // Y yolu + X'in fotoğraf kimliği
  const sil = await A.ajan.post(`/yonetim/projeler/${y}/fotolar/${gx[0].id}/sil`).type('form').send({ _csrf: A.jeton });
  assert.strictEqual(sil.status, 302);
  assert.strictEqual(sil.headers.location, `/yonetim/projeler/${y}/duzenle`);
  const kapak = await A.ajan.post(`/yonetim/projeler/${y}/fotolar/${gx[1].id}/kapak`).type('form').send({ _csrf: A.jeton });
  assert.strictEqual(kapak.status, 302);

  assert.deepStrictEqual(await galeri(x), gx, 'X\'in galerisi yerinde');
  assert.deepStrictEqual(await galeri(y), gy, 'Y\'nin galerisi değişmedi');
  assert.strictEqual(await kapakMd5(x), xKapak);
  assert.strictEqual(await kapakMd5(y), yKapak, 'Y\'nin kapağı X\'in fotoğrafına dönmedi');
  assert.strictEqual((await pool.query(`SELECT count(*)::int AS n FROM islem_kayitlari WHERE proje_id IN ($1, $2)`, [x, y])).rows[0].n, logOnce, 'etkisiz istek günlük yazmaz');
  // Fotoğraf hâlâ sunuluyor
  await request(app).get('/gorsel/foto/' + gx[0].id).expect(200);

  // Olmayan çalışma yolu + gerçek fotoğraf kimliği, geçersiz kimlikler
  await A.ajan.post(`/yonetim/projeler/2147483000/fotolar/${gx[0].id}/sil`).type('form').send({ _csrf: A.jeton }).expect(302);
  await A.ajan.post(`/yonetim/projeler/${x}/fotolar/abc/kapak`).type('form').send({ _csrf: A.jeton }).expect(302);
  assert.deepStrictEqual(await galeri(x), gx);

  // Doğru yoldan işlem çalışır (denetim: yukarıdaki etkisizlik yetkisizlikten, yolun bozukluğundan değil)
  await A.ajan.post(`/yonetim/projeler/${x}/fotolar/${gx[0].id}/sil`).type('form').send({ _csrf: A.jeton }).expect(302);
  assert.strictEqual((await galeri(x)).length, 1);

  // CSRF'siz / girişsiz: 403 / giriş
  await A.ajan.post(`/yonetim/projeler/${x}/fotolar/${gx[1].id}/sil`).expect(403);
  const gs = await girissizAjan();
  const r = await gs.ajan.post(`/yonetim/projeler/${x}/fotolar/${gx[1].id}/kapak`).type('form').send({ _csrf: gs.jeton });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(r.headers.location, '/yonetim/giris');
  assert.strictEqual((await galeri(x)).length, 1);
});

test('kapak yapılan galeri fotoğrafı: eski kapak galeriye iner; o satır silinince kapak sağlam, detay sayfasında kırık görsel yok', async () => {
  const id = await calismaEkle('Kapak', F1, [F2, F3]);
  const g0 = await galeri(id);
  const eskiKapak = await kapakMd5(id);

  // g0[0] kapak olur → eski kapak aynı sırada yeni bir galeri satırı olarak iner
  await A.ajan.post(`/yonetim/projeler/${id}/fotolar/${g0[0].id}/kapak`).type('form').send({ _csrf: A.jeton }).expect(302);
  assert.strictEqual(await kapakMd5(id), g0[0].m, 'seçilen fotoğraf kapak oldu');
  const g1 = await galeri(id);
  assert.strictEqual(g1.length, 2);
  const inen = g1.find((f) => f.m === eskiKapak);
  assert.ok(inen, 'eski kapak galeriye indi');
  assert.ok(!g1.some((f) => f.id === g0[0].id), 'kapak olan fotoğrafın galeri satırı yok');

  // Kapak olan (artık galeride olmayan) kimliğin silinmesi: etkisiz, kapak yerinde
  const kapakKimligiSil = await A.ajan.post(`/yonetim/projeler/${id}/fotolar/${g0[0].id}/sil`).type('form').send({ _csrf: A.jeton });
  assert.strictEqual(kapakKimligiSil.status, 302);
  assert.strictEqual(await kapakMd5(id), g0[0].m);

  // Eski kapaktan inen galeri satırı silinir; kapak ve kalan galeri sağlam
  await A.ajan.post(`/yonetim/projeler/${id}/fotolar/${inen.id}/sil`).type('form').send({ _csrf: A.jeton }).expect(302);
  assert.strictEqual(await kapakMd5(id), g0[0].m);
  assert.strictEqual((await galeri(id)).length, 1);

  // Sayfadaki her /gorsel/... adresi gerçek görsel döner (302 → gorsel-yok.svg yok)
  const sayfa = await request(app).get('/calismalar/' + id).expect(200);
  const adresler = [...new Set([...sayfa.text.matchAll(/(?:href|src|data-src)="(\/gorsel\/[^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&')))];
  assert.ok(adresler.length >= 2, 'kapak + galeri adresleri sayfada: ' + adresler.join(', '));
  for (const a of adresler) {
    const r = await request(app).get(a);
    assert.strictEqual(r.status, 200, `kırık görsel: ${a} → ${r.status} ${r.headers.location || ''}`);
    assert.match(r.headers['content-type'], /^image\//);
  }
  assert.doesNotMatch(sayfa.text, /gorsel-yok\.svg/);
});

// =====================================================================
// 4) Teklif "okundu" POST'u
// =====================================================================
async function teklifEkle(ek = '') {
  const { rows } = await pool.query(
    `INSERT INTO teklifler (ad_soyad, firma, telefon, eposta, etkinlik_turu, sehir, tarih, kvkk_onay)
     VALUES ($1, 'Deneme', '05321234567', 'a@ornek.com', 'Fuar standı', 'İzmir', now() + interval '7 days', true) RETURNING id`, [ETIKET + ' T' + ek]);
  return rows[0].id;
}
const okunduSayisi = async (id) => (await pool.query(`SELECT count(*)::int AS n FROM islem_kayitlari WHERE tur = 'teklif_okundu' AND teklif_id = $1`, [id])).rows[0].n;
const okunduMu = async (id) => (await pool.query('SELECT okundu FROM teklifler WHERE id = $1', [id])).rows[0].okundu;

test('teklif okundu: GET değiştirmez; POST okundu yapar; çift POST tek değişiklik + tek günlük; okunmadı geri alır', async () => {
  const id = await teklifEkle(' Okundu');
  await A.ajan.get('/yonetim/teklifler/' + id).expect(200);
  assert.strictEqual(await okunduMu(id), false, 'GET detay okundu yapmaz');
  assert.strictEqual(await okunduSayisi(id), 0);

  // Aynı anda iki POST (iki sekme)
  const gonder = () => A.ajan.post(`/yonetim/teklifler/${id}/okundu`).set('X-Istek', 'fetch').type('form').send({ _csrf: A.jeton });
  const [r1, r2] = await Promise.all([gonder(), gonder()]);
  assert.strictEqual(r1.status, 200);
  assert.strictEqual(r2.status, 200);
  assert.strictEqual(r1.body.ok, true);
  assert.strictEqual([r1.body.degisti, r2.body.degisti].filter(Boolean).length, 1, 'yalnız biri değişikliği yapar');
  assert.strictEqual(typeof r1.body.okunmamis, 'number');
  assert.strictEqual(await okunduMu(id), true);
  assert.strictEqual(await okunduSayisi(id), 1, 'tek günlük kaydı');

  // Sonradan gelen POST değişiklik / günlük üretmez
  const r3 = await gonder();
  assert.strictEqual(r3.body.degisti, false);
  assert.strictEqual(await okunduSayisi(id), 1);

  // Formla (JS kapalı): ayrıntıya yönlenir, süzgeç korunur, bilinmeyen parametre taşınmaz
  const f = await A.ajan.post(`/yonetim/teklifler/${id}/okundu?durum=yeni&q=ab&sayfa=2&x=1`).type('form').send({ _csrf: A.jeton });
  assert.strictEqual(f.status, 302);
  assert.strictEqual(f.headers.location, `/yonetim/teklifler/${id}?durum=yeni&q=ab&sayfa=2`);

  // Okunmadı geri alma
  await A.ajan.post(`/yonetim/teklifler/${id}/okunmadi`).type('form').send({ _csrf: A.jeton }).expect(302);
  assert.strictEqual(await okunduMu(id), false);
  // Yeniden okundu → yeni günlük kaydı (ikinci gerçek değişiklik)
  const r4 = await gonder();
  assert.strictEqual(r4.body.degisti, true);
  assert.strictEqual(await okunduSayisi(id), 2);
});

test('teklif okundu: olmayan id → 404 (fetch) / yönlendirme (form); girişsiz → giriş; CSRF\'siz → 403; okundu yazılmaz', async () => {
  const id = await teklifEkle(' Yetki');
  const yok = await A.ajan.post('/yonetim/teklifler/2147483000/okundu').set('X-Istek', 'fetch').type('form').send({ _csrf: A.jeton });
  assert.strictEqual(yok.status, 404);
  assert.deepStrictEqual(yok.body, { ok: false });
  const yokForm = await A.ajan.post('/yonetim/teklifler/2147483000/okundu').type('form').send({ _csrf: A.jeton });
  assert.strictEqual(yokForm.status, 302);
  assert.strictEqual(yokForm.headers.location, '/yonetim/teklifler');
  const bozuk = await A.ajan.post('/yonetim/teklifler/abc/okundu').set('X-Istek', 'fetch').type('form').send({ _csrf: A.jeton });
  assert.strictEqual(bozuk.status, 404);

  const gs = await girissizAjan();
  const g = await gs.ajan.post(`/yonetim/teklifler/${id}/okundu`).type('form').send({ _csrf: gs.jeton });
  assert.strictEqual(g.status, 302);
  assert.strictEqual(g.headers.location, '/yonetim/giris');
  const jetonsuz = await A.ajan.post(`/yonetim/teklifler/${id}/okundu`).type('form').send({});
  assert.strictEqual(jetonsuz.status, 403);
  const oturumsuzJetonsuz = await request(app).post(`/yonetim/teklifler/${id}/okundu`).type('form').send({});
  assert.strictEqual(oturumsuzJetonsuz.status, 403);
  assert.strictEqual(await okunduMu(id), false, 'yetkisiz istekler okundu yazmaz');
  assert.strictEqual(await okunduSayisi(id), 0);
  // Okunmadı da girişsiz çalışmaz
  await pool.query('UPDATE teklifler SET okundu = true WHERE id = $1', [id]);
  const g2 = await gs.ajan.post(`/yonetim/teklifler/${id}/okunmadi`).type('form').send({ _csrf: gs.jeton });
  assert.strictEqual(g2.status, 302);
  assert.strictEqual(g2.headers.location, '/yonetim/giris');
  assert.strictEqual(await okunduMu(id), true);
});

// =====================================================================
// 5) Hesap > saklama süresi + lib/temizlik.js
// =====================================================================
const saklamaAyari = async () => ((await pool.query(`SELECT deger FROM olay_ayarlari WHERE anahtar = 'saklama_gun'`)).rows[0] || {}).deger;
const olaySay = async (yolSonu) => (await pool.query('SELECT count(*)::int AS n FROM olay_kayitlari WHERE yol = $1', ['/' + KISA + yolSonu])).rows[0].n;
const saklamaGonder = (govde) => A.ajan.post('/yonetim/hesap/saklama').type('form').send({ _csrf: A.jeton, ...govde });

test('saklama süresi: boş / eksik alan 400; sınır dışı değer 7–730 aralığına çekilir; onaysız istek hiçbir şey yazmaz / silmez', async () => {
  // 800, 100 ve 1 günlük kayıtlar
  await pool.query(`INSERT INTO olay_kayitlari (tur, yol, cihaz, olusturuldu) VALUES
    ('arama', $1, 'mobil', now() - interval '800 days'), ('arama', $2, 'mobil', now() - interval '100 days'), ('arama', $3, 'mobil', now() - interval '1 day')`,
  ['/' + KISA + 'a', '/' + KISA + 'b', '/' + KISA + 'c']);
  await olay.saklamaGunYaz(90);
  const ilk = await saklamaAyari();

  // Boş / eksik: 400, ayar ve kayıtlar yerinde
  for (const govde of [{}, { saklama_gun: '' }, { saklama_gun: '   ', onay: 'evet' }]) {
    const r = await saklamaGonder(govde);
    assert.strictEqual(r.status, 400);
    assert.match(r.text, /Saklama süresini gün olarak yazın/);
  }
  assert.strictEqual(await saklamaAyari(), ilk);
  assert.strictEqual(await olaySay('a') + await olaySay('b') + await olaySay('c'), 3);

  // Alt sınır: 1 → 7 gün; 100 ve 800 günlük kayıt silinecekti → onay sayfası, hiçbir şey değişmez
  const alt = await saklamaGonder({ saklama_gun: '1' });
  assert.strictEqual(alt.status, 200);
  assert.match(alt.text, /Saklama süresi <b>7 gün<\/b> yapılırsa/);
  assert.match(alt.text, /name="saklama_gun" value="7"/);
  assert.match(alt.text, /name="onay" value="evet"/);
  // Negatif ve yazı: yazı varsayılana (90), negatif alt sınıra düşer
  assert.match((await saklamaGonder({ saklama_gun: '-50' })).text, /Saklama süresi <b>7 gün<\/b>/);
  assert.match((await saklamaGonder({ saklama_gun: 'abc' })).text, /Saklama süresi <b>90 gün<\/b>/);
  // Üst sınır: 99999 → 730; yalnız 800 günlük kayıt silinecek
  const ust = await saklamaGonder({ saklama_gun: '99999' });
  assert.strictEqual(ust.status, 200);
  assert.match(ust.text, /Saklama süresi <b>730 gün<\/b> yapılırsa daha eski <b>\d+ kayıt<\/b>/);
  assert.strictEqual(await saklamaAyari(), ilk, 'onaysız istek süreyi yazmaz');
  assert.strictEqual(await olaySay('a') + await olaySay('b') + await olaySay('c'), 3, 'onaysız istek silmez');
});

test('saklama süresi: onaylı istek süreyi yazar ve yalnız eski kayıtları siler (yeniler kalır); günlüğe adet düşer; CSRF / giriş şart', async () => {
  // Önceki testten 800 / 100 / 1 günlük kayıtlar duruyor
  assert.strictEqual(await olaySay('a') + await olaySay('b') + await olaySay('c'), 3);

  const yeni730 = await saklamaGonder({ saklama_gun: '99999', onay: 'evet' });
  assert.strictEqual(yeni730.status, 302);
  assert.strictEqual(await saklamaAyari(), '730', 'üst sınıra çekilerek yazıldı');
  assert.strictEqual(await olaySay('a'), 0, '800 günlük kayıt silindi');
  assert.strictEqual(await olaySay('b'), 1, '100 günlük kayıt 730 günde kalır');
  assert.strictEqual(await olaySay('c'), 1);

  const yeni90 = await saklamaGonder({ saklama_gun: '90', onay: 'evet' });
  assert.strictEqual(yeni90.status, 302);
  assert.strictEqual(await saklamaAyari(), '90');
  assert.strictEqual(await olaySay('b'), 0, '100 günlük kayıt 90 günde silindi');
  assert.strictEqual(await olaySay('c'), 1, 'yeni kayıt kalır');
  const g = (await pool.query(`SELECT mesaj FROM islem_kayitlari WHERE tur = 'olay_ayari' ORDER BY id DESC LIMIT 1`)).rows[0];
  assert.match(g.mesaj, /Olay kayıtları 90 gün saklanacak \(\d+ eski kayıt silindi\)/);

  // CSRF'siz ve girişsiz: ayar değişmez
  const once = await saklamaAyari();
  await A.ajan.post('/yonetim/hesap/saklama').type('form').send({ saklama_gun: '365', onay: 'evet' }).expect(403);
  const gs = await girissizAjan();
  const r = await gs.ajan.post('/yonetim/hesap/saklama').type('form').send({ _csrf: gs.jeton, saklama_gun: '365', onay: 'evet' });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(r.headers.location, '/yonetim/giris');
  assert.strictEqual(await saklamaAyari(), once);
});

test('lib/temizlik.js: 2 yıldan eski teklif + günlük satırları silinir, yenisi kalır; 90 günden eski giriş kaydı silinir, yenisi kalır', async () => {
  const mk = async (ad, yas) => (await pool.query(
    `INSERT INTO teklifler (ad_soyad, firma, telefon, eposta, etkinlik_turu, sehir, tarih, kvkk_onay, olusturma)
     VALUES ($1, 'x', '05321234567', 'a@ornek.com', 'Fuar standı', 'İzmir', now(), true, now() - $2::interval) RETURNING id`, [ETIKET + ad, yas])).rows[0].id;
  const eski = await mk(' Eski', '3 years');
  const yeni = await mk(' Yeni', '1 year');
  await pool.query(`INSERT INTO islem_kayitlari (tur, mesaj, teklif_id) VALUES ('teklif_okundu', $1, $2), ('teklif_okundu', $3, $4)`,
    [ETIKET + ' eski günlük', eski, ETIKET + ' yeni günlük', yeni]);
  await pool.query(`INSERT INTO islem_kayitlari (tur, mesaj, olusturuldu) VALUES
    ('giris', $1, now() - interval '100 days'), ('giris', $2, now() - interval '10 days')`, [ETIKET + ' eski giris', ETIKET + ' yeni giris']);

  const silinenTeklif = await temizlik.eskiTeklifleriSil();
  assert.ok(silinenTeklif >= 1);
  assert.strictEqual((await pool.query('SELECT 1 FROM teklifler WHERE id = $1', [eski])).rowCount, 0, 'eski teklif silindi');
  assert.strictEqual((await pool.query('SELECT 1 FROM teklifler WHERE id = $1', [yeni])).rowCount, 1, 'yeni teklif kaldı');
  assert.strictEqual((await pool.query('SELECT 1 FROM islem_kayitlari WHERE mesaj = $1', [ETIKET + ' eski günlük'])).rowCount, 0, 'eski teklifin günlüğü silindi');
  assert.strictEqual((await pool.query('SELECT 1 FROM islem_kayitlari WHERE mesaj = $1', [ETIKET + ' yeni günlük'])).rowCount, 1);

  const silinenGiris = await temizlik.eskiGirisKayitlariniSil();
  assert.ok(silinenGiris >= 1);
  assert.strictEqual((await pool.query('SELECT 1 FROM islem_kayitlari WHERE mesaj = $1', [ETIKET + ' eski giris'])).rowCount, 0);
  assert.strictEqual((await pool.query('SELECT 1 FROM islem_kayitlari WHERE mesaj = $1', [ETIKET + ' yeni giris'])).rowCount, 1);
});
