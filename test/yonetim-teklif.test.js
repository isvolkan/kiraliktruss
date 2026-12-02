// Yönetim: teklif talepleri (listele, ayrıntı, durum + not, okunmadı, sil, CSV) ve teklif işlem günlüğü.
// P0'da yonetim.test.js, akislar.test.js ve islem-kaydi.test.js'ten taşındı (iddialar aynı). Sahibi: P2.
// Çalıştırma: npm test   (yerel veritabanı çalışıyor, npm run seed yapılmış ve göçler uygulanmış olmalı)
require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const pool = require('../db/pool');
const kayitIzle = require('./kayit-temizle'); // işlem günlüğüne yazılan test kayıtları sonunda silinir
const { app, girisYap, geciciYonetici } = require('./yardimci/yonetim');

const ETIKET = 'TEST-teklif-' + Date.now(); // testin oluşturduğu kayıtları bulup silmek için
let kayitTemizle = async () => {};
let gecici; // işlem günlüğü testinin geçici yöneticisi (kayıtların kullanici_id'si ona bağlı denetlenir)

before(async () => {
  kayitTemizle = await kayitIzle(pool);
  gecici = await geciciYonetici(pool, ETIKET);
});

after(async () => {
  await kayitTemizle();
  await pool.query('DELETE FROM teklifler WHERE ad_soyad LIKE $1', [ETIKET + '%']);
  await gecici.sil();
  await pool.end();
});

// Giriş hız sınırı aşılmasın diye testlerin çoğu tek oturumu paylaşır
let ortak;
async function yonetici() { if (!ortak) ortak = await girisYap(); return ortak; }

async function teklifEkle(ek = '') {
  const { rows } = await pool.query(
    `INSERT INTO teklifler (ad_soyad, firma, telefon, eposta, etkinlik_turu, sehir, tarih, kvkk_onay)
     VALUES ($1, 'Deneme; "Tırnak" A.Ş.', '05321234567', 'a@ornek.com', 'Fuar standı', 'İzmir', now() + interval '7 days', true)
     RETURNING id`, [ETIKET + ek]);
  return rows[0].id;
}

function yarin() { return new Date(Date.now() + 86400000).toISOString().slice(0, 10); }

// [yonetim.test.js:159'dan]
test('yönetim: teklif açılınca okundu olur; durum ve not güncellenir; okunmamış rozeti', async () => {
  const { ajan, jeton } = await yonetici();
  const id = await teklifEkle(' Takip');

  const liste = await ajan.get('/yonetim/teklifler?q=' + encodeURIComponent(ETIKET + ' Takip'));
  assert.match(liste.text, /y-okunmamis/);
  assert.match(liste.text, /class="y-rozet"/);

  const detay = await ajan.get('/yonetim/teklifler/' + id);
  assert.strictEqual(detay.status, 200);
  assert.match(detay.text, /İzmir/);
  let { rows } = await pool.query('SELECT okundu FROM teklifler WHERE id = $1', [id]);
  assert.strictEqual(rows[0].okundu, false, 'GET ayrıntı okundu durumunu değiştirmez');
  await ajan.post(`/yonetim/teklifler/${id}/okundu`).set('X-Istek', 'fetch').type('form').send({ _csrf: jeton }).expect(200);
  ({ rows } = await pool.query('SELECT okundu FROM teklifler WHERE id = $1', [id]));
  assert.strictEqual(rows[0].okundu, true);

  // Geçersiz durum reddedilir
  const kotu = await ajan.post('/yonetim/teklifler/' + id).type('form').send({ _csrf: jeton, durum: 'uydurma' });
  assert.strictEqual(kotu.status, 422);
  assert.match(kotu.text, /Geçerli bir durum seçin/);

  await ajan.post('/yonetim/teklifler/' + id).type('form')
    .send({ _csrf: jeton, durum: 'teklif_verildi', yonetici_notu: 'Fiyat gönderildi, cuma aranacak' }).expect(302);
  ({ rows } = await pool.query('SELECT durum, yonetici_notu, guncellendi FROM teklifler WHERE id = $1', [id]));
  assert.strictEqual(rows[0].durum, 'teklif_verildi');
  assert.strictEqual(rows[0].yonetici_notu, 'Fiyat gönderildi, cuma aranacak');
  assert.ok(rows[0].guncellendi);

  await ajan.post(`/yonetim/teklifler/${id}/okunmadi`).type('form').send({ _csrf: jeton }).expect(302);
  ({ rows } = await pool.query('SELECT okundu FROM teklifler WHERE id = $1', [id]));
  assert.strictEqual(rows[0].okundu, false);

  await ajan.post(`/yonetim/teklifler/${id}/sil`).type('form').send({ _csrf: jeton }).expect(302);
  const s = await pool.query('SELECT 1 FROM teklifler WHERE id = $1', [id]);
  assert.strictEqual(s.rowCount, 0);
});

