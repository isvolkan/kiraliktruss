// Yönetim: çalışmalar (/yonetim/projeler: ekle, süz, düzenle, sil; fotoğraf işleme ve hataları) ve çalışma işlem günlüğü.
// P0'da yonetim.test.js, akislar.test.js ve islem-kaydi.test.js'ten taşındı (iddialar aynı). Sahibi: P3.
// Çalıştırma: npm test   (yerel veritabanı çalışıyor, npm run seed yapılmış ve göçler uygulanmış olmalı)
require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const request = require('supertest');
const pool = require('../db/pool');
const kayitIzle = require('./kayit-temizle'); // işlem günlüğüne yazılan test kayıtları sonunda silinir
const { app, girisYap, geciciYonetici } = require('./yardimci/yonetim');
const vitrin = require('../lib/vitrin');
const fs = require('fs');

const ETIKET = 'TEST-calisma-' + Date.now(); // testin oluşturduğu kayıtları bulup silmek için
const FOTO = path.join(__dirname, '..', 'veri', 'eski-gorseller', '1543314354_ari-makina-foteg-2013.jpg');
let kayitTemizle = async () => {};
let gecici; // işlem günlüğü testinin geçici yöneticisi

before(async () => {
  kayitTemizle = await kayitIzle(pool);
  gecici = await geciciYonetici(pool, ETIKET);
});

after(async () => {
  await kayitTemizle();
  await pool.query('DELETE FROM projeler WHERE musteri LIKE $1', [ETIKET + '%']);
  await gecici.sil();
  await pool.end();
});

// Giriş hız sınırı aşılmasın diye testlerin çoğu tek oturumu paylaşır
let ortak;
async function yonetici() { if (!ortak) ortak = await girisYap(); return ortak; }

// [yonetim.test.js:100'den]
test('yönetim: proje ekle (fotoğraf WebP + küçük boy), süz, düzenle, sil', async () => {
  const { ajan, jeton } = await yonetici();

  // Doğrulama: hatalar alan altında, girilen değer korunur
  const eksik = await ajan.post('/yonetim/projeler')
    .field('_csrf', jeton).field('musteri', ETIKET + ' Firma').field('yil', '1990').field('tur', 'fuar');
  assert.strictEqual(eksik.status, 422);
  assert.match(eksik.text, /Yıl 2000–2100 arası olmalı/);
  assert.match(eksik.text, /Bir fotoğraf seçin/);
  assert.match(eksik.text, new RegExp(`value="${ETIKET} Firma"`));

  await ajan.post('/yonetim/projeler')
    .field('_csrf', jeton).field('musteri', ETIKET + ' Firma').field('etkinlik', 'Deneme Fuarı').field('sehir', 'İstanbul')
    .field('yil', '2026').field('tur', 'fuar').attach('gorsel', FOTO).expect(302);
  const { rows } = await pool.query(
    `SELECT id, gorsel_tip, octet_length(gorsel_kucuk) AS kucuk, substring(gorsel from 9 for 4) AS imza
     FROM projeler WHERE musteri = $1`, [ETIKET + ' Firma']);
  assert.strictEqual(rows.length, 1);
  const { id } = rows[0];
  // lib/gorsel.js: tam boy WebP'ye çevrildi, küçük boy üretildi
  assert.strictEqual(rows[0].gorsel_tip, 'image/webp');
  assert.strictEqual(rows[0].imza.toString('latin1'), 'WEBP');
  assert.ok(rows[0].kucuk > 0);

  // Arama + yıl + tür süzgeci
  const bulunan = await ajan.get(`/yonetim/projeler?q=${encodeURIComponent(ETIKET)}&yil=2026&tur=fuar`);
  assert.match(bulunan.text, /<b>1<\/b> çalışma bulundu/);
  const bos = await ajan.get(`/yonetim/projeler?q=${encodeURIComponent(ETIKET)}&tur=kurumsal`);
  assert.match(bos.text, /<b>0<\/b> çalışma bulundu/);
  // Dizi gelen sorgu parametresi 500 vermez
  await ajan.get('/yonetim/projeler?q=a&q=b&sayfa=x').expect(200);

  // Düzenleme sayfasında mevcut fotoğraf önizlemesi ve canlı önizleme kabuğu
  const duzen = await ajan.get(`/yonetim/projeler/${id}/duzenle`);
  assert.match(duzen.text, new RegExp(`/gorsel/${id}\\?boy=kucuk`));
  assert.match(duzen.text, new RegExp(`/yonetim/onizleme/kabuk/calisma\\?genislik=1440&amp;id=${id}`));
  assert.match(duzen.text, /sandbox="allow-same-origin"/);
  assert.doesNotMatch(duzen.text, /Ana sayfada göster/i);

  // Fotoğrafsız güncelleme: eski fotoğraf korunur
  await ajan.post('/yonetim/projeler/' + id)
    .field('_csrf', jeton).field('musteri', ETIKET + ' Firma').field('etkinlik', 'Güncel Fuar').field('yil', '2025')
    .field('tur', 'etkinlik').expect(302);
  const g = await pool.query('SELECT etkinlik, yil, tur, gorsel IS NOT NULL AS foto FROM projeler WHERE id = $1', [id]);
  assert.deepStrictEqual(g.rows[0], { etkinlik: 'Güncel Fuar', yil: 2025, tur: 'etkinlik', foto: true });

  await ajan.post(`/yonetim/projeler/${id}/sil`).type('form').send({ _csrf: jeton }).expect(302);
  const s = await pool.query('SELECT 1 FROM projeler WHERE id = $1', [id]);
  assert.strictEqual(s.rowCount, 0);
});

