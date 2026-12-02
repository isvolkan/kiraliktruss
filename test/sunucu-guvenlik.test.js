// Sunucu / güvenlik / performans düzeltmeleri: CF başlığına güven, oturumsuz CSRF ve dönüş adresi, e-posta giriş sınırı, form uçlarında
// aynı kaynak ve genel POST sınırı, SITE_URL zorunluluğu, sıkıştırma, içerik özetli varlık adresleri, DATE ayrıştırıcısı, planlayıcı
// ayar doğrulaması, fiyat aralığı.
require('dotenv').config();
process.env.CF_IP_GUVEN = 'true'; // testler istemciyi CF-Connecting-IP ile ayırır
const { test, after } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');
const request = require('supertest');
const app = require('../app');
const pool = require('../db/pool');
const csrf = require('../lib/csrf');
const varlik = require('../lib/varlik');
const { kodlamaSec } = require('../lib/sikistir');
const { ayniKaynak } = require('../lib/ayni-kaynak');
const P = require('../lib/planlayici');
const { jetonu } = require('./yardimci/yonetim');

const KOK = path.join(__dirname, '..');
let ipNo = 0;
const yeniIp = () => `198.18.${Math.floor(++ipNo / 250)}.${(ipNo % 250) + 1}`;
const envGecici = (ad, deger) => {
  const eski = process.env[ad];
  process.env[ad] = deger;
  return () => { if (eski === undefined) delete process.env[ad]; else process.env[ad] = eski; };
};
const oturumCerezi = (r) => (r.headers['set-cookie'] || []).some((c) => /^connect\.sid=/.test(c));

after(() => pool.end());

// ---------- Madde 2: oturumsuz CSRF, dönüş adresi ----------

test('oturumsuz GET /yonetim/* oturum çerezi (ve oturum satırı) yaratmaz; giriş formu imzalı çift gönderim jetonu alır', async () => {
  for (let i = 0; i < 20; i++) {
    const g = await request(app).get('/yonetim/giris').expect(200);
    assert.strictEqual(oturumCerezi(g), false, 'giriş sayfası oturum açmamalı');
    assert.ok((g.headers['set-cookie'] || []).some((c) => /^y_giris_csrf=[0-9a-f]{64};.*Path=\/yonetim.*HttpOnly/i.test(c)));
    jetonu(g.text); // 64 hex jeton sayfada
  }
  const y = await request(app).get('/yonetim/teklifler').expect(302);
  assert.strictEqual(y.headers.location, '/yonetim/giris');
  assert.strictEqual(oturumCerezi(y), false, 'girişe yönlenen istek oturum açmamalı');
});

test('giriş POST: çerez yoksa ya da jeton çerezle tutmazsa 403; doğru çiftle form işlenir', async () => {
  const ajan = request.agent(app);
  const j = jetonu((await ajan.get('/yonetim/giris')).text);
  const ip = yeniIp();
  // Çerezsiz istemci aynı jetonla: 403
  await request(app).post('/yonetim/giris').set('CF-Connecting-IP', ip).type('form').send({ _csrf: j, eposta: 'x@sunucu-guvenlik.invalid', sifre: 'a' }).expect(403);
  // Çerezli ama yanlış jeton: 403
  await ajan.post('/yonetim/giris').set('CF-Connecting-IP', ip).type('form').send({ _csrf: 'f'.repeat(64), eposta: 'x@sunucu-guvenlik.invalid', sifre: 'a' }).expect(403);
  // Doğru çift: form işlenir (bilinmeyen hesap → 401)
  const r = await ajan.post('/yonetim/giris').set('CF-Connecting-IP', ip).type('form').send({ _csrf: j, eposta: 'yok-' + Date.now() + '@sunucu-guvenlik.invalid', sifre: 'a' });
  assert.strictEqual(r.status, 401);
  assert.strictEqual(oturumCerezi(r), false, 'başarısız giriş oturum açmaz');
});

test('dönüş adresi: yalnız göreli /yonetim yolu, en çok 200 karakter; "//" ve ters bölü reddedilir', () => {
  assert.strictEqual(csrf.gecerliDonus('/yonetim/teklifler?durum=yeni&sayfa=2'), true);
  assert.strictEqual(csrf.gecerliDonus('/yonetim'), true);
  for (const kotu of ['//kotu.test', '/yonetim//kotu.test', '/yonetim/\\kotu', 'https://kotu.test/yonetim', '/yonetimx', '/yonetim/' + 'a'.repeat(200), '', null]) {
    assert.strictEqual(csrf.gecerliDonus(kotu), false, String(kotu).slice(0, 40));
  }
});