// [yonetim.test.js:194'ten]
test('yönetim: teklifler CSV (UTF-8 BOM, ; ayırıcı, Türkçe karakter, tırnak kaçışı)', async () => {
  const { ajan } = await yonetici();
  await teklifEkle(' CSV Şükrü');
  const r = await ajan.get('/yonetim/teklifler.csv?q=' + encodeURIComponent(ETIKET + ' CSV')).buffer(true).parse((res, cb) => {
    const parcalar = [];
    res.on('data', (p) => parcalar.push(p));
    res.on('end', () => cb(null, Buffer.concat(parcalar)));
  });
  assert.strictEqual(r.status, 200);
  assert.match(r.headers['content-type'], /^text\/csv; charset=utf-8/);
  assert.match(r.headers['content-disposition'], /attachment; filename="teklifler-\d{4}-\d{2}-\d{2}\.csv"/);
  const govde = r.body;
  assert.deepStrictEqual([...govde.subarray(0, 3)], [0xef, 0xbb, 0xbf]); // BOM
  const metin = govde.toString('utf8').slice(1);
  const satirlar = metin.trim().split('\r\n');
  assert.match(satirlar[0], /^No;Geliş;Ad soyad;Firma;Telefon/);
  assert.strictEqual(satirlar.length, 2);
  assert.ok(satirlar[1].includes(ETIKET + ' CSV Şükrü'));
  assert.ok(satirlar[1].includes('"Deneme; ""Tırnak"" A.Ş."'));
  assert.ok(satirlar[1].includes('0532 123 45 67'));
});

// [akislar.test.js:82'den]
test('teklif CRUD: ziyaretçi ekler, yönetici listeler, günceller, siler', async () => {
  const r = await request(app).post('/teklif').type('form').send({
    ad_soyad: ETIKET + ' Deneme', firma: 'Test A.Ş.', telefon: '0532 123 45 67', eposta: 'test@example.com',
    etkinlik_turu: 'Fuar standı', sehir: 'İstanbul', tarih: yarin(), gun_sayisi: '3', metretul: '48', kurulum: 'on', kvkk: 'on',
  });
  assert.strictEqual(r.status, 302);
  const { rows } = await pool.query('SELECT id, durum, metretul FROM teklifler WHERE ad_soyad = $1', [ETIKET + ' Deneme']);
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].metretul, 48);
  const id = rows[0].id;

  const { ajan } = await yonetici();
  const liste = await ajan.get('/yonetim/teklifler');
  assert.match(liste.text, new RegExp(ETIKET));
  await ajan.post('/yonetim/teklifler/' + id).type('form').send({ _csrf: ajan.jeton, durum: 'arandi', yonetici_notu: 'Arandı, çizim bekleniyor' }).expect(302);
  const g = await pool.query('SELECT durum, yonetici_notu FROM teklifler WHERE id = $1', [id]);
  assert.strictEqual(g.rows[0].durum, 'arandi');
  await ajan.post('/yonetim/teklifler/' + id + '/sil').type('form').send({ _csrf: ajan.jeton }).expect(302);
  const s = await pool.query('SELECT 1 FROM teklifler WHERE id = $1', [id]);
  assert.strictEqual(s.rowCount, 0);
});

