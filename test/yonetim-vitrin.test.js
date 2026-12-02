// Vitrin yönetimi testleri: sıralama modları, elle seçim, silinen çalışma, boş liste gizleme, kayıtla sitenin güncellenmesi,
// göç varsayılanı, yetkisiz erişim. Testler vitrin_listeleri satırlarını ve açılış yuvalarını değiştirir; bitince eski hâline
// döndürür. Açılış yuvalarının kendi testleri: test/hero-yonetim.test.js.
// Çalıştırma: npm test   (yerel veritabanı çalışıyor ve göçler uygulanmış olmalı)
require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const bcrypt = require('bcryptjs');
const request = require('supertest');
const app = require('../app');
const pool = require('../db/pool');
const vitrin = require('../lib/vitrin');
const imza = require('../lib/vitrin-imza');
const taninan = require('../lib/taninan-musteriler');
const izle = require('./kayit-temizle');

const ETIKET = 'TEST-vitrin-' + Date.now();
const EPOSTA = `${ETIKET.toLowerCase()}@vitrin-test.invalid`;
const SIFRE = 'gecici-sifre-8765';
const PIKSEL = Buffer.from('89504e470d0a1a0a', 'hex'); // geçerli görsel değil; yalnız "fotoğraf var" için (liste testleri baytları açmaz)
let temizle, yonId, ilkAyar, ilkImza, ilkYuva, p = {}; // p.A … p.D: test çalışmaları (yıl 2095–2098: gerçek veriden hep daha yeni)

async function proje(ad, yil, { foto = true, etkinlik = 'Deneme', sehir = 'İzmir' } = {}) {
  const { rows } = await pool.query(
    `INSERT INTO projeler (musteri, etkinlik, sehir, yil, tur, gorsel, gorsel_kucuk, gorsel_tip)
     VALUES ($1, $2, $3, $4, 'fuar', $5, $5, 'image/jpeg') RETURNING id`, [`${ETIKET} ${ad}`, etkinlik, sehir, yil, foto ? PIKSEL : null]);
  return rows[0].id;
}
const ayar = (ek) => ({ mod: 'yeni', sinir: 30, tekil: true, secili: [], sabit: [], ...ek });
const idler = (rows) => rows.map((r) => r.id);

before(async () => {
  temizle = await izle(pool);
  await vitrin.oku(); // varsayılan satırlar yoksa eklenir
  ilkAyar = (await pool.query('SELECT * FROM vitrin_listeleri')).rows;
  ilkImza = await imza.oku();
  ilkYuva = (await pool.query('SELECT * FROM vitrin_ayarlari WHERE anahtar = $1', [vitrin.YUVA_ANAHTARI])).rows[0];
  yonId = (await pool.query('INSERT INTO kullanicilar (eposta, sifre_hash) VALUES ($1, $2) RETURNING id', [EPOSTA, await bcrypt.hash(SIFRE, 4)])).rows[0].id;
  p.A = await proje('A', 2095); p.B = await proje('B', 2096); p.C = await proje('C', 2097); p.D = await proje('D', 2098);
  p.F = await proje('Fotoğrafsız', 2099, { foto: false });
});

after(async () => {
  // Liste ayarlarını eski hâline döndür
  await pool.query('DELETE FROM vitrin_listeleri');
  for (const r of ilkAyar) {
    await pool.query('INSERT INTO vitrin_listeleri (ad, mod, sinir, secili, sabit, tekil, guncelleme) VALUES ($1, $2, $3, $4, $5, $6, $7)',
      [r.ad, r.mod, r.sinir, r.secili, r.sabit, r.tekil, r.guncelleme]);
  }
  await imza.kaydet(ilkImza); // alt bilgi imzası modunu eski hâline döndür
  await pool.query('DELETE FROM vitrin_ayarlari WHERE anahtar = $1', [vitrin.YUVA_ANAHTARI]);
  if (ilkYuva) await pool.query('INSERT INTO vitrin_ayarlari (anahtar, deger, guncelleme) VALUES ($1, $2, $3)', [ilkYuva.anahtar, ilkYuva.deger, ilkYuva.guncelleme]);
  await temizle();
  await pool.query('DELETE FROM projeler WHERE musteri LIKE $1', [ETIKET + '%']);
  await pool.query('DELETE FROM kullanicilar WHERE id = $1', [yonId]);
  await pool.query(`DELETE FROM oturumlar WHERE sess->'kullanici'->>'eposta' = $1`, [EPOSTA]);
  await pool.end();
});

