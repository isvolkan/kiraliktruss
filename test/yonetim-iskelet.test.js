// Yönetim iskeleti (P0): giriş koruması, CSRF, şifre değiştirme, tüm sayfaların açılması, menü (sıra, adlar, etkin sayfa,
// JS'siz çekmece), ortak stil sözleşmesi (sabit renk yok, sınıf sözlüğü), ortak davranışların işaretleri, 403/404 metinleri,
// görsel adresi. yonetim.test.js'in teklif ve çalışma dışında kalan testleri buraya taşındı (iddialar aynı; menü yazıları hariç).
// Çalıştırma: npm test   (yerel veritabanı çalışıyor, npm run seed yapılmış ve göçler uygulanmış olmalı)
require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const ejs = require('ejs');
const request = require('supertest');
const pool = require('../db/pool');
const kayitIzle = require('./kayit-temizle'); // işlem günlüğüne yazılan test kayıtları sonunda silinir
const { app, jetonu, girisYap } = require('./yardimci/yonetim');
const gorselUrl = require('../lib/gorsel-url');

let kayitTemizle = async () => {};
const ETIKET = 'TEST-iskelet-' + Date.now(); // testin oluşturduğu kayıtları bulup silmek için
const GECICI_EPOSTA = `test-${Date.now()}@ornek.invalid`; // şifre testi için geçici hesap (asıl yönetici hesabına dokunulmaz)
const FOTO = path.join(__dirname, '..', 'veri', 'eski-gorseller', '1543314354_ari-makina-foteg-2013.jpg');
const KOK = path.join(__dirname, '..');
const oku = (d) => fs.readFileSync(path.join(KOK, d), 'utf8');

before(async () => { kayitTemizle = await kayitIzle(pool); });

after(async () => {
  await kayitTemizle();
  await pool.query('DELETE FROM teklifler WHERE ad_soyad LIKE $1', [ETIKET + '%']);
  await pool.query('DELETE FROM projeler WHERE musteri LIKE $1', [ETIKET + '%']);
  await pool.query('DELETE FROM kullanicilar WHERE eposta = $1', [GECICI_EPOSTA]);
  await pool.query(`DELETE FROM oturumlar WHERE sess->'kullanici'->>'eposta' = $1`, [GECICI_EPOSTA]);
  await pool.end();
});

// Giriş hız sınırı (15 dakikada 10 deneme) aşılmasın diye testlerin çoğu tek oturumu paylaşır
let ortak;
async function yonetici() { if (!ortak) ortak = await girisYap(); return ortak; }

async function teklifEkle(ek = '') {
  const { rows } = await pool.query(
    `INSERT INTO teklifler (ad_soyad, firma, telefon, eposta, etkinlik_turu, sehir, tarih, kvkk_onay)
     VALUES ($1, 'Deneme A.Ş.', '05321234567', 'a@ornek.com', 'Fuar standı', 'İzmir', now() + interval '7 days', true)
     RETURNING id`, [ETIKET + ek]);
  return rows[0].id;
}

// ---- yonetim.test.js'ten taşınanlar ----

test('yönetim: girişsiz erişim giriş sayfasına yönlenir, girişten sonra istenen sayfaya dönülür', async () => {
  for (const yol of ['/yonetim', '/yonetim/projeler', '/yonetim/teklifler', '/yonetim/teklifler.csv', '/yonetim/islemler', '/yonetim/hesap']) {
    const r = await request(app).get(yol);
    assert.strictEqual(r.status, 302, yol);
    assert.strictEqual(r.headers.location, '/yonetim/giris', yol);
  }
  const ajan = request.agent(app);
  await ajan.get('/yonetim/teklifler?durum=yeni').expect(302);
  const sayfa = await ajan.get('/yonetim/giris');
  const r = await ajan.post('/yonetim/giris').type('form')
    .send({ _csrf: jetonu(sayfa.text), eposta: process.env.ADMIN_EMAIL, sifre: process.env.ADMIN_PASSWORD });
  assert.strictEqual(r.headers.location, '/yonetim/teklifler?durum=yeni');
});