// [islem-kaydi.test.js:104'ten]
const kayitlar = async (kosul, deger) => (await pool.query(`SELECT * FROM islem_kayitlari WHERE ${kosul} ORDER BY id`, [deger])).rows;
test('kayıt: teklif açılınca bir kez "okundu", durum değişince "eski → yeni", aynı durumda kayıt yok, silinince ona ait kayıtlar silinir, silme kaydı adsızdır', async () => {
  const { ajan, jeton } = await girisYap(gecici.eposta, gecici.sifre);
  const yonId = gecici.id;
  const { rows: [{ id }] } = await pool.query(
    `INSERT INTO teklifler (ad_soyad, telefon, eposta, etkinlik_turu, sehir, tarih, kvkk_onay)
     VALUES ($1, '05329998877', 'gizli-ziyaretci@ornek.com', 'Fuar standı', 'İzmir', now() + interval '7 days', true) RETURNING id`,
    [ETIKET + ' Ali Veli']);

  await ajan.get('/yonetim/teklifler/' + id).expect(200);
  assert.strictEqual((await kayitlar(`teklif_id = $1 AND tur = 'teklif_okundu'`, id)).length, 0, 'GET kayıt üretmez');
  await ajan.post(`/yonetim/teklifler/${id}/okundu`).set('X-Istek', 'fetch').type('form').send({ _csrf: jeton }).expect(200);
  await ajan.post(`/yonetim/teklifler/${id}/okundu`).set('X-Istek', 'fetch').type('form').send({ _csrf: jeton }).expect(200); // ikinci POST kayıt üretmez
  const okundu = await kayitlar(`teklif_id = $1 AND tur = 'teklif_okundu'`, id);
  assert.strictEqual(okundu.length, 1);
  assert.strictEqual(okundu[0].kullanici_id, yonId);

  const gonder = (durum, not = '') => ajan.post('/yonetim/teklifler/' + id).type('form').send({ _csrf: jeton, durum, yonetici_notu: not }).expect(302);
  await gonder('arandi');
  const d1 = await kayitlar(`teklif_id = $1 AND tur = 'teklif_durum'`, id);
  assert.strictEqual(d1.length, 1);
  assert.match(d1[0].mesaj, /Yeni → Arandı/);
  assert.match(d1[0].mesaj, new RegExp(ETIKET + ' Ali Veli'));

  await gonder('arandi'); // aynı durum: yeni kayıt yok
  assert.strictEqual((await kayitlar(`teklif_id = $1 AND tur = 'teklif_durum'`, id)).length, 1);
  assert.strictEqual((await kayitlar(`teklif_id = $1 AND tur = 'teklif_not'`, id)).length, 0);

  await gonder('teklif_verildi', 'Gizli not metni: 0532 111 22 33'); // durum + not değişti
  const d2 = await kayitlar(`teklif_id = $1 AND tur = 'teklif_durum'`, id);
  assert.strictEqual(d2.length, 2);
  assert.match(d2[1].mesaj, /Arandı → Teklif verildi/);
  assert.strictEqual((await kayitlar(`teklif_id = $1 AND tur = 'teklif_not'`, id)).length, 1);

  // Kişisel veri: ziyaretçinin telefonu / e-postası ve not metni günlükte yok
  const hepsi = (await kayitlar('teklif_id = $1', id)).map((k) => k.mesaj).join('\n');
  assert.doesNotMatch(hepsi, /05329998877|gizli-ziyaretci|Gizli not metni|0532/);

  // Ayrıntı sayfasında geçmiş çizelgesi
  const sayfa = await ajan.get('/yonetim/teklifler/' + id);
  assert.match(sayfa.text, /id="gecmis-baslik"/);
  // Panelde ok yok: "Arandı → Teklif verildi" kaydı "Teklif verildi (önce: Arandı)" olarak yazılır
  assert.match(sayfa.text, /Teklif verildi \(önce: Arandı\)/);
  assert.doesNotMatch(sayfa.text.match(/<section class="y-tk-gecmis"[\s\S]*?<\/section>/)[0], /→/);

  // KVKK: silinince o teklife ait tüm günlük satırları da silinir; silme kaydı adsızdır
  const once = (await pool.query('SELECT count(*)::int AS n FROM islem_kayitlari WHERE teklif_id = $1', [id])).rows[0].n;
  assert.ok(once >= 4, 'silmeden önce kayıtlar vardı: ' + once);
  await ajan.post(`/yonetim/teklifler/${id}/sil`).type('form').send({ _csrf: jeton }).expect(302);
  assert.strictEqual((await pool.query('SELECT count(*)::int AS n FROM islem_kayitlari WHERE teklif_id = $1', [id])).rows[0].n, 0, 'o teklif_id ile kayıt kalmamalı');
  assert.strictEqual((await pool.query('SELECT count(*)::int AS n FROM islem_kayitlari WHERE mesaj LIKE $1', [`%${ETIKET} Ali Veli%`])).rows[0].n, 0, 'günlükte ad kalmamalı');
  const silme = (await pool.query("SELECT mesaj FROM islem_kayitlari WHERE tur = 'teklif_silindi' AND mesaj = $1", [`Teklif No. ${id} silindi`])).rows;
  assert.strictEqual(silme.length, 1, 'adsız silme kaydı yazılmalı');
});