const jetonu = (html) => html.match(/name="_csrf" value="([0-9a-f]{64})"/)[1];
let oturum;
async function yonetici() {
  if (oturum) return oturum;
  const ajan = request.agent(app);
  const sayfa = await ajan.get('/yonetim/giris');
  const r = await ajan.post('/yonetim/giris').type('form').send({ _csrf: jetonu(sayfa.text), eposta: EPOSTA, sifre: SIFRE });
  assert.strictEqual(r.status, 302);
  oturum = { ajan, jeton: jetonu((await ajan.get('/yonetim')).text) };
  return oturum;
}
// Açılış formunun gövdesi: beş odak alanı hep, yuva alanı yalnız dolu yuvada
const yuvaFormu = (secim) => Object.fromEntries(vitrin.YUVALAR.flatMap((y) => [
  ['odak_' + y.k, String(y.x)], ...(secim[y.k] ? [['yuva_' + y.k, secim[y.k]]] : [])]));
// Formu yöneticinin tarayıcısı gibi gönderir: tekrarlayan alanlar (secili, sabit) dizi olarak
async function kaydet(liste, alanlar) {
  const { ajan, jeton } = await yonetici();
  const govde = new URLSearchParams({ _csrf: jeton });
  for (const [k, v] of Object.entries(alanlar)) for (const x of [].concat(v)) govde.append(k, x);
  return ajan.post('/yonetim/vitrin/' + liste).type('form').send(govde.toString());
}

test('vitrin: otomatik modlar — en yeniden eskiye, en eskiden yeniye (sabitlenenlerle), sınır, müşteri başına tek çalışma', async () => {
  const yeni = await vitrin.sec(ayar({ mod: 'yeni', sinir: 4 }));
  assert.deepStrictEqual(idler(yeni), [p.D, p.C, p.B, p.A], 'en yeni başta; fotoğrafsız çalışma hiç girmez');
  // Eski modunda gerçek veri karışmasın diye 4 test çalışması sabitlenir: sıra yalnız moda göre belirlenir
  const eski = await vitrin.sec(ayar({ mod: 'eski', sinir: 4, sabit: [p.C, p.A, p.D, p.B] }));
  assert.deepStrictEqual(idler(eski), [p.A, p.B, p.C, p.D], 'en eski başta');
  const yeniSabit = await vitrin.sec(ayar({ mod: 'yeni', sinir: 4, sabit: [p.A, p.B] }));
  assert.deepStrictEqual(idler(yeniSabit), [p.D, p.C, p.B, p.A].filter((i) => [p.A, p.B, p.C, p.D].includes(i)).slice(0, 4), 'sabitler + otomatik, moda göre sıralı');
  // Eski modunun gerçek veride de artan yıl sırasıyla geldiği
  const gercek = await vitrin.sec(ayar({ mod: 'eski', sinir: 30 }));
  const yillar = gercek.map((r) => r.yil).filter((y) => y != null);
  assert.deepStrictEqual(yillar, [...yillar].sort((a, b) => a - b), 'eski: yıl artan');
  assert.ok(gercek.length <= 30);
  assert.strictEqual((await vitrin.sec(ayar({ mod: 'yeni', sinir: 2 }))).length, 2, 'sınır');
  // tekil: aynı müşteriden ikinci çalışma
  const ikinci = await proje('A', 2090);
  assert.ok(!idler(await vitrin.sec(ayar({ mod: 'yeni', sinir: 30, tekil: true }))).includes(ikinci), 'tekil: müşterinin eski işi girmez');
  assert.ok(idler(await vitrin.sec(ayar({ mod: 'yeni', sinir: 60, tekil: false }))).includes(ikinci), 'tekil kapalı: ikisi de girer');
});