test('yönetim: yanlış şifre 401, jetonsuz POST 403', async () => {
  const ajan = request.agent(app);
  const sayfa = await ajan.get('/yonetim/giris');
  const y = await ajan.post('/yonetim/giris').type('form')
    .send({ _csrf: jetonu(sayfa.text), eposta: process.env.ADMIN_EMAIL, sifre: 'yanlis-sifre' });
  assert.strictEqual(y.status, 401);
  assert.match(y.text, /E-posta ya da şifre hatalı/);

  // Jetonsuz ya da yanlış jetonlu giriş denemesi
  const j = await ajan.post('/yonetim/giris').type('form').send({ eposta: process.env.ADMIN_EMAIL, sifre: process.env.ADMIN_PASSWORD });
  assert.strictEqual(j.status, 403);
  assert.match(j.text, /İşlem reddedildi/);

  // Girişliyken jetonsuz silme / güncelleme / fotoğraflı form reddedilir, kayıt değişmez
  const { ajan: yon } = await yonetici();
  const id = await teklifEkle(' CSRF');
  await yon.post(`/yonetim/teklifler/${id}/sil`).type('form').send({}).expect(403);
  await yon.post(`/yonetim/teklifler/${id}`).type('form').send({ durum: 'kapandi', _csrf: 'a'.repeat(64) }).expect(403);
  await yon.post('/yonetim/projeler').field('musteri', ETIKET + ' CSRF').field('tur', 'fuar').attach('gorsel', FOTO).expect(403);
  await yon.post('/yonetim/cikis').expect(403);
  const { rows } = await pool.query('SELECT durum FROM teklifler WHERE id = $1', [id]);
  assert.strictEqual(rows[0].durum, 'yeni');
  const p = await pool.query('SELECT 1 FROM projeler WHERE musteri = $1', [ETIKET + ' CSRF']);
  assert.strictEqual(p.rowCount, 0);
});

test('yönetim: şifre değiştirme (mevcut şifre, en az 10 karakter, eski şifre artık geçmez)', async () => {
  const eski = 'gecici-sifre-123';
  const yeni = 'yepyeni-sifre-456';
  await pool.query('INSERT INTO kullanicilar (eposta, sifre_hash) VALUES ($1, $2)', [GECICI_EPOSTA, await bcrypt.hash(eski, 10)]);
  const { ajan, jeton } = await girisYap(GECICI_EPOSTA, eski);

  const kisa = await ajan.post('/yonetim/hesap/sifre').type('form').send({ _csrf: jeton, mevcut: eski, yeni: 'kisa', yeni_tekrar: 'kisa' });
  assert.strictEqual(kisa.status, 422);
  assert.match(kisa.text, /10–72 karakter/);
  const yanlis = await ajan.post('/yonetim/hesap/sifre').type('form').send({ _csrf: jeton, mevcut: 'yanlis-sifre-0', yeni, yeni_tekrar: yeni });
  assert.strictEqual(yanlis.status, 422);
  assert.match(yanlis.text, /Mevcut şifre yanlış/);

  const r = await ajan.post('/yonetim/hesap/sifre').type('form').send({ _csrf: jeton, mevcut: eski, yeni, yeni_tekrar: yeni });
  assert.strictEqual(r.status, 302);
  // Oturum kimliği yenilendi ama giriş sürüyor
  const hesap = await ajan.get('/yonetim/hesap');
  assert.strictEqual(hesap.status, 200);
  assert.match(hesap.text, /Şifreniz değiştirildi/);

  // Eski şifreyle giriş artık olmaz, yenisiyle olur
  const deneme = request.agent(app);
  const sayfa = await deneme.get('/yonetim/giris');
  await deneme.post('/yonetim/giris').type('form').send({ _csrf: jetonu(sayfa.text), eposta: GECICI_EPOSTA, sifre: eski }).expect(401);
  await girisYap(GECICI_EPOSTA, yeni);
});