test('P2 teklifler: okunmamış sayacı süzgeçle aynı where koşulunu kullanır', async () => {
  const { ajan } = await yonetici();
  const okunmamisId = await teklifEkle(' SuzgecOkunmamis');
  const okunmusId = await teklifEkle(' SuzgecOkunmus');
  await pool.query(`UPDATE teklifler SET okundu = true, durum = 'arandi' WHERE id = $1`, [okunmusId]);

  // Boş arama: genel okunmamış olsa bile sonuç satırında "okunmamış" yazmaz
  const bos = await ajan.get('/yonetim/teklifler?q=' + encodeURIComponent(ETIKET + ' HicYokBoylesi'));
  assert.strictEqual(bos.status, 200);
  const bosSonuc = bos.text.match(/<p class="y-sonuc">[\s\S]*?<\/p>/)[0];
  assert.match(bosSonuc, /<b>0<\/b> teklif/);
  assert.doesNotMatch(bosSonuc, /okunmamış/);

  // Süzgeçte yalnız okunmuş kayıt varken okunmamış sayısı 0 (yazmaz)
  const arandi = await ajan.get('/yonetim/teklifler?durum=arandi&q=' + encodeURIComponent(ETIKET + ' SuzgecOkunmus'));
  const arandiSonuc = arandi.text.match(/<p class="y-sonuc">[\s\S]*?<\/p>/)[0];
  assert.match(arandiSonuc, /<b>1<\/b> teklif/);
  assert.doesNotMatch(arandiSonuc, /okunmamış/);

  // Okunmamış kaydı arayınca 1 okunmamış yazar
  const yeni = await ajan.get('/yonetim/teklifler?q=' + encodeURIComponent(ETIKET + ' SuzgecOkunmamis'));
  const yeniSonuc = yeni.text.match(/<p class="y-sonuc">[\s\S]*?<\/p>/)[0];
  assert.match(yeniSonuc, /<b>1<\/b> teklif/);
  assert.match(yeniSonuc, /1 okunmamış/);

  await pool.query('DELETE FROM teklifler WHERE id = ANY($1::int[])', [[okunmamisId, okunmusId]]);
});