test('vitrin: rastgele mod sınırı korur, sabitlenenler hep içindedir', async () => {
  for (let i = 0; i < 5; i++) {
    const r = await vitrin.sec(ayar({ mod: 'rastgele', sinir: 6, sabit: [p.A] }));
    assert.strictEqual(r.length, 6);
    assert.ok(idler(r).includes(p.A));
    assert.strictEqual(new Set(idler(r)).size, 6, 'tekrar yok');
  }
});

test('vitrin: elle seçim sırayı korur, sayı sınırı uygular; silinen / fotoğrafsız / olmayan çalışma sessizce düşer', async () => {
  const gecici = await proje('Silinecek', 2094);
  const secim = [p.C, 2147483000, gecici, p.A, p.F, p.B];
  assert.deepStrictEqual(idler(await vitrin.sec(ayar({ mod: 'elle', secili: secim }))), [p.C, gecici, p.A, p.B]);
  assert.deepStrictEqual(idler(await vitrin.sec(ayar({ mod: 'elle', secili: secim, sinir: 2 }))), [p.C, gecici], 'sınır elle seçimde de geçerli');
  await pool.query('DELETE FROM projeler WHERE id = $1', [gecici]);
  assert.deepStrictEqual(idler(await vitrin.sec(ayar({ mod: 'elle', secili: secim }))), [p.C, p.A, p.B], 'silinen çalışma listeden düştü, hata yok');
  assert.deepStrictEqual(await vitrin.sec(ayar({ mod: 'elle', secili: [] })), []);
});

test('vitrin: ayar temizliği — bilinmeyen mod, sınır aralığı, bozuk numaralar', () => {
  const a = vitrin.temizle('serit', { mod: 'uydurma', sinir: '999', secili: ['3', 'x', '-1', '3', '0', '2147483648', '7'], tekil: ['0', 'on'] });
  assert.strictEqual(a.mod, 'yeni', 'bilinmeyen mod varsayılana');
  assert.strictEqual(a.sinir, vitrin.SINIR_ENCOK);
  assert.deepStrictEqual(a.secili, [3, 7]);
  assert.strictEqual(a.tekil, true, 'gizli 0 + işaretli kutu = açık');
  assert.strictEqual(vitrin.temizle('serit', { sinir: '0' }).sinir, vitrin.SINIR_ENAZ);
  assert.strictEqual(vitrin.temizle('serit', { tekil: '0' }).tekil, false);
  assert.strictEqual(vitrin.temizle('serit', {}).sinir, 12, 'varsayılan');
});

test('vitrin: göç varsayılanı — musteriler "Elle seçim", ad listesindeki müşterilerden; diğerleri mevcut davranışta', async () => {
  const satir = Object.fromEntries(ilkAyar.map((r) => [r.ad, r]));
  // Test, ayarlar daha önce değiştirilmemişse (yerel taslak varsayılanı) göçün sonucunu doğrular; değiştirilmişse yalnız biçimi
  // eski veritabanında artık okunmayan 'hero' satırı da durabilir (açılış yuvaları vitrin_ayarlari'ndadır)
  assert.deepStrictEqual(Object.keys(satir).filter((a) => a !== 'hero').sort(), ['hakkimizda', 'musteriler', 'serit'], 'üç liste de kayıtlı');
  const varsayilan = await vitrin.tohumla().then(() => true);
  assert.ok(varsayilan, 'tohumla tekrar çalıştırılabilir (ezmez)');
  const m = satir.musteriler;
  assert.ok(['yeni', 'eski', 'elle', 'rastgele'].includes(m.mod));
  if (m.mod === 'elle' && m.sinir === 8 && m.secili.length) {
    const { rows } = await pool.query('SELECT id, musteri FROM projeler WHERE id = ANY($1)', [m.secili]);
    const istenen = taninan.ADLAR.map(taninan.normallestir);
    for (const r of rows) {
      const n = taninan.normallestir(r.musteri);
      assert.ok(istenen.some((a) => n === a || n.startsWith(a + ' ')), `${r.musteri}: elle seçilen adlardan biri`);
    }
  }
  assert.ok(satir.serit.sinir >= 1 && satir.hakkimizda.sinir >= 1);
});