test('yönetim: tüm sayfalar açılıyor, tek h1, çıkış ana siteye döner', async () => {
  const { ajan, jeton } = await girisYap();
  const { rows } = await pool.query('SELECT id FROM projeler LIMIT 1');
  for (const yol of ['/yonetim', '/yonetim/projeler', '/yonetim/projeler?sayfa=2', '/yonetim/projeler/yeni',
    `/yonetim/projeler/${rows[0].id}/duzenle`, '/yonetim/teklifler', '/yonetim/teklifler?durum=yeni', '/yonetim/islemler', '/yonetim/hesap']) {
    const r = await ajan.get(yol);
    assert.strictEqual(r.status, 200, yol);
    assert.strictEqual((r.text.match(/<h1[\s>]/g) || []).length, 1, yol + ' tek h1');
    assert.doesNotMatch(r.text, /yonetim-eski|partials\//, yol + ' eski tasarım bağlantısı');
    assert.match(r.text, /\/css\/yonetim\.css/, yol);
  }
  await ajan.get('/yonetim/yok-boyle').expect(404);
  const c = await ajan.post('/yonetim/cikis').type('form').send({ _csrf: jeton });
  assert.strictEqual(c.headers.location, '/');
  await ajan.get('/yonetim').expect(302);
});

test('D7 yönetim menüsü: bulunulan sayfanın bağlantısı aria-current="page" taşır', async () => {
  const { ajan } = await yonetici();
  const etkinler = (html) => [...new Set([...html.matchAll(/<a href="([^"]+)" aria-current="page">/g)].map((m) => m[1]))];
  assert.deepStrictEqual(etkinler((await ajan.get('/yonetim/projeler')).text), ['/yonetim/projeler']);
  assert.deepStrictEqual(etkinler((await ajan.get('/yonetim')).text), ['/yonetim']);
  assert.deepStrictEqual(etkinler((await ajan.get('/yonetim/hesap')).text), ['/yonetim/hesap']);
  const id = await teklifEkle(' menu');
  assert.deepStrictEqual(etkinler((await ajan.get('/yonetim/teklifler/' + id)).text), ['/yonetim/teklifler']);
});

test('D9 yönetim 403 sayfası: "İçeriğe geç" bağlantısı var', async () => {
  const r = await request(app).post('/yonetim/giris').type('form').send({ eposta: 'a@b.c', sifre: 'x' }); // jetonsuz → 403
  assert.strictEqual(r.status, 403);
  assert.match(r.text, /<a class="atla" href="#icerik">İçeriğe geç<\/a>/);
  assert.match(r.text, /id="icerik"/);
});

// ---- P0: yeni iskelet ----

// Menüden kalemlerin yazısını sırayla çıkarır (yalnız ana ve alt listeler)
function menuYazilari(html) {
  const nav = html.match(/<nav class="y-menu"[\s\S]*?<\/nav>/)[0];
  const liste = (sinif) => [...nav.match(new RegExp(`<ul class="${sinif}">[\\s\\S]*?</ul>`))[0]
    .matchAll(/<(?:a|button)[^>]*>\s*(?:<span>)?([^<]+)/g)].map((m) => m[1].trim()).filter(Boolean); // tema düğmesi simgedir
  return { ana: liste('y-menu-ana'), alt: liste('y-menu-alt') };
}

test('P0 menü: sıra ve adlar; Hareketler iki adreste de etkin; adresler değişmedi', async () => {
  const { ajan } = await yonetici();
  const pano = (await ajan.get('/yonetim')).text;
  assert.deepStrictEqual(menuYazilari(pano), {
    ana: ['Pano', 'Teklifler', 'Çalışmalar', 'Vitrin', 'Planlayıcı', 'Hareketler'],
    alt: ['Hesap', 'Siteyi gör', 'Çıkış'],
  });
  const nav = pano.match(/<nav class="y-menu"[\s\S]*?<\/nav>/)[0];
  const adresler = [...nav.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepStrictEqual(adresler, ['/yonetim', '/yonetim/teklifler', '/yonetim/projeler', '/yonetim/vitrin',
    '/yonetim/planlayici', '/yonetim/gunluk', '/yonetim/hesap', '/']);
  for (const yol of ['/yonetim/gunluk', '/yonetim/islemler']) {
    const html = (await ajan.get(yol)).text;
    const etkin = html.match(/<nav class="y-menu"[\s\S]*?<\/nav>/)[0].match(/<a href="([^"]+)" aria-current="page">/g);
    assert.deepStrictEqual(etkin, ['<a href="/yonetim/gunluk" aria-current="page">'], yol);
  }
});

test('A menü: telefonda üst şeritte "Menü" (köşede okunmamış sayısı) ve JS\'siz açılan çekmece; masaüstünde sol menü yok', async () => {
  const { ajan } = await yonetici();
  await teklifEkle(' kestirme'); // okunmamış teklif: sayı görünsün
  const html = (await ajan.get('/yonetim/hesap')).text;
  assert.match(html, /<a class="y-menu-ac" href="#y-menu"[^>]*>Menü <span class="y-rozet" aria-label="\d+ okunmamış teklif">\d+<\/span><\/a>/);
  assert.match(html, /<header class="y-serit">/, 'üst yön şeridi');
  assert.doesNotMatch(html, /class="y-yan"|class="y-duzen"/, 'sol menü kabuğu yok');
  // JS kapalıyken: "Menü" bir bağlantıdır (#y-menu), çekmece :target ile açılır, "Kapat" ve perde onu kapatır
  assert.match(html, /<a class="y-menu-ac" href="#y-menu"[^>]*aria-controls="y-menu"/);
  assert.match(html, /<nav class="y-menu" id="y-menu"/);
  assert.match(html, /<a class="y-menu-kapat" href="#icerik"/);
  const css = oku('public/css/yonetim.css');
  assert.match(css, /\.y-menu:target\s*\{[^}]*transform:\s*none[^}]*visibility:\s*visible/);
  assert.match(css, /\.y-menu:target ~ \.y-menu-perde/);
  assert.match(css, /\.y-serit\s*\{[^}]*background:\s*var\(--koyu\)/, 'üst şerit ve çekmece --koyu');
});

test('P0 stil: yonetim.css\'te # ile yazılmış renk yok; sınıf sözlüğündeki ortak sınıfların hepsi tanımlı', () => {
  const css = oku('public/css/yonetim.css');
  const kurallar = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(kurallar, /#[0-9a-fA-F]{3,8}\b/, 'sabit renk');
  // P0'ın geçici y-gecis.css'i kalktı; diğer y-*.css'lerde de sabit renk yok
  assert.ok(!fs.existsSync(path.join(KOK, 'public/css/y-gecis.css')), 'y-gecis.css silindi');
  assert.doesNotMatch(oku('views/yonetim/_bas.ejs'), /y-gecis/, '_bas.ejs bağlantısı kalktı');
  for (const d of fs.readdirSync(path.join(KOK, 'public/css')).filter((x) => /^y-.*\.css$/.test(x))) {
    assert.doesNotMatch(oku('public/css/' + d).replace(/\/\*[\s\S]*?\*\//g, ''), /#[0-9a-fA-F]{3,8}\b/, 'sabit renk: ' + d);
  }
  const sozluk = css.match(/SINIF SÖZLÜĞÜ[\s\S]*?\*\//)[0];
  for (const sinif of ['.y-serit', '.y-komuta', '.y-panel', '.y-sahne', '.y-levha-is', '.y-rozet-', '.y-eylem-cubuk', '.y-liste-kart', '.y-sekme', '.y-segment', '.y-cerceve']) {
    assert.ok(sozluk.includes(sinif), 'sözlükte: ' + sinif);
    assert.ok(kurallar.includes(sinif), 'tanımlı: ' + sinif);
  }
  for (const rozet of ['yeni', 'arandi', 'teklif_verildi', 'kapandi', 'bilgi', 'plan', 'kaydedilmedi']) {
    assert.match(kurallar, new RegExp(`\\.y-rozet-${rozet}\\b`), 'rozet: ' + rozet);
  }
});

test('P0 durum rozeti: _durum.ejs .y-rozet-<durum> sınıfını basar', async () => {
  const html = await ejs.renderFile(path.join(KOK, 'views/yonetim/_durum.ejs'), { durum: 'teklif_verildi', DURUMLAR: { teklif_verildi: 'Teklif verildi' } });
  assert.strictEqual(html.trim(), '<span class="y-durum y-rozet-teklif_verildi">Teklif verildi</span>');
});

test('P0 davranışlar: onay penceresi, terk uyarısı, kopyala, şifre göster, bildirim kapatma işaretleri yerinde', async () => {
  const js = oku('public/js/yonetim.js');
  for (const isaret of ['form[data-onay]', 'form[data-izle]', '[data-izle-durum]', '[data-izle-geri]', '[data-kopyala]',
    '[data-sifre-goster]', '[data-bildirim-kapat]', 'showModal', 'beforeunload']) {
    assert.ok(js.includes(isaret), 'yonetim.js: ' + isaret);
  }
  assert.doesNotMatch(js.replace(/\/\/.*$/gm, ''), /window\.confirm\(f\.dataset\.onay\)\)\s*e\.preventDefault/, 'eski confirm() akışı kalktı');
  const { ajan, jeton } = await yonetici();
  // Her girişli sayfanın sonunda tek bir onay penceresi
  const html = (await ajan.get('/yonetim/hesap')).text;
  assert.strictEqual((html.match(/<dialog class="y-dialog" id="y-onay"/g) || []).length, 1);
  assert.match(html, /<form method="dialog">/);
  // Bildirim kapatma düğmesi: bir işlemden sonraki sayfada
  const id = await teklifEkle(' bildirim');
  await ajan.post(`/yonetim/teklifler/${id}/okunmadi`).type('form').send({ _csrf: jeton }).expect(302);
  const sonra = (await ajan.get('/yonetim/teklifler')).text;
  assert.match(sonra, /<div class="y-bildirim" role="status"><p>Teklif okunmamış olarak işaretlendi\.<\/p><button class="y-bildirim-kapat" type="button" data-bildirim-kapat/);
});

test('P0 giriş: şifre göster ve tema düğmesi; tıklanamayan dev ok yok', async () => {
  const r = await request(app).get('/yonetim/giris');
  assert.strictEqual(r.status, 200);
  assert.match(r.text, /<input id="sifre" type="password"[^>]*>\s*<button class="y-sifre-goster" type="button" data-sifre-goster="sifre" aria-pressed="false">Göster<\/button>/);
  assert.match(r.text, /class="tema-dugme"/);
  assert.doesNotMatch(r.text.match(/<section class="y-giris-levha[\s\S]*?<\/section>/)[0], /ok-svg|parca\/ok/);
  // Telefonda form levhanın hemen altında başlar: taban kural medya sorgusundan ÖNCE yazılı (sonra yazılınca eziyordu)
  const css = oku('public/css/yonetim.css');
  assert.ok(css.indexOf('.y-giris-form { display: flex') < css.indexOf('@media (max-width: 899.98px)'), 'giriş formu taban kuralı önce');
});

test('P0 403 / 404: sade Türkçe metin (hata kodu ve "jeton" sözcüğü yok)', async () => {
  const y = await request(app).post('/yonetim/giris').type('form').send({ eposta: 'a@b.c', sifre: 'x' });
  assert.strictEqual(y.status, 403);
  assert.doesNotMatch(y.text, /Hata 403|jeton/i);
  assert.match(y.text, /Sayfayı yenileyip işlemi yeniden yapın/);
  const { ajan } = await yonetici();
  const b = await ajan.get('/yonetim/boyle-bir-sayfa-yok');
  assert.strictEqual(b.status, 404);
  assert.doesNotMatch(b.text, /Hata 404/);
  assert.match(b.text, /<h1>Sayfa bulunamadı<\/h1>/);
  assert.match(b.text, /href="\/yonetim\/projeler">Çalışmalar</);
});

test('P0 yönlendiriciler: routes/yonetim.js yalnız ortak katmanları ve alt yönlendiricileri tutar', () => {
  const ana = oku('routes/yonetim.js');
  for (const alt of ['yonetim-pano', 'yonetim-teklif', 'yonetim-calisma', 'yonetim-vitrin', 'yonetim-hareket', 'yonetim-hesap', 'yonetim-onizleme', 'yonetim-planlayici']) {
    assert.match(ana, new RegExp(`require\\('\\./${alt}'\\)`), alt);
  }
  assert.doesNotMatch(ana, /router\.(get|post)\('\/(teklifler|projeler|vitrin|gunluk|islemler|hesap)/, 'sayfa rotası ana dosyada kalmadı');
});

test('P0 ekCss: sayfaya özel stil dosyası _bas.ejs ile yüklenir, geçersiz ad yok sayılır', async () => {
  // varlik: app.locals'taki içerik özetli adres yardımcısı (lib/varlik.js); doğrudan çizimde elle verilir
  const { varlik } = require('../lib/varlik');
  const html = await ejs.renderFile(path.join(KOK, 'views/yonetim/_bas.ejs'), { baslik: 'X', varlik, ekCss: ['y-pano', '../kotu', 'y-teklif'] });
  assert.match(html, /<link rel="stylesheet" href="\/css\/yonetim\.css\?v=[0-9a-f]{10}">\s*<link rel="stylesheet" href="\/css\/y-pano\.css\?v=[0-9a-f]{10}">\s*<link rel="stylesheet" href="\/css\/y-teklif\.css\?v=[0-9a-f]{10}">/);
  assert.doesNotMatch(html, /kotu/);
  const yalin = await ejs.renderFile(path.join(KOK, 'views/yonetim/_bas.ejs'), { baslik: 'X', varlik });
  assert.doesNotMatch(yalin, /\/css\/y-(pano|teklif)/);
});

test('P0 görsel adresi: lib/gorsel-url.js sitenin biçimini kullanır; numarasız çalışmada yer tutucu', () => {
  assert.strictEqual(gorselUrl({ id: 5 }), '/gorsel/5');
  assert.strictEqual(gorselUrl({ id: 5 }, true), '/gorsel/5?boy=kucuk');
  assert.strictEqual(gorselUrl({ id: 5, v: 9 }), '/gorsel/5?v=9');
  assert.strictEqual(gorselUrl({ id: 5, v: 9 }, true), '/gorsel/5?boy=kucuk&v=9');
  assert.strictEqual(gorselUrl({}), '/img/onizleme-bos.svg');
  assert.strictEqual(gorselUrl(null, true), '/img/onizleme-bos.svg');
});

test('HTML kaçışı tek yerde: lib/yonetim-yardim.js kac, tüm görünümlere app.locals ile gelir', () => {
  const { kac } = require('../lib/yonetim-yardim');
  assert.strictEqual(kac(`<a b="c" d='e'>&`), '&#60;a b=&#34;c&#34; d=&#39;e&#39;&#62;&#38;');
  assert.strictEqual(require('../app').locals.kac, kac);
});
