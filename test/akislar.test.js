// Duman testleri: yönergedeki zorunlu akışlar (sayfalar, form doğrulama, giriş koruması).
// Teklif ve çalışma CRUD testleri P0'da test/yonetim-teklif.test.js ve test/yonetim-calisma.test.js'e taşındı.
// Çalıştırma: npm test   (yerel veritabanı çalışıyor ve npm run seed yapılmış olmalı)
require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const app = require('../app');
const pool = require('../db/pool');
const kayitIzle = require('./kayit-temizle'); // işlem günlüğüne yazılan test kayıtları sonunda silinir
let kayitTemizle = async () => {};

const ETIKET = 'TEST-' + Date.now(); // testin oluşturduğu kayıtları bulup silmek için

before(async () => { kayitTemizle = await kayitIzle(pool); });

after(async () => {
  await kayitTemizle();
  await pool.query('DELETE FROM teklifler WHERE ad_soyad LIKE $1', [ETIKET + '%']);
  await pool.query('DELETE FROM projeler WHERE musteri LIKE $1', [ETIKET + '%']);
  await pool.end();
});

// Yönetim formları CSRF jetonu ister (lib/csrf.js): jeton sayfadaki gizli alandan okunur
function jetonu(html) { return html.match(/name="_csrf" value="([0-9a-f]{64})"/)[1]; }

// Giriş yapar; ajana girişten sonraki jetonu da iliştirir (ajan.jeton)
async function girisYap() {
  const ajan = request.agent(app);
  const sayfa = await ajan.get('/yonetim/giris');
  const r = await ajan.post('/yonetim/giris').type('form')
    .send({ _csrf: jetonu(sayfa.text), eposta: process.env.ADMIN_EMAIL, sifre: process.env.ADMIN_PASSWORD });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(r.headers.location, '/yonetim');
  ajan.jeton = jetonu((await ajan.get('/yonetim')).text);
  return ajan;
}

test('halka açık sayfalar açılıyor', async () => {
  for (const yol of ['/', '/calismalar', '/calismalar?gorunum=liste', '/hakkimizda', '/iletisim', '/teklif']) {
    const r = await request(app).get(yol);
    assert.strictEqual(r.status, 200, yol);
  }
  const ana = await request(app).get('/');
  assert.match(ana.text, /Truss kiralıyoruz\./);
});

test('bilinmeyen sayfa 404 döner', async () => {
  const r = await request(app).get('/yok-boyle-bir-sayfa');
  assert.strictEqual(r.status, 404);
  assert.match(r.text, /Bu sayfayı bulamadık\./);
});

test('çalışmalar süzgeci sonuçları daraltır ve SQL enjeksiyonuna dayanır', async () => {
  const hepsi = await request(app).get('/calismalar');
  const etkinlik = await request(app).get('/calismalar?tur=etkinlik');
  const say = (html) => Number(html.match(/class="sonuc-sayisi">(\d+) /)[1]);
  assert.ok(say(etkinlik.text) < say(hepsi.text));
  const kotu = await request(app).get("/calismalar?q=' OR 1=1 --");
  assert.strictEqual(kotu.status, 200);
  assert.strictEqual(say(kotu.text), 0);
});

test('proje fotoğrafı veritabanından gelir', async () => {
  const { rows } = await pool.query('SELECT id FROM projeler WHERE gorsel IS NOT NULL LIMIT 1');
  const r = await request(app).get('/gorsel/' + rows[0].id);
  assert.strictEqual(r.status, 200);
  assert.match(r.headers['content-type'], /^image\//);
});

test('teklif formu: eksik/hatalı alanlar reddedilir', async () => {
  const r = await request(app).post('/teklif').type('form')
    .send({ ad_soyad: 'A', telefon: '123', eposta: 'yanlis', etkinlik_turu: 'Yok', sehir: '', tarih: '2000-01-01' });
  assert.strictEqual(r.status, 422);
  for (const mesaj of ['Ad soyad 3–80', 'Geçerli bir telefon', 'Geçerli bir e-posta', 'Etkinlik türünü seçin', 'Tarih bugünden önce', 'aydınlatma metnini onaylayın']) {
    assert.ok(r.text.includes(mesaj), mesaj);
  }
});

test('bal küpü dolu gönderim kaydedilmez', async () => {
  await request(app).post('/teklif').type('form').send({ ad_soyad: ETIKET + ' Bot', web_sitesi: 'http://spam.example' }).expect(302);
  const { rowCount } = await pool.query('SELECT 1 FROM teklifler WHERE ad_soyad = $1', [ETIKET + ' Bot']);
  assert.strictEqual(rowCount, 0);
});

test('yönetim paneli girişsiz açılmaz, yanlış parola reddedilir', async () => {
  const r = await request(app).get('/yonetim/projeler');
  assert.strictEqual(r.status, 302);
  assert.strictEqual(r.headers.location, '/yonetim/giris');
  const ziyaretci = request.agent(app);
  const sayfa = await ziyaretci.get('/yonetim/giris');
  const y = await ziyaretci.post('/yonetim/giris').type('form').send({ _csrf: jetonu(sayfa.text), eposta: process.env.ADMIN_EMAIL, sifre: 'yanlis-parola' });
  assert.strictEqual(y.status, 401);
});

test('yönetim sayfaları ve teşekkür sayfası açılıyor', async () => {
  const ajan = await girisYap();
  const { rows } = await pool.query('SELECT id FROM projeler LIMIT 1');
  for (const yol of ['/yonetim', '/yonetim/projeler', '/yonetim/projeler/yeni', `/yonetim/projeler/${rows[0].id}/duzenle`, '/yonetim/teklifler', '/yonetim/teklifler?durum=yeni']) {
    const r = await ajan.get(yol);
    assert.strictEqual(r.status, 200, yol);
  }
  const t = await request(app).get('/teklif/tesekkurler');
  assert.strictEqual(t.status, 200);
  // Teklif detay sayfası
  await pool.query(`INSERT INTO teklifler (ad_soyad, telefon, eposta, etkinlik_turu, sehir, tarih, kvkk_onay)
                    VALUES ($1, '05321234567', 'a@b.com', 'Diğer', 'İzmir', now(), true)`, [ETIKET + ' Detay']);
  const d = await pool.query('SELECT id FROM teklifler WHERE ad_soyad = $1', [ETIKET + ' Detay']);
  const r = await ajan.get('/yonetim/teklifler/' + d.rows[0].id);
  assert.strictEqual(r.status, 200);
  assert.match(r.text, /İzmir/);
});

test('önizleme modunda arama motorlarına kapalı; gerçek yayında açık', async () => {
  const once = process.env.SITE_DEMO; // ortam ne olursa olsun iki durum da denetlenir (app.js her istekte okur)
  try {
    process.env.SITE_DEMO = 'true';
    const r = await request(app).get('/');
    assert.strictEqual(r.headers['x-robots-tag'], 'noindex, nofollow');
    assert.match(r.text, /<meta name="robots" content="noindex, nofollow">/);
    process.env.SITE_DEMO = 'false';
    const a = await request(app).get('/');
    assert.strictEqual(a.headers['x-robots-tag'], undefined);
    assert.doesNotMatch(a.text, /noindex/);
  } finally {
    if (once === undefined) delete process.env.SITE_DEMO; else process.env.SITE_DEMO = once;
  }
});