test('vitrin: kayıt siteyi anında günceller — şerit elle seçimi, hakkımızda gösterisi, boş liste bölümü gizler', async () => {
  // şerit: elle seçim; sonra boşaltınca bölüm hiç basılmaz
  await kaydet('serit', { mod: 'elle', sinir: 12, secili: [p.D, p.C] });
  const seritli = (await request(app).get('/')).text;
  assert.match(seritli, /id="son-baslik"/);
  assert.ok(seritli.indexOf(`/calismalar/${p.D}`) > 0 && seritli.indexOf(`/calismalar/${p.D}`) < seritli.indexOf(`/calismalar/${p.C}`), 'şerit seçilen sırada');
  await kaydet('serit', { mod: 'elle', sinir: 12 }); // hiç çalışma yok
  const seritsiz = await request(app).get('/');
  assert.strictEqual(seritsiz.status, 200);
  assert.doesNotMatch(seritsiz.text, /id="son-baslik"|class="serit"/, 'boş şerit: bölüm gizli');
  assert.match(seritsiz.text, /class="hero-sahne"/, 'sayfanın geri kalanı yerinde');

  // müşteri listesi: elle seçim ve boş liste
  await kaydet('musteriler', { mod: 'elle', sinir: 8, secili: [p.C, p.A] });
  const m = (await request(app).get('/')).text;
  assert.ok(m.includes(`<span class="m-isim">${ETIKET} C</span>`) && m.indexOf(`${ETIKET} C`) < m.indexOf(`${ETIKET} A</span>`));
  await kaydet('musteriler', { mod: 'elle', sinir: 8 });
  assert.doesNotMatch((await request(app).get('/')).text, /class="musteriler"|Kurulum yaptığımız işlerden/, 'boş liste: bölüm gizli');
  // müşteri listesindeki çalışma silinirse sessizce düşer
  await kaydet('musteriler', { mod: 'elle', sinir: 8, secili: [p.A] });
  const silinecek = await proje('Geçici', 2093);
  await kaydet('musteriler', { mod: 'elle', sinir: 8, secili: [silinecek, p.A] });
  await pool.query('DELETE FROM projeler WHERE id = $1', [silinecek]);
  const dusen = await request(app).get('/');
  assert.strictEqual(dusen.status, 200);
  assert.ok(dusen.text.includes(`${ETIKET} A</span>`) && !dusen.text.includes('Geçici'));

  // Hakkımızda gösterisi: elle seçim; boşsa sayfa fotoğrafsız çizilir (200)
  await kaydet('hakkimizda', { mod: 'elle', sinir: 12, secili: [p.C, p.B] });
  const h = (await request(app).get('/hakkimizda')).text;
  assert.ok(h.indexOf(`/calismalar/${p.C}"`) > 0 && h.indexOf(`/calismalar/${p.C}"`) < h.indexOf(`/calismalar/${p.B}"`));
  assert.ok(!h.includes(`/calismalar/${p.A}"`));
  await kaydet('hakkimizda', { mod: 'elle', sinir: 12 });
  const bos = await request(app).get('/hakkimizda');
  assert.strictEqual(bos.status, 200);
  assert.doesNotMatch(bos.text, /data-gosteri/, 'boş gösteri: fotoğraf bölümü yok');
});