// [yonetim.test.js:148'den]
test('yönetim: içeriği fotoğraf olmayan .jpg reddedilir (dosya imzası)', async () => {
  const { ajan, jeton } = await yonetici();
  const r = await ajan.post('/yonetim/projeler')
    .field('_csrf', jeton).field('musteri', ETIKET + ' Sahte').field('tur', 'fuar')
    .attach('gorsel', Buffer.from('Bu bir metin dosyası, fotoğraf değil.'), { filename: 'tatil.jpg', contentType: 'image/jpeg' });
  assert.strictEqual(r.status, 422);
  assert.match(r.text, /dosyanın içeriği fotoğraf değil/);
  const { rowCount } = await pool.query('SELECT 1 FROM projeler WHERE musteri = $1', [ETIKET + ' Sahte']);
  assert.strictEqual(rowCount, 0);
});

// [akislar.test.js:120'den]
test('proje CRUD: ekle (fotoğraflı), listele, güncelle, sil', async () => {
  const { ajan } = await yonetici();
  const foto = FOTO;

  // Fotoğrafsız ekleme reddedilmeli (doğrulama)
  const eksik = await ajan.post('/yonetim/projeler').field('_csrf', ajan.jeton).field('musteri', ETIKET + ' CRUD').field('etkinlik', 'Deneme Fuarı').field('tur', 'fuar');
  assert.strictEqual(eksik.status, 422);

  await ajan.post('/yonetim/projeler').field('_csrf', ajan.jeton)
    .field('musteri', ETIKET + ' CRUD').field('etkinlik', 'Deneme Fuarı').field('sehir', 'İstanbul')
    .field('yil', '2026').field('tur', 'fuar').attach('gorsel', foto).expect(302);
  const { rows } = await pool.query('SELECT id FROM projeler WHERE musteri = $1', [ETIKET + ' CRUD']);
  assert.strictEqual(rows.length, 1);
  const id = rows[0].id;

  const liste = await ajan.get('/yonetim/projeler?q=' + encodeURIComponent(ETIKET));
  assert.match(liste.text, new RegExp(ETIKET));

  // Fotoğraf göndermeden güncelle: eski fotoğraf korunmalı
  await ajan.post('/yonetim/projeler/' + id).field('_csrf', ajan.jeton)
    .field('musteri', ETIKET + ' CRUD').field('etkinlik', 'Güncel Fuar').field('yil', '2025').field('tur', 'etkinlik').expect(302);
  const g = await pool.query('SELECT etkinlik, yil, tur, gorsel IS NOT NULL AS foto FROM projeler WHERE id = $1', [id]);
  assert.deepStrictEqual(g.rows[0], { etkinlik: 'Güncel Fuar', yil: 2025, tur: 'etkinlik', foto: true });

  // Halka açık detay sayfasında görünüyor
  const detay = await request(app).get('/calismalar/' + id);
  assert.match(detay.text, /Güncel Fuar/);

  await ajan.post('/yonetim/projeler/' + id + '/sil').type('form').send({ _csrf: ajan.jeton }).expect(302);
  const s = await pool.query('SELECT 1 FROM projeler WHERE id = $1', [id]);
  assert.strictEqual(s.rowCount, 0);
});