test('girişten önce istenen yönetim sayfası çerezde saklanır (oturum açılmaz) ve girişten sonra oraya dönülür', async () => {
  const ajan = request.agent(app);
  const ilk = await ajan.get('/yonetim/teklifler?durum=yeni').expect(302);
  assert.ok((ilk.headers['set-cookie'] || []).some((c) => /^y_donus=/.test(c)));
  assert.strictEqual(oturumCerezi(ilk), false);
  const j = jetonu((await ajan.get('/yonetim/giris')).text);
  const r = await ajan.post('/yonetim/giris').set('CF-Connecting-IP', yeniIp()).type('form')
    .send({ _csrf: j, eposta: process.env.ADMIN_EMAIL, sifre: process.env.ADMIN_PASSWORD });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(r.headers.location, '/yonetim/teklifler?durum=yeni');
  assert.ok(oturumCerezi(r), 'girişte oturum açılır');
  // Girişten sonra oturum jetonu kullanılır: pano formları 64 hex jeton taşır
  jetonu((await ajan.get('/yonetim').expect(200)).text);
  await pool.query(`DELETE FROM oturumlar WHERE sid = $1`, [decodeURIComponent(r.headers['set-cookie'].find((c) => c.startsWith('connect.sid=')).split(';')[0].slice(12)).replace(/^s:/, '').split('.')[0]]);
});

// ---------- Madde 1 + 4: e-posta sınırı, giriş sınırı Türkçe ----------

test('e-posta sınırı IP\'den bağımsız: farklı adreslerden aynı hesaba gelen başarısız denemeler sayılır, sonra Türkçe 429', async () => {
  const geri = envGecici('HESAP_GENEL_SINIRI', '2');
  const eposta = `sinir-${Date.now()}@sunucu-guvenlik.invalid`; // kendi alan adı: başka dosyaların günlük sayımına karışmaz
  try {
    const dene = async () => {
      const ajan = request.agent(app);
      const j = jetonu((await ajan.get('/yonetim/giris')).text);
      return ajan.post('/yonetim/giris').set('CF-Connecting-IP', yeniIp()).type('form').send({ _csrf: j, eposta, sifre: 'yanlis' });
    };
    assert.strictEqual((await dene()).status, 401);
    assert.strictEqual((await dene()).status, 401);
    const r = await dene();
    assert.strictEqual(r.status, 429, 'üçüncü adres de aynı hesap sayacına düşer');
    assert.match(r.text, /çok fazla deneme/);
    assert.ok(Number(r.headers['retry-after']) >= 1);
  } finally { geri(); }
});

// ---------- Madde 5: aynı kaynak, genel POST sınırı ----------

test('POST /teklif ve /planla/kaydet: başka siteden gelen gönderi 403 (Türkçe); başlıksız ve aynı kaynak geçer', async () => {
  const capraz = await request(app).post('/teklif').set('CF-Connecting-IP', yeniIp()).set('Sec-Fetch-Site', 'cross-site').type('form').send({ ad_soyad: 'x' });
  assert.strictEqual(capraz.status, 403);
  assert.match(capraz.text, /sitemizin sayfasından gelmedi/);
  const origin = await request(app).post('/teklif').set('CF-Connecting-IP', yeniIp()).set('Origin', 'https://kotu.test').type('form').send({});
  assert.strictEqual(origin.status, 403);
  // Başlıksız (eski tarayıcı / test) ve aynı kaynak: doğrulamaya ulaşır (eksik alan → 422)
  assert.strictEqual((await request(app).post('/teklif').set('CF-Connecting-IP', yeniIp()).type('form').send({})).status, 422);
  assert.strictEqual((await request(app).post('/teklif').set('CF-Connecting-IP', yeniIp()).set('Sec-Fetch-Site', 'same-origin').set('Origin', 'null').type('form').send({})).status, 422);
  const plan = await request(app).post('/planla/kaydet').set('CF-Connecting-IP', yeniIp()).set('Sec-Fetch-Site', 'same-site').send({ kalip: 'duz' });
  if (plan.status !== 404) { // planlayıcı kapalıysa uç yoktur
    assert.strictEqual(plan.status, 403);
    assert.ok(plan.body.hata, 'betiğe JSON');
  }
  // Birim: üç sonuç
  const istek = (h) => ({ get: (k) => h[k.toLowerCase()], });
  assert.strictEqual(ayniKaynak(istek({})), 'bilinmiyor');
  assert.strictEqual(ayniKaynak(istek({ 'sec-fetch-site': 'same-origin' })), 'ayni');
  assert.strictEqual(ayniKaynak(istek({ origin: 'http://a.test', host: 'a.test' })), 'ayni');
  assert.strictEqual(ayniKaynak(istek({ origin: 'http://b.test', host: 'a.test' })), 'baska');
  assert.strictEqual(ayniKaynak(istek({ 'sec-fetch-site': 'same-site' })), 'baska');
});