test('vitrin: şerit otomatik modda hero\'daki işi yinelemez; rastgele hakkımızda sınırı korur', async () => {
  assert.strictEqual((await kaydet('hero', yuvaFormu({ fuar: p.D, stand: p.C, toplanti: p.B }))).status, 302);
  await kaydet('serit', { mod: 'yeni', sinir: 5 });
  const { hero, serit } = await vitrin.anasayfa();
  assert.strictEqual(hero.length, 3);
  assert.strictEqual(serit.length, 5);
  const heroId = new Set(idler(hero));
  assert.ok(serit.every((r) => !heroId.has(r.id)), 'şerit açılışta görünen işleri tekrarlamaz');
  assert.deepStrictEqual(idler(hero), [p.D, p.C, p.B]);
  await kaydet('hakkimizda', { mod: 'rastgele', sinir: 4 });
  assert.strictEqual((await vitrin.hakkimizda()).length, 4);
});

test('vitrin yönetim sayfası: dört sekme sitedeki sırayla (varsayılan Açılış), mod seçimi, seçici, canlı önizleme; mod ve sınır formdan kaydolur', async () => {
  const { ajan } = await yonetici();
  await kaydet('serit', { mod: 'elle', sinir: 6, secili: [p.A, p.B] });
  const r = await ajan.get('/yonetim/vitrin?liste=serit');
  assert.strictEqual(r.status, 200);
  assert.strictEqual((r.text.match(/<h1[\s>]/g) || []).length, 1);
  // Sekmeler sitedeki sırayla (yukarıdan aşağı): Açılış → Son kurulumlar → Kurulum yaptığımız işler → Hakkımızda
  const sekmeler = r.text.slice(r.text.indexOf('aria-label="Vitrin listeleri'), r.text.indexOf('</nav>', r.text.indexOf('aria-label="Vitrin listeleri')));
  // A yönü: komuta şeridinde kısa adlar (tam ad title'da)
  const sira = ['Açılış', 'Şerit', 'Kimler', 'Hakkımızda'].map((b) => sekmeler.indexOf('>' + b + '<'));
  assert.ok(sira.every((i) => i > 0), 'dört sekme de var');
  assert.deepStrictEqual(sira, [...sira].sort((a, b) => a - b), 'sekmeler sitedeki sırayla');
  assert.match(r.text, /aria-current="page" title="Son kurulumlar">Şerit</);
  // Varsayılan sekme Açılış fotoğrafları
  const varsayilan = await ajan.get('/yonetim/vitrin');
  assert.match(varsayilan.text, /aria-current="page" title="Açılış fotoğrafları">Açılış</);
  assert.match(varsayilan.text, /action="\/yonetim\/vitrin\/hero"/);
  for (const mod of ['En yeniler', 'En eskiler', 'Karışık', 'Kendim seçerim']) assert.ok(r.text.includes('>' + mod + '</label>'), mod);
  // Canlı önizleme: aynı kaynaklı, betiksiz iframe; kaydedilmedi etiketi, Geri al, terk uyarısı (data-izle)
  assert.match(r.text, /<iframe src="\/yonetim\/onizleme\/kabuk\/serit\?genislik=1440"[^>]* sandbox="allow-same-origin"/);
  assert.match(r.text, /<form class="y-studyo y-vt"[^>]* data-izle/);
  assert.match(r.text, /data-izle-durum hidden>Kaydedilmedi</);
  assert.match(r.text, /data-izle-geri data-izle-goster>Geri al</, 'Geri al yalnız değişiklik varken görünür');
  assert.match(r.text, /data-surum-sec="sitedeki"/, '[Sitedeki | Taslak] geçişi');
  assert.match(r.text, /Kaydet<span class="y-kaydet-uzun">&nbsp;ve yayınla<\/span>/); // telefonda kısa: "Kaydet"
  assert.match(r.text, /data-film-sira="0" data-id="\d+"/, 'film şeridi kayıtlı listeyle dolu gelir');
  assert.match(r.text, /<input type="radio" name="mod" value="elle" checked>/);
  assert.match(r.text, new RegExp(`<input type="hidden" name="secili" value="${p.A}">[\\s\\S]*name="secili" value="${p.B}"`), 'seçili çalışmalar sırayla');
  assert.match(r.text, /data-basa>Başa/, 'taşıma düğmeleri metin (ok yok)');
  assert.match(r.text, /data-yukari>Öne/);
  assert.match(r.text, /data-asagi>Geri/);
  assert.doesNotMatch(r.text, /class="ok-svg"[\s\S]*class="ok-svg"/, 'sayfada en çok bir ok (Siteyi gör)');
  assert.ok(r.text.includes('placeholder="Çalışma ara (müşteri, fuar, şehir, yıl)"'), 'arama ipucu aranan alanları sayar');
  assert.match(r.text, /name="sinir" value="6"/);
  assert.match(r.text, /<script src="\/js\/vitrin\.js\?v=[0-9a-f]{10}"/);
  // bilinmeyen liste adı ilk sekmeye düşer; geçersiz sorgu 500 vermez
  assert.strictEqual((await ajan.get('/yonetim/vitrin?liste=uydurma')).status, 200);
  assert.strictEqual((await ajan.get('/yonetim/vitrin?liste=a&liste=b')).status, 200);
  assert.strictEqual((await ajan.get('/yonetim/vitrin/ara?q=' + encodeURIComponent('%_\\'))).status, 200);
  // kaydedilen mod / sınır okunur
  await kaydet('serit', { mod: 'eski', sinir: '7', tekil: ['0'] });
  const a = (await vitrin.oku()).serit;
  assert.strictEqual(a.mod, 'eski'); assert.strictEqual(a.sinir, 7); assert.strictEqual(a.tekil, false);
  assert.strictEqual((await kaydet('uydurma', { mod: 'yeni' })).status, 404, 'olmayan liste');
  // işlem günlüğüne düşer
  const k = (await pool.query(`SELECT mesaj FROM islem_kayitlari WHERE tur = 'vitrin_guncellendi' ORDER BY id DESC LIMIT 1`)).rows[0];
  assert.match(k.mesaj, /^Son kurulumlar: En eskiler, en çok 7/);
});