// [akislar.test.js:171'den]
test('fotoğraf yükleme hataları form hatası olarak döner (500 değil)', async () => {
  const { ajan } = await yonetici();
  const buyuk = Buffer.alloc(3 * 1024 * 1024 + 10, 0xff);
  const r1 = await ajan.post('/yonetim/projeler').field('_csrf', ajan.jeton).field('musteri', ETIKET + ' Buyuk').field('tur', 'fuar')
    .attach('gorsel', buyuk, { filename: 'buyuk.jpg', contentType: 'image/jpeg' });
  assert.strictEqual(r1.status, 422);
  assert.match(r1.text, /en fazla 3 MB/);
  const { rows } = await pool.query('SELECT id FROM projeler LIMIT 1');
  const r2 = await ajan.post('/yonetim/projeler/' + rows[0].id).field('_csrf', ajan.jeton).field('musteri', 'X Firma').field('tur', 'fuar')
    .attach('gorsel', Buffer.from('merhaba'), { filename: 'not.txt', contentType: 'text/plain' });
  assert.strictEqual(r2.status, 422);
  assert.match(r2.text, /Yalnız JPEG, PNG ya da WebP/);
  const g = await pool.query('SELECT musteri FROM projeler WHERE id = $1', [rows[0].id]);
  assert.notStrictEqual(g.rows[0].musteri, 'X Firma'); // hatalı istek kaydı değiştirmemeli
});

// [islem-kaydi.test.js:150'den]
const kayitlar = async (kosul, deger) => (await pool.query(`SELECT * FROM islem_kayitlari WHERE ${kosul} ORDER BY id`, [deger])).rows;
test('kayıt: proje eklenince / güncellenince / silinince kayıt yazılır; proje silinse de kayıt kalır', async () => {
  const { ajan, jeton } = await girisYap(gecici.eposta, gecici.sifre);
  await ajan.post('/yonetim/projeler').field('_csrf', jeton).field('musteri', ETIKET + ' Firma Günlük').field('etkinlik', 'Günlük Fuarı')
    .field('yil', '2026').field('tur', 'fuar').attach('gorsel', FOTO).expect(302);
  const { id } = (await pool.query('SELECT id FROM projeler WHERE musteri = $1', [ETIKET + ' Firma Günlük'])).rows[0];
  const ek = await kayitlar(`proje_id = $1 AND tur = 'proje_eklendi'`, id);
  assert.strictEqual(ek.length, 1);
  assert.match(ek[0].mesaj, /Günlük Fuarı/);

  await ajan.post('/yonetim/projeler/' + id).field('_csrf', jeton).field('musteri', ETIKET + ' Firma Günlük').field('etkinlik', 'Yeni Ad').field('tur', 'fuar').expect(302);
  assert.strictEqual((await kayitlar(`proje_id = $1 AND tur = 'proje_guncellendi'`, id)).length, 1);

  await ajan.post(`/yonetim/projeler/${id}/sil`).type('form').send({ _csrf: jeton }).expect(302);
  assert.strictEqual((await pool.query('SELECT 1 FROM projeler WHERE id = $1', [id])).rowCount, 0);
  const kalan = (await pool.query('SELECT tur, proje_id FROM islem_kayitlari WHERE mesaj LIKE $1 ORDER BY id', [`%${ETIKET} Firma Günlük%`])).rows;
  assert.deepStrictEqual(kalan.map((k) => k.tur), ['proje_eklendi', 'proje_guncellendi', 'proje_silindi']);
  assert.ok(kalan.every((k) => k.proje_id === null), 'silinen projeye bağlantı kalmamalı, kayıt kalmalı');
});

