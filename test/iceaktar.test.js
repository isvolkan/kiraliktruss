// [coklu-foto] Toplu içe aktarma (/yonetim/iceaktar): CSV okuma (BOM, ';' / ',' ayırıcı, Windows-1254, tırnak), satır denetimi
// (bilinmeyen tür, eksik fotoğraf, geçersiz yıl), önizleme → onay akışı, tek işlem (yarım ekleme yok), belirteç sahipliği, CSRF.
// Çalıştırma: node --test test/iceaktar.test.js (yerel veritabanı açık olmalı)
require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const pool = require('../db/pool');
const kayitIzle = require('./kayit-temizle');
const turler = require('../lib/turler');
const ia = require('../lib/iceaktar');
const { app, girisYap, geciciYonetici, jetonu } = require('./yardimci/yonetim');

const ETIKET = 'TEST-iceaktar-' + Date.now();
const KLASOR = path.join(__dirname, '..', 'veri', 'eski-gorseller');
const [F1, F2, F3, F4] = fs.readdirSync(KLASOR).filter((d) => d.endsWith('.jpg')).slice(0, 4).map((d) => fs.readFileSync(path.join(KLASOR, d)));
let kayitTemizle = async () => {};
let oturum;
let gecici;
const geciciTur = 'test-ia-' + Date.now().toString(36);

before(async () => {
  await pool.query("SELECT pg_advisory_xact_lock(hashtext('kiraliktruss:goc'));\n"
    + fs.readFileSync(path.join(__dirname, '..', 'db', 'goc', '011-proje-fotolar.sql'), 'utf8'));
  kayitTemizle = await kayitIzle(pool);
  oturum = await girisYap();
  gecici = await geciciYonetici(pool, ETIKET);
});

after(async () => {
  await kayitTemizle();
  await pool.query('DELETE FROM projeler WHERE musteri LIKE $1', [ETIKET + '%']);
  await pool.query('DELETE FROM turler WHERE anahtar = $1', [geciciTur]);
  turler.temizle();
  await gecici.sil(); // taslakları da CASCADE ile siler
  await pool.query('DELETE FROM iceaktar_taslak WHERE satirlar::text LIKE $1', ['%' + ETIKET + '%']);
  await pool.end();
});