test('vitrin: çalışma araması başlık, şehir ve yıla göre; yalnız fotoğraflılar; JSON', async () => {
  const { ajan } = await yonetici();
  const bul = async (q) => (await ajan.get('/yonetim/vitrin/ara?q=' + encodeURIComponent(q))).body.sonuc.map((r) => r.id);
  assert.ok((await bul(`${ETIKET} A`)).includes(p.A), 'başlık (müşteri)');
  assert.ok((await bul('2096')).includes(p.B), 'yıl');
  const sehirli = await proje('Şehirli', 2092, { sehir: 'Zzyxwv' });
  assert.deepStrictEqual(await bul('zzyxwv'), [sehirli], 'şehir, büyük/küçük harf duyarsız');
  assert.ok(!(await bul(ETIKET)).includes(p.F), 'fotoğrafsız çalışma aramada çıkmaz');
  const r = await ajan.get('/yonetim/vitrin/ara?q=' + encodeURIComponent(ETIKET + ' B'));
  assert.match(r.headers['content-type'], /json/);
  assert.deepStrictEqual(Object.keys(r.body.sonuc[0]).sort(), ['etkinlik', 'id', 'musteri', 'sehir', 'v', 'yil']);
});

test('vitrin: yetkisiz erişim — girişsiz sayfa, arama ve kayıt reddedilir; CSRF jetonsuz kayıt 403', async () => {
  for (const yol of ['/yonetim/vitrin', '/yonetim/vitrin?liste=serit', '/yonetim/vitrin/ara?q=a']) {
    const r = await request(app).get(yol);
    assert.strictEqual(r.status, 302, yol);
    assert.strictEqual(r.headers.location, '/yonetim/giris', yol);
  }
  const once = (await vitrin.oku()).hero;
  const post = await request(app).post('/yonetim/vitrin/hero').type('form').send({ mod: 'elle', sinir: '1' });
  assert.ok([302, 403].includes(post.status), 'girişsiz POST reddedilir (CSRF denetimi girişten önce çalışır: 403)');
  assert.deepStrictEqual((await vitrin.oku()).hero, once, 'girişsiz istek ayarı değiştirmedi');
  const { ajan } = await yonetici();
  const jetonsuz = await ajan.post('/yonetim/vitrin/hero').type('form').send({ mod: 'elle', sinir: '1' });
  assert.strictEqual(jetonsuz.status, 403);
  assert.deepStrictEqual((await vitrin.oku()).hero, once, 'CSRF jetonsuz istek ayarı değiştirmedi');
});