test('P3 çalışmalar listesi: "Sitede: …" rozeti, satırda Sil formu yok, şehir tekrarı yok, sabit renk yok', async () => {
  const { ajan, jeton } = await yonetici();

  // 1) Sitede görünen bir çalışmayı listede bul ve "Sitede" rozetini doğrula
  const sitedekiler = await vitrin.sitedekiler();
  const [sitedeId, yerler] = sitedekiler.entries().next().value || [];
  assert.ok(sitedeId, 'sitede en az bir çalışma olmalı');
  const sitedeMusteri = (await pool.query('SELECT musteri FROM projeler WHERE id = $1', [sitedeId])).rows[0].musteri;
  const acilisListe = await ajan.get('/yonetim/projeler?q=' + encodeURIComponent(sitedeMusteri));
  assert.strictEqual(acilisListe.status, 200);
  assert.match(acilisListe.text, new RegExp(`class="y-cal-sitede">[^<]*${yerler[0]}`), 'sitede görünen çalışmanın "Sitede" sütununda yeri yazar');
  assert.doesNotMatch(acilisListe.text, /\/projeler\/\d+\/sil/, 'liste satırında Sil formu yoktur');
  assert.doesNotMatch(acilisListe.text, /Ana sayfa/, 'ölü Ana sayfa sütunu yoktur');

  // 2) Etkinlik ve şehir aynıysa ("İstanbul" · "İstanbul") tekrar etmez
  await ajan.post('/yonetim/projeler')
    .field('_csrf', jeton).field('musteri', ETIKET + ' Tekrar').field('etkinlik', 'İstanbul').field('sehir', 'İstanbul')
    .field('yil', '2024').field('tur', 'fuar').attach('gorsel', FOTO).expect(302);
  const { id } = (await pool.query('SELECT id FROM projeler WHERE musteri = $1', [ETIKET + ' Tekrar'])).rows[0];
  try {
    const r = await ajan.get('/yonetim/projeler?q=' + encodeURIComponent(ETIKET + ' Tekrar'));
    assert.strictEqual(r.status, 200);
    // A yönü tablosu: etkinlik şehirle aynıysa Etkinlik sütunu boş (—), şehir ve yıl kendi sütununda
    assert.match(r.text, /class="y-cal-etkinlik y-cal-yok">—</, 'boş etkinlik hücresi telefonda gizlenmek üzere işaretli');
    assert.match(r.text, /data-etiket="Şehir">İstanbul</);
    assert.match(r.text, /data-etiket="Yıl" class="y-sayi">2024</);
    assert.doesNotMatch(r.text, /İstanbul\s*·\s*İstanbul/, 'şehir adı iki kez yazılmaz');
    assert.doesNotMatch(r.text, /\/projeler\/\d+\/sil/);

    // Sil yalnız düzenleme sayfasında, onay penceresi işaretiyle
    const duz = await ajan.get(`/yonetim/projeler/${id}/duzenle`);
    assert.match(duz.text, new RegExp(`action="/yonetim/projeler/${id}/sil"[^>]*data-onay=`));
  } finally {
    await pool.query('DELETE FROM projeler WHERE id = $1', [id]);
  }

  // 3) Yeni çalışma sayfası: yer tutuculu önizleme, fotoğraf üstte, sabit renk yok
  const yeni = await ajan.get('/yonetim/projeler/yeni');
  assert.strictEqual(yeni.status, 200);
  assert.match(yeni.text, /\/yonetim\/onizleme\/kabuk\/calisma\?genislik=1440"/);
  assert.match(yeni.text, /data-izle/);
  assert.match(yeni.text, /\/css\/y-calisma\.css/);
  // Dosya alanları DOM'da metin alanlarından SONRA (multer sınırı metni kesmesin), ekranda yine üstte (CSS order)
  assert.ok(yeni.text.indexOf('id="gorsel"') > yeni.text.indexOf('id="musteri"'), 'dosya alanları metin alanlarından sonra');
  assert.match(yeni.text, /class="y-studyo-bolum y-cal-dosyalar"/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'y-calisma.css'), 'utf8'), /\.y-cal-ayar > \.y-cal-dosyalar \{ order: -1; \}/);
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'y-calisma.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, 'y-calisma.css sabit renk içermez');
});

test('çalışmalar telefonda: satır yüksekliği serbest, boş etkinlik gizli; düzenlemede sekmeler daralmaz', () => {
  const oku = (ad) => fs.readFileSync(path.join(__dirname, '..', 'public', 'css', ad), 'utf8');
  const telefon = oku('y-calisma.css').match(/@media \(max-width: 719\.98px\) \{[\s\S]*?\n\}/)[0];
  assert.match(telefon, /\.y-cal-tablo td, \.y-cal-tablo tbody th \{ height: auto; \}/);
  assert.match(telefon, /td\.y-cal-yok \{ display: none; \}/);
  const studyo = oku('y-onizleme.css');
  assert.match(studyo, /\.y-cal-form \.y-komuta \.y-komuta-sag \{ flex-wrap: wrap; \}/);
  assert.match(studyo, /\.y-cal-form \.y-onz-sekmeler \{ flex-shrink: 0; \}/);
});