test('genel POST sınırı doğrulamadan önce çalışır; POST /teklif iki yönlendiriciden geçse de bir kez sayılır; Türkçe 429', async () => {
  const geri = envGecici('GENEL_POST_SINIRI', '3');
  const ip = yeniIp();
  try {
    for (let i = 0; i < 3; i++) assert.strictEqual((await request(app).post('/teklif').set('CF-Connecting-IP', ip).type('form').send({})).status, 422, 'deneme ' + i);
    const r = await request(app).post('/teklif').set('CF-Connecting-IP', ip).type('form').send({});
    assert.strictEqual(r.status, 429);
    assert.match(r.text, /Kısa sürede çok fazla istek geldi/);
    assert.ok(Number(r.headers['retry-after']) >= 1);
    // Başka istemci etkilenmez
    assert.strictEqual((await request(app).post('/teklif').set('CF-Connecting-IP', yeniIp()).type('form').send({})).status, 422);
  } finally { geri(); }
});

// ---------- Madde 6: SITE_URL ----------

test('canlıda SITE_URL yoksa ya da bozuksa uygulama açılışta anlaşılır hatayla durur; geliştirmede gerekmez', () => {
  const calistir = (env) => spawnSync(process.execPath, ['-e', "require('./app')"], {
    cwd: KOK, encoding: 'utf8', timeout: 20000,
    env: { ...process.env, SESSION_SECRET: 'test-anahtar', SITE_URL: '', ...env },
  });
  const yok = calistir({ NODE_ENV: 'production' });
  assert.notStrictEqual(yok.status, 0);
  assert.match(yok.stderr, /SITE_URL tanımlı değil/);
  const bozuk = calistir({ NODE_ENV: 'production', SITE_URL: 'ftp://x' });
  assert.notStrictEqual(bozuk.status, 0);
  assert.match(bozuk.stderr, /SITE_URL http:\/\/ ya da https:\/\//);
  assert.strictEqual(calistir({ NODE_ENV: 'production', SITE_URL: 'https://ornek.test' }).status, 0);
  assert.strictEqual(calistir({ NODE_ENV: 'development' }).status, 0);
});

// ---------- Madde 12: sıkıştırma, varlık adresleri ----------

test('kodlamaSec: br önce, q=0 kapatır, * joker, kodlama yoksa null', () => {
  assert.strictEqual(kodlamaSec('gzip, deflate, br'), 'br');
  assert.strictEqual(kodlamaSec('gzip'), 'gzip');
  assert.strictEqual(kodlamaSec('br;q=0, gzip'), 'gzip');
  assert.strictEqual(kodlamaSec('gzip;q=1, br;q=0.5'), 'gzip');
  assert.strictEqual(kodlamaSec('*'), 'br');
  assert.strictEqual(kodlamaSec('identity'), null);
  assert.strictEqual(kodlamaSec(''), null);
  assert.strictEqual(kodlamaSec(undefined), null);
});

// Ham (açılmamış) gövde için doğrudan HTTP: supertest br gövdesini kendisi açmaya çalışır
const http = require('http');
let sunucu;
function hamGet(yol, basliklar = {}) {
  if (!sunucu) sunucu = app.listen(0);
  return new Promise((ok, ret) => {
    http.get({ host: '127.0.0.1', port: sunucu.address().port, path: yol, headers: basliklar }, (r) => {
      const p = [];
      r.on('data', (c) => p.push(c));
      r.on('end', () => ok({ status: r.statusCode, headers: r.headers, body: Buffer.concat(p) }));
    }).on('error', ret);
  });
}
after(() => { if (sunucu) sunucu.close(); });

test('dinamik sayfa: br / gzip ile sıkıştırılır, Vary yazılır, ETag + 304 çalışır, HEAD gövdesiz; 1 KB altı sıkıştırılmaz', async () => {
  const br = await hamGet('/kvkk', { 'Accept-Encoding': 'br' });
  assert.strictEqual(br.status, 200);
  assert.strictEqual(br.headers['content-encoding'], 'br');
  assert.match(br.headers.vary, /Accept-Encoding/);
  assert.match(br.headers['content-type'], /text\/html; charset=utf-8/);
  assert.match(zlib.brotliDecompressSync(br.body).toString('utf8'), /<!doctype html>/i);
  const gz = await request(app).get('/kvkk').set('Accept-Encoding', 'gzip');
  assert.strictEqual(gz.headers['content-encoding'], 'gzip');
  assert.match(gz.text, /KVKK/); // supertest gzip'i açar
  const yok = await request(app).get('/kvkk').set('Accept-Encoding', 'identity');
  assert.strictEqual(yok.headers['content-encoding'], undefined);
  const portsuz = (t) => t.replace(/127\.0\.0\.1:\d+/g, 'H'); // supertest her istekte başka port açar (canonical adresi)
  assert.strictEqual(portsuz(yok.text), portsuz(gz.text), 'açılan gövde sıkıştırmasızla aynı');
  assert.ok(br.headers.etag && br.headers.etag !== yok.headers.etag, 'kodlama başına ayrı ETag');
  assert.strictEqual((await hamGet('/kvkk', { 'Accept-Encoding': 'br', 'If-None-Match': br.headers.etag })).status, 304); // aynı sunucu: aynı canonical
  const bas = await request(app).head('/kvkk').set('Accept-Encoding', 'br');
  assert.strictEqual(bas.headers['content-encoding'], undefined);
  assert.ok(Number(bas.headers['content-length']) > 0 && !bas.text, 'HEAD: uzunluk var, gövde yok');
  const kucuk = await request(app).get('/saglik').set('Accept-Encoding', 'br');
  assert.strictEqual(kucuk.headers['content-encoding'], undefined);
});

test('statik CSS/JS: ?v=<güncel özet> bir yıl immutable; ?v\'siz ve bayat ?v no-cache; sıkıştırılmış kopya bellekten, Range bozulmaz', async () => {
  const adres = varlik.varlik('/css/site.css');
  assert.match(adres, /^\/css\/site\.css\?v=[0-9a-f]{10}$/);
  const sayfa = await request(app).get('/kvkk');
  assert.ok(sayfa.text.includes(`href="${adres}"`), 'bas.ejs özetli adresi basar');
  // İlk sıkıştırılmış istek arka planda hazırlar (bu istek sıkıştırmasız gidebilir); hazır olunca bellekten
  await request(app).get(adres).set('Accept-Encoding', 'br');
  let s;
  for (let i = 0; i < 50; i++) {
    s = await hamGet(adres, { 'Accept-Encoding': 'br' });
    if (s.headers['content-encoding'] === 'br') break;
    await new Promise((ok) => setTimeout(ok, 100));
  }
  assert.strictEqual(s.headers['content-encoding'], 'br');
  assert.strictEqual(s.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.match(s.headers.vary, /Accept-Encoding/);
  const asil = require('fs').readFileSync(path.join(KOK, 'public', 'css', 'site.css'));
  assert.ok(zlib.brotliDecompressSync(s.body).equals(asil), 'açılan içerik dosyayla aynı');
  await request(app).get(adres).set('Accept-Encoding', 'br').set('If-None-Match', s.headers.etag).expect(304);
  const surumsuz = await request(app).get('/css/site.css').set('Accept-Encoding', 'identity');
  assert.strictEqual(surumsuz.headers['cache-control'], 'no-cache');
  assert.strictEqual((await request(app).get('/css/site.css?v=0000000000')).headers['cache-control'], 'no-cache', 'bayat özet immutable almaz');
  const parca = await request(app).get(adres).set('Accept-Encoding', 'br').set('Range', 'bytes=0-9');
  assert.strictEqual(parca.status, 206);
  assert.strictEqual(parca.headers['content-encoding'], undefined, 'Range sıkıştırmasız (express.static)');
  // Yok / dışarı çıkan yol: adres olduğu gibi
  assert.strictEqual(varlik.varlik('/css/olmayan.css'), '/css/olmayan.css');
  assert.strictEqual(varlik.dosyaYolu('/../app.js'), null);
  assert.strictEqual(varlik.dosyaYolu('/.env'), null);
});

test('three.js sürüm klasöründe; /planla modulepreload ile önden ister ve yerel betikleri özetli adresle bağlar', async () => {
  const r = await request(app).get('/planla');
  if (r.status === 404) return; // planlayıcı kapalı
  const harita = JSON.parse(r.text.match(/<script type="importmap" nonce="[^"]+">([\s\S]*?)<\/script>/)[1]).imports;
  assert.match(harita.three, /^\/vendor\/three-0\.160\.0\/three\.module(\.min)?\.js$/);
  assert.strictEqual(harita['three/addons/'], '/vendor/three-0.160.0/addons/');
  assert.ok(r.text.includes(`<link rel="modulepreload" href="${harita.three}">`));
  assert.match(r.text, /<script type="module" src="\/js\/planla-3d\.js\?v=[0-9a-f]{10}">/);
  const v = await request(app).get(harita['three/addons/'] + 'controls/OrbitControls.js').expect(200);
  assert.match(v.headers['cache-control'], /immutable/);
});

test('ziyaretçi sayfalarındaki her yerel CSS / JS bağlantısı özetli; oneriler-sayfa.css preload adresi stil bağlantısıyla birebir aynı', async () => {
  for (const yol of ['/', '/calismalar', '/planla', '/hakkimizda', '/iletisim', '/kvkk', '/teklif', '/teklif/tesekkurler', '/yok', '/yonetim/giris']) {
    const r = await request(app).get(yol);
    if (yol === '/planla' && r.status === 404) continue; // planlayıcı kapalı
    const adresler = [...r.text.matchAll(/<(?:link|script)\b[^>]*\b(?:href|src)="(\/(?:css|js)\/[^"]+)"/g)].map((m) => m[1]);
    assert.ok(adresler.length, yol + ' yerel bağlantı var');
    for (const a of adresler) assert.match(a, /^\/(css|js)\/[a-z0-9-]+\.(css|js)\?v=[0-9a-f]{10}$/, `${yol}: ${a}`);
    const onden = r.text.match(/<link rel="preload" href="([^"]*oneriler-sayfa\.css[^"]*)" as="style">/);
    if (onden) assert.ok(r.text.includes(`<link rel="stylesheet" href="${onden[1]}">`), yol + ': preload boşa gitmesin');
  }
});

// ---------- Madde 10: DATE ----------

test('pg DATE ham "YYYY-AA-GG" dizesi döner; yönetim görünüm yardımcıları dizeyle doğru gün yazar', async () => {
  const { rows } = await pool.query(`SELECT '2026-03-05'::date AS g`);
  assert.strictEqual(rows[0].g, '2026-03-05');
  const { yt } = require('../lib/yonetim-yardim');
  assert.strictEqual(yt.uzun('2026-03-05'), '5 Mart 2026');
  assert.strictEqual(yt.kisa('2026-12-31'), '31 Ara');
});

// ---------- Madde 7: planlayıcı ayar doğrulaması ----------

test('ayarDogrula: nokta yalnız tam binlik biçiminde ayırıcı; boylar en az 0,1 m', () => {
  const d = (g) => P.ayarDogrula({ boylar: '3', ...g });
  assert.strictEqual(d({ metretul_fiyat: '1.250' }).deger.metretulFiyat, 1250);
  assert.strictEqual(d({ stok: '1.000.000' }).deger.stok, 1000000);
  assert.strictEqual(d({ metretul_fiyat: '1.250,5' }).deger.metretulFiyat, 1250.5);
  assert.strictEqual(d({ metretul_fiyat: '12.5' }).deger.metretulFiyat, 12.5, 'binlik biçimi değil: ondalık');
  assert.strictEqual(d({ metretul_fiyat: '0.500' }).deger.metretulFiyat, 0.5, 'baştaki 0 binlik sayılmaz');
  assert.ok(d({ metretul_fiyat: '12.34.5' }).hatalar.metretul_fiyat);
  assert.ok(P.ayarDogrula({ boylar: '3; 0,05' }).hatalar.boylar, '5 cm boy reddedilir');
  assert.strictEqual(P.ayarDogrula({ boylar: '3; 0,1' }).hatalar.boylar, undefined);
});