test('P2 teklifler: "3D Planlı" etiketi planlı teklifte görünür, plansız teklifte görünmez', async () => {
  const P = require('../lib/planlayici');
  const { ajan } = await yonetici();
  const planliId = await teklifEkle(' Planli');
  const plansizId = await teklifEkle(' Plansiz');
  const { id: planId } = await P.planKaydet({ kalip: 'kale', en: '6', yukseklik: '4', profil: '0' });
  await P.teklifeBagla(planliId, planId);
  try {
    const p1 = await ajan.get('/yonetim/teklifler?q=' + encodeURIComponent(ETIKET + ' Planli'));
    assert.match(p1.text, /y-rozet-plan">3D Planlı</);

    const p2 = await ajan.get('/yonetim/teklifler?q=' + encodeURIComponent(ETIKET + ' Plansiz'));
    assert.doesNotMatch(p2.text, /3D Planlı/);
  } finally {
    await pool.query('DELETE FROM planlayici_planlar WHERE id = $1', [planId]);
    await pool.query('DELETE FROM teklifler WHERE id = ANY($1::int[])', [[planliId, plansizId]]);
  }
});

test('P2 teklif ayrıntısı: tek formda 4 durum düğmesi notu birlikte kaydeder; wa.me yalnız cep numarasında; mailto gövdesinde No. yazar; sil ayrı bölümde', async () => {
  const { ajan, jeton } = await yonetici();
  const cepId = await teklifEkle(' CepDetay');
  const { rows: [sabit] } = await pool.query(
    `INSERT INTO teklifler (ad_soyad, telefon, eposta, etkinlik_turu, sehir, tarih, kvkk_onay)
     VALUES ($1, '02125554433', 'sabit@ornek.com', 'Kongre / toplantı', 'Ankara', now() + interval '10 days', true) RETURNING id`,
    [ETIKET + ' SabitDetay']);

  const cepSayfa = await ajan.get('/yonetim/teklifler/' + cepId);
  assert.strictEqual(cepSayfa.status, 200);
  // 4 durum düğmesi + Notu kaydet düğmesi aynı formda (button[name="durum"])
  assert.strictEqual((cepSayfa.text.match(/class="y-durum-btn" type="submit" name="durum"/g) || []).length, 4);
  assert.match(cepSayfa.text, /name="durum" value="yeni">Notu kaydet<\/button>/);
  // wa.me cep numarasında hazır metinle görünür
  assert.match(cepSayfa.text, new RegExp(`href="https://wa\\.me/905321234567\\?text=[^"]*No\\.%20${cepId}`));
  // mailto konu ve gövdesinde No. yazar
  assert.match(cepSayfa.text, new RegExp(`href="mailto:a@ornek\\.com\\?subject=[^"]*No\\.%20${cepId}[^"]*&(?:amp;)?body=[^"]*No\\.%20${cepId}`));
  // Sil ayrı formda (düğmesi form="tk-sil" ile takip satırında) ve <dialog> onayıyla
  assert.match(cepSayfa.text, /<form id="tk-sil" class="y-tehlike-alan"[^>]*data-onay=/);
  assert.match(cepSayfa.text, /type="submit" form="tk-sil">Teklifi sil</);
  // Masaüstü numara kopyala düğmesi ve mobil yapışık eylem çubuğu
  assert.match(cepSayfa.text, /data-kopyala="0532 123 45 67"/);
  assert.match(cepSayfa.text, /class="y-eylem-cubuk y-teklif-cubuk"/);

  // Durum düğmesine basılınca not da kaydedilir
  await ajan.post('/yonetim/teklifler/' + cepId).type('form')
    .send({ _csrf: jeton, durum: 'arandi', yonetici_notu: 'Arandı, çizim istendi' }).expect(302);
  const g = (await pool.query('SELECT durum, yonetici_notu FROM teklifler WHERE id = $1', [cepId])).rows[0];
  assert.strictEqual(g.durum, 'arandi');
  assert.strictEqual(g.yonetici_notu, 'Arandı, çizim istendi');

  // Sabit hatta wa.me bağlantısı çıkmaz, mailto gövdesinde No. yazar
  const sabitSayfa = await ajan.get('/yonetim/teklifler/' + sabit.id);
  assert.strictEqual(sabitSayfa.status, 200);
  assert.doesNotMatch(sabitSayfa.text, /wa\.me/);
  assert.match(sabitSayfa.text, new RegExp(`href="mailto:sabit@ornek\\.com\\?subject=[^"]*No\\.%20${sabit.id}[^"]*&(?:amp;)?body=[^"]*No\\.%20${sabit.id}`));

  await pool.query('DELETE FROM teklifler WHERE id = ANY($1::int[])', [[cepId, sabit.id]]);
});

test('güvenlik: PostgreSQL integer sınırını aşan kimlikler 500 değil 404 döner; yönlendirme süzgeci yalnız bilinen parametreleri korur', async () => {
  const { ajan, jeton } = await yonetici();
  assert.strictEqual((await ajan.get('/yonetim/teklifler/999999999999')).status, 404);
  assert.strictEqual((await ajan.get('/yonetim/projeler/999999999999/duzenle')).status, 404);
  assert.strictEqual((await ajan.get('/yonetim/projeler?yil=999999999999')).status, 200);

  const id = await teklifEkle(' Yonlendir');
  try {
    const r = await ajan.post(`/yonetim/teklifler/${id}?durum=yeni&q=ankara&kotu=1&sayfa=2`).type('form')
      .send({ _csrf: jeton, durum: 'arandi', yonetici_notu: '' });
    assert.strictEqual(r.status, 302);
    assert.strictEqual(r.headers.location, `/yonetim/teklifler/${id}?durum=yeni&q=ankara&sayfa=2`);
  } finally {
    await pool.query('DELETE FROM teklifler WHERE id = $1', [id]);
  }
});