// ---------- Alt bilgi imzası (footer'daki "kiralık truss" yazısının fotoğraf modu): site geneli ayar ----------
const imzaModuSayfada = (html) => (html.match(/class="dev-imza"[^>]*data-mod="(harf|tek)"/) || [])[1];

test('alt bilgi imzası: göçle gelen varsayılan "harf"; bozuk değer varsayılana düşer', async () => {
  const { rows } = await pool.query(`SELECT deger FROM vitrin_ayarlari WHERE anahtar = 'imza_mod'`);
  assert.strictEqual(rows.length, 1, 'göç varsayılan satırı ekledi');
  assert.strictEqual(imza.VARSAYILAN, 'harf');
  assert.strictEqual(imza.temizle('tek'), 'tek');
  for (const kotu of ['', 'TEK', 'hepsi', undefined, null, 5, {}]) assert.strictEqual(imza.temizle(kotu), 'harf');
  await assert.rejects(pool.query(`UPDATE vitrin_ayarlari SET deger = 'hepsi' WHERE anahtar = 'imza_mod'`), 'veritabanı geçersiz modu reddeder');
});

test('alt bilgi imzası: yönetim sekmesi görünür, kaydolur (CSRF jetonlu), işlem günlüğüne yazılır, site anında yeni modla çizilir', async () => {
  const { ajan, jeton } = await yonetici();
  const sayfa = await ajan.get('/yonetim/vitrin?liste=imza');
  assert.strictEqual(sayfa.status, 200);
  assert.match(sayfa.text, /aria-current="page" title="Alt bilgi imzası">Alt bilgi</, 'beşinci sekme etkin');
  assert.match(sayfa.text, /name="imza_mod" value="harf"/);
  assert.match(sayfa.text, /name="imza_mod" value="tek"/);
  assert.match(sayfa.text, /action="\/yonetim\/vitrin\/imza"/);
  assert.match((await ajan.get('/yonetim/vitrin')).text, /href="\/yonetim\/vitrin\?liste=imza"/, 'liste sayfalarında da sekme var');

  const gunlukOnce = (await pool.query(`SELECT count(*)::int AS n FROM islem_kayitlari WHERE tur = 'vitrin_guncellendi' AND mesaj LIKE 'Alt bilgi imzası%'`)).rows[0].n;
  for (const mod of ['tek', 'harf', 'tek']) {
    const r = await ajan.post('/yonetim/vitrin/imza').type('form').send({ _csrf: jeton, imza_mod: mod });
    assert.strictEqual(r.status, 302);
    assert.strictEqual(r.headers.location, '/yonetim/vitrin?liste=imza');
    assert.strictEqual(await imza.oku(), mod);
    assert.match((await ajan.get('/yonetim/vitrin?liste=imza')).text, new RegExp(`value="${mod}" checked`), 'form kayıtlı modu gösterir');
    // Ziyaretçi (girişsiz) sayfaları kayıttan hemen sonra yeni modla çizilir
    for (const yol of ['/', '/hakkimizda', '/iletisim', '/bu-sayfa-yok']) {
      assert.strictEqual(imzaModuSayfada((await request(app).get(yol)).text), mod, `${yol}: data-mod=${mod}`);
    }
  }
  const gunlukSonra = (await pool.query(`SELECT count(*)::int AS n, max(mesaj) AS son FROM islem_kayitlari WHERE tur = 'vitrin_guncellendi' AND mesaj LIKE 'Alt bilgi imzası%'`)).rows[0];
  assert.strictEqual(gunlukSonra.n - gunlukOnce, 3, 'her kayıt işlem günlüğüne yazıldı');

  // Geçersiz mod sessizce varsayılana düşer, ayar bozulmaz
  await ajan.post('/yonetim/vitrin/imza').type('form').send({ _csrf: jeton, imza_mod: 'hepsi' });
  assert.strictEqual(await imza.oku(), 'harf');
});