const BOM = '﻿';
// Excel gibi: ayırıcı, tırnak ya da satır sonu içeren hücre tırnaklanır
const hucre = (h) => (/[;"\r\n]/.test(h) ? `"${h.replace(/"/g, '""')}"` : h);
const csv = (satirlar) => Buffer.from(BOM + satirlar.map((s) => s.map(hucre).join(';')).join('\r\n') + '\r\n', 'utf8');
const BASLIK = ['yil', 'sehir', 'musteri', 'etkinlik', 'tur', 'aciklama', 'fotograflar'];
const projeSayisi = async () => (await pool.query('SELECT count(*)::int AS n FROM projeler WHERE musteri LIKE $1', [ETIKET + '%'])).rows[0].n;

// ---- Saf işlevler (veritabanısız) ----
test('CSV: BOM + ; ayırıcı, Türkçe başlık ve harfler, tırnaklı hücre (ayırıcı, "" ve satır sonu içeren)', () => {
  const metin = BOM + 'Yıl;Şehir;Müşteri;Etkinlik;Tür;Açıklama;Fotoğraflar\r\n'
    + '2019;İzmir;Çağdaş Ltd. Şti.;"Fuar; ""Büyük"" salon";Fuar;"iki\r\nsatır";"a.jpg;b.jpg"\r\n\r\n'
    + '2020;Muğla;Öz Ağaç;;fuar;;c.jpg|d.jpg\r\n';
  const o = ia.csvOku(Buffer.from(metin, 'utf8'));
  assert.ifError(o.hata);
  assert.strictEqual(o.satirlar.length, 2);
  assert.deepStrictEqual(o.satirlar[0].alanlar, {
    yil: '2019', sehir: 'İzmir', musteri: 'Çağdaş Ltd. Şti.', etkinlik: 'Fuar; "Büyük" salon', tur: 'Fuar', aciklama: 'iki\r\nsatır', fotograflar: 'a.jpg;b.jpg',
  });
  assert.deepStrictEqual(ia.fotoAdlari(o.satirlar[0].alanlar.fotograflar), ['a.jpg', 'b.jpg']);
  assert.deepStrictEqual(ia.fotoAdlari(o.satirlar[1].alanlar.fotograflar), ['c.jpg', 'd.jpg']);
});

test('CSV: virgül ayırıcı ve Windows-1254 (Excel düz CSV) kodlaması da okunur; .xlsx anlaşılır hata verir', () => {
  const virgul = ia.csvOku(Buffer.from('musteri,tur,fotograflar\nAyşe,fuar,x.jpg\n'));
  assert.strictEqual(virgul.satirlar[0].alanlar.musteri, 'Ayşe');
  // "Şişli Güneş" Windows-1254 baytlarıyla (Ş=0xDE, ş=0xFE, ğ=0xF0, ü=0xFC, İ=0xDD)
  const b = Buffer.concat([Buffer.from('musteri;tur;fotograflar\r\n', 'latin1'), Buffer.from([0xde, 0x69, 0xfe, 0x6c, 0x69, 0x20, 0x47, 0xfc, 0x6e, 0x65, 0xfe]), Buffer.from(';fuar;x.jpg\r\n', 'latin1')]);
  assert.strictEqual(ia.csvOku(b).satirlar[0].alanlar.musteri, 'Şişli Güneş');
  assert.match(ia.csvOku(Buffer.from('PK\u0003\u0004abc', 'latin1')).hata, /Excel \(\.xlsx\)/);
  assert.match(ia.csvOku(Buffer.from('yil;sehir\n2020;x\n')).hata, /başlık eksik: musteri, tur, fotograflar/);
  assert.match(ia.csvOku(Buffer.alloc(0)).hata, /boş/);
});

test('satır denetimi: bilinmeyen tür, eksik fotoğraf, geçersiz yıl; tür adla ya da anahtarla; dosya adında klasör atılır', () => {
  const turListe = [{ anahtar: 'fuar', ad: 'Fuar' }, { anahtar: 'dugun-nisan', ad: 'Düğün & Nişan' }];
  const satir = (alanlar) => ({ no: 2, alanlar: { yil: '', sehir: '', musteri: 'Firma', etkinlik: '', tur: 'fuar', aciklama: '', fotograflar: 'a.jpg', ...alanlar } });
  const [iyi, tur, foto, yil, ad, klasor] = ia.satirlariDenetle([
    satir({}), satir({ tur: 'Konser' }), satir({ fotograflar: 'a.jpg;yok.jpg' }), satir({ yil: '1999' }),
    satir({ tur: 'DÜĞÜN & NİŞAN', fotograflar: 'A.JPG' }), satir({ fotograflar: '..\\..\\gizli\\a.jpg' }),
  ], turListe, ['a.jpg']);
  assert.deepStrictEqual(iyi.hatalar, []);
  assert.strictEqual(iyi.deger.tur, 'fuar');
  assert.match(tur.hatalar.join(), /Bilinmeyen tür: “Konser”/);
  assert.match(foto.hatalar.join(), /Eksik fotoğraf \(yüklenmedi\): yok\.jpg/);
  assert.match(yil.hatalar.join(), /Geçersiz yıl: “1999”/);
  assert.deepStrictEqual(ad.hatalar, []);
  assert.strictEqual(ad.deger.tur, 'dugun-nisan');
  assert.deepStrictEqual(ad.fotolar, ['a.jpg']);
  assert.deepStrictEqual(klasor.fotolar, ['a.jpg']);
  assert.match(ia.satirlariDenetle([satir({ musteri: 'X', fotograflar: '' })], turListe, [])[0].hatalar.join(), /Müşteri adı.*Fotoğraf yazılmamış/);
});

// ---- Uçlar ----
test('sayfa ve örnek CSV: giriş ister; örnek BOM\'lu, ; ayırıcılı ve okunabilir', async () => {
  const girissiz = await request(app).get('/yonetim/iceaktar');
  assert.strictEqual(girissiz.status, 302);
  const { ajan } = oturum;
  const s = await ajan.get('/yonetim/iceaktar').expect(200);
  assert.match(s.text, /href="\/yonetim\/iceaktar\/ornek\.csv"/);
  assert.match(s.text, /CSV UTF-8/);
  assert.match(s.text, /name="csv"/);
  assert.match(s.text, /name="fotolar" multiple/);
  const o = await ajan.get('/yonetim/iceaktar/ornek.csv').buffer(true).parse((res, cb) => {
    const p = []; res.on('data', (c) => p.push(c)); res.on('end', () => cb(null, Buffer.concat(p)));
  }).expect(200);
  assert.match(o.headers['content-type'], /text\/csv/);
  assert.deepStrictEqual([...o.body.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.match(o.body.toString('utf8'), /^﻿yil;sehir;musteri;etkinlik;tur;aciklama;fotograflar\r\n/);
  const okunan = ia.csvOku(o.body);
  assert.strictEqual(okunan.satirlar.length, 3);
  assert.deepStrictEqual(ia.satirlariDenetle(okunan.satirlar, await turler.liste(), ['izmir-1.jpg', 'izmir-2.jpg', 'konya-stant.jpg', 'lansman-a.jpg', 'lansman-b.jpg', 'lansman-c.jpg']).map((x) => x.hatalar), [[], [], []]);
});

const onizle = (ajan, jeton, csvBuf, fotolar = []) => {
  let r = ajan.post('/yonetim/iceaktar').field('_csrf', jeton).attach('csv', csvBuf, { filename: 'calismalar.csv', contentType: 'text/csv' });
  for (const [ad, buf] of fotolar) r = r.attach('fotolar', buf, { filename: ad, contentType: 'image/jpeg' });
  return r;
};
const belirtecAl = (html) => (html.match(/name="belirtec" value="([0-9a-f]{32})"/) || [])[1];

test('hatalı satırlı CSV: önizleme hataları gösterir, onay düğmesi yok, hiçbir şey yazılmaz', async () => {
  const { ajan, jeton } = oturum;
  const taslakOnce = (await pool.query('SELECT count(*)::int AS n FROM iceaktar_taslak')).rows[0].n;
  const r = await onizle(ajan, jeton, csv([
    BASLIK,
    ['2018', 'Bursa', ETIKET + ' Bir', 'Fuar A', 'fuar', '', 'bir.jpg'],
    ['1990', 'Ankara', ETIKET + ' İki', '', 'konser-sahnesi', '', 'iki.jpg;eksik.jpg'],
    ['', '', ETIKET + ' Üç', '', 'Fuar', '', 'uc.jpg'],
  ]), [['bir.jpg', F1], ['iki.jpg', F2], ['uc.jpg', F3]]);
  assert.strictEqual(r.status, 422);
  assert.match(r.text, /<b>1<\/b> hatalı satır/);
  assert.match(r.text, /Geçersiz yıl: “1990”/);
  assert.match(r.text, /Bilinmeyen tür: “konser-sahnesi”/);
  assert.match(r.text, /Eksik fotoğraf \(yüklenmedi\): eksik\.jpg/);
  assert.match(r.text, /y-iceaktar-satir-hatali/);
  assert.strictEqual(belirtecAl(r.text), undefined);
  assert.doesNotMatch(r.text, /Onayla ve ekle/);
  assert.strictEqual(await projeSayisi(), 0);
  assert.strictEqual((await pool.query('SELECT count(*)::int AS n FROM iceaktar_taslak')).rows[0].n, taslakOnce);

  // CSV yoksa / fotoğraf olmayan dosya
  assert.strictEqual((await ajan.post('/yonetim/iceaktar').field('_csrf', jeton)).status, 422);
  const sahte = await onizle(ajan, jeton, csv([BASLIK, ['', '', ETIKET + ' X', '', 'fuar', '', 'a.jpg']]), [['a.jpg', Buffer.from('metin dosyası, fotoğraf değil')]]);
  assert.strictEqual(sahte.status, 422);
  assert.match(sahte.text, /a\.jpg: yalnız JPEG, PNG ya da WebP/);
  // CSRF jetonu yoksa 403
  await ajan.post('/yonetim/iceaktar').attach('csv', csv([BASLIK]), { filename: 'a.csv', contentType: 'text/csv' }).expect(403);
});

test('3 satır + fotoğraflar: önizle → onayla; kapak + galeri doğru; aynı belirteç ikinci kez kullanılamaz', async () => {
  const { ajan, jeton } = oturum;
  const r = await onizle(ajan, jeton, csv([
    BASLIK,
    ['2018', 'Bursa', ETIKET + ' Bir', 'Fuar A', 'fuar', 'Açıklama; noktalı virgüllü', 'bir.jpg;iki.jpg'],
    ['', 'İzmir', ETIKET + ' İki', '', 'Fuar', '', 'UC.JPG'],
    ['2024', '', ETIKET + ' Üç', 'Lansman', 'fuar', '', 'iki.jpg|dort.jpg|bir.jpg'],
  ]), [
    ['bir.jpg', F1], ['iki.jpg', F2], ['uc.jpg', F3], ['dort.jpg', F4], ['kullanilmayan.jpg', F1],
  ]);
  assert.strictEqual(r.status, 200, r.text.slice(0, 300));
  assert.match(r.text, /<b>3<\/b> satır · <b>6<\/b> fotoğraf/);
  assert.match(r.text, /CSV&#39;de geçmeyen 1 fotoğraf eklenmeyecek: kullanilmayan\.jpg|CSV'de geçmeyen 1 fotoğraf eklenmeyecek: kullanilmayan\.jpg/);
  assert.match(r.text, /Onayla ve ekle \(3 çalışma\)/);
  const belirtec = belirtecAl(r.text);
  assert.ok(belirtec);
  assert.strictEqual(await projeSayisi(), 0, 'önizleme veritabanına çalışma yazmaz');
  const taslakFoto = (await pool.query('SELECT ad FROM iceaktar_taslak_foto WHERE belirtec = $1 ORDER BY sira', [belirtec])).rows.map((x) => x.ad);
  assert.deepStrictEqual(taslakFoto.sort(), ['bir.jpg', 'dort.jpg', 'iki.jpg', 'uc.jpg']);

  // Başka yönetici bu belirteci kullanamaz
  const baska = request.agent(app);
  const g = await baska.get('/yonetim/giris');
  await baska.post('/yonetim/giris').type('form').send({ _csrf: jetonu(g.text), eposta: gecici.eposta, sifre: gecici.sifre }).expect(302);
  const bj = jetonu((await baska.get('/yonetim/iceaktar')).text);
  await baska.post('/yonetim/iceaktar/onayla').type('form').send({ _csrf: bj, belirtec }).expect(409);
  assert.strictEqual(await projeSayisi(), 0);

  const onay = await ajan.post('/yonetim/iceaktar/onayla').type('form').send({ _csrf: jeton, belirtec });
  assert.strictEqual(onay.status, 302);
  assert.strictEqual(onay.headers.location, '/yonetim/projeler');
  const { rows } = await pool.query(
    `SELECT p.id, p.musteri, p.etkinlik, p.sehir, p.yil, p.tur, p.aciklama, p.gorsel_tip, substring(p.gorsel from 9 for 4) AS imza,
            p.gorsel_kucuk IS NOT NULL AS kucuk, (SELECT count(*)::int FROM proje_fotolar f WHERE f.proje_id = p.id) AS galeri
       FROM projeler p WHERE p.musteri LIKE $1 ORDER BY p.id`, [ETIKET + '%']);
  assert.strictEqual(rows.length, 3);
  assert.deepStrictEqual(rows.map((x) => [x.musteri.slice(ETIKET.length + 1), x.yil, x.tur, x.galeri]),
    [['Bir', 2018, 'fuar', 1], ['İki', null, 'fuar', 0], ['Üç', 2024, 'fuar', 2]]);
  assert.strictEqual(rows[0].aciklama, 'Açıklama; noktalı virgüllü');
  assert.strictEqual(rows[1].sehir, 'İzmir');
  assert.strictEqual(rows[1].etkinlik, '');
  for (const x of rows) { assert.strictEqual(x.gorsel_tip, 'image/webp'); assert.strictEqual(x.imza.toString('latin1'), 'WEBP'); assert.ok(x.kucuk); }
  // Kapak CSV'deki ilk fotoğraf: 3. satırda iki.jpg = 1. satırın galerisindeki iki.jpg ile aynı bayt
  const ayni = await pool.query(
    `SELECT (SELECT md5(gorsel) FROM projeler WHERE id = $1) = (SELECT md5(gorsel) FROM proje_fotolar WHERE proje_id = $2) AS e`, [rows[2].id, rows[0].id]);
  assert.strictEqual(ayni.rows[0].e, true);
  // Galeri sayfada görünür
  const sayfa = await request(app).get('/calismalar/' + rows[2].id).expect(200);
  assert.strictEqual((sayfa.text.match(/<li><a href="[^"]+" data-galeri-ac="\d"/g) || []).length, 3);
  // Taslak silindi; ikinci onay 409, yeni çalışma eklenmez
  assert.strictEqual((await pool.query('SELECT count(*)::int AS n FROM iceaktar_taslak WHERE belirtec = $1', [belirtec])).rows[0].n, 0);
  const tekrar = await ajan.post('/yonetim/iceaktar/onayla').type('form').send({ _csrf: jeton, belirtec });
  assert.strictEqual(tekrar.status, 409);
  assert.match(tekrar.text, /zaten eklenmiş ya da süresi/);
  assert.strictEqual(await projeSayisi(), 3);
  // Geçersiz biçimli belirteç
  await ajan.post('/yonetim/iceaktar/onayla').type('form').send({ _csrf: jeton, belirtec: '../../etc/passwd' }).expect(409);
});

test('onayda bir satır yazılamazsa hiçbiri yazılmaz (tek işlem)', async () => {
  const { ajan, jeton } = oturum;
  await pool.query('INSERT INTO turler (anahtar, ad, sira) VALUES ($1, $2, 999)', [geciciTur, 'Geçici ' + geciciTur]);
  turler.temizle();
  const once = await projeSayisi();
  const r = await onizle(ajan, jeton, csv([
    BASLIK,
    ['2019', '', ETIKET + ' Yarım 1', '', 'fuar', '', 'bir.jpg'],
    ['2019', '', ETIKET + ' Yarım 2', '', 'fuar', '', 'iki.jpg'],
    ['2019', '', ETIKET + ' Yarım 3', '', geciciTur, '', 'uc.jpg'],
  ]), [['bir.jpg', F1], ['iki.jpg', F2], ['uc.jpg', F3], ['../../kotu.jpg', F4]]);
  assert.strictEqual(r.status, 200, r.text.slice(0, 300));
  const belirtec = belirtecAl(r.text);
  // Yol geçişli dosya adı yalnız ad olarak kalır (diske yazılmaz; CSV'de geçmediği için taslağa da girmez)
  assert.match(r.text, /eklenmeyecek: kotu\.jpg/);
  // Önizlemeden sonra 3. satırın türü silinir: onayda 3. satır yabancı anahtara takılır
  await pool.query('DELETE FROM turler WHERE anahtar = $1', [geciciTur]);
  turler.temizle();
  const onay = await ajan.post('/yonetim/iceaktar/onayla').type('form').send({ _csrf: jeton, belirtec });
  assert.strictEqual(onay.status, 409);
  assert.match(onay.text, /hiçbir çalışma eklenmedi/);
  assert.strictEqual(await projeSayisi(), once, '1. ve 2. satır da eklenmemeli');
});