test('alt bilgi imzası: girişsiz erişim ve CSRF jetonsuz kayıt reddedilir, ayar değişmez', async () => {
  await imza.kaydet('harf');
  const sayfa = await request(app).get('/yonetim/vitrin?liste=imza');
  assert.strictEqual(sayfa.status, 302);
  assert.strictEqual(sayfa.headers.location, '/yonetim/giris');
  const post = await request(app).post('/yonetim/vitrin/imza').type('form').send({ imza_mod: 'tek' });
  assert.ok([302, 403].includes(post.status), 'girişsiz POST reddedilir');
  const { ajan } = await yonetici();
  const jetonsuz = await ajan.post('/yonetim/vitrin/imza').type('form').send({ imza_mod: 'tek' });
  assert.strictEqual(jetonsuz.status, 403);
  assert.strictEqual(await imza.oku(), 'harf', 'ayar değişmedi');
});

test('alt bilgi imzası: geçersiz POST /teklif (422) yanıtının footer\'ı da kayıtlı modu taşır', async () => {
  try {
    for (const mod of ['tek', 'harf']) {
      await imza.kaydet(mod);
      const r = await request(app).post('/teklif').type('form').send({ ad_soyad: 'A', telefon: '1', eposta: 'yanlis' });
      assert.strictEqual(r.status, 422);
      assert.strictEqual(imzaModuSayfada(r.text), mod, `POST /teklif 422: data-mod=${mod}`);
    }
  } finally { await imza.kaydet('harf'); }
});

test('alt bilgi imzası: sitede seçici yok, localStorage kullanılmıyor, mod sayfadan okunuyor', async () => {
  for (const mod of ['harf', 'tek']) {
    await imza.kaydet(mod);
    for (const yol of ['/', '/calismalar', '/hakkimizda', '/iletisim', '/teklif', '/kvkk']) {
      const html = (await request(app).get(yol)).text;
      assert.strictEqual(imzaModuSayfada(html), mod, `${yol}: imza data-mod=${mod}`);
      assert.ok(!/imza-mod|data-imza-mod|Harf başına|Tek fotoğraf/.test(html), `${yol}: seçici yok`);
    }
  }
  const js = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'js', 'footer-imza.js'), 'utf8');
  assert.ok(!/localStorage|sessionStorage|imza-mod/.test(js), 'footer-imza.js tarayıcıda hiçbir şey saklamaz, seçici aramaz');
  assert.match(js, /dataset\.mod/, 'mod sunucunun yazdığı data-mod özniteliğinden okunur');
  const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'css', 'footer-imza.css'), 'utf8');
  assert.ok(!/imza-mod/.test(css), 'seçici stili kalmadı');
});
