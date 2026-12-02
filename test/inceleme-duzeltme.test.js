// Bağımsız incelemenin bulgularının regresyon testleri: giriş kapısı ve e-posta sayacı, varlık yolu / özet belleği, sıkıştırma
// belleği ve başlık sırası, aynı kaynak, giriş sayfası jetonu, SITE_URL. Her testin başındaki sayı bulgu numarasıdır.
require('dotenv').config();
process.env.CF_IP_GUVEN = 'true'; // testler istemciyi CF-Connecting-IP ile ayırır
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const bcrypt = require('bcryptjs');
const request = require('supertest');

require('../lib/test-koruma').zorunlu(); // giriş denemeleri işlem günlüğüne yazar

const app = require('../app');
const pool = require('../db/pool');
const varlik = require('../lib/varlik');
const sikistir = require('../lib/sikistir');
const { ayniKaynak } = require('../lib/ayni-kaynak');
const { siteUrlDogrula, siteAdresi } = require('../lib/girdi');
const { jetonu } = require('./yardimci/yonetim');

const sunucu = app.listen(0);
after(async () => {
  sunucu.closeAllConnections();
  sunucu.close();
  await pool.end();
});

const bekle = (ms) => new Promise((ok) => setTimeout(ok, ms));
const envGecici = (degerler) => {
  const eski = Object.fromEntries(Object.keys(degerler).map((k) => [k, process.env[k]]));
  Object.assign(process.env, degerler);
  return () => {
    for (const [k, v] of Object.entries(eski)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  };
};
const epostaUret = (ad) => `${ad}-${Date.now()}@inceleme-test.invalid`;
let ipNo = 0;
const yeniIp = () => `198.19.0.${++ipNo}`;

// ---------- 1 + 10: giriş kapısı ----------

// Giriş formunun çerezi ve jetonu
async function girisFormu() {
  const r = await request(sunucu).get('/yonetim/giris').expect(200);
  return { cerez: r.headers['set-cookie'].find((c) => c.startsWith('y_giris_csrf=')).split(';')[0], jeton: jetonu(r.text) };
}
// Giriş isteği. Dönüş: { istek, durum }; istek.destroy() bağlantıyı koparır (durum o zaman null olur)
function girisGonder(form, eposta) {
  const govde = new URLSearchParams({ _csrf: form.jeton, eposta, sifre: 'yanlis' }).toString();
  let istek;
  const durum = new Promise((ok) => {
    istek = http.request({
      host: '127.0.0.1', port: sunucu.address().port, method: 'POST', path: '/yonetim/giris', agent: false,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(govde),
        Cookie: form.cerez, 'CF-Connecting-IP': yeniIp(),
      },
    }, (r) => { r.resume(); r.on('end', () => ok(r.statusCode)); });
    istek.on('error', () => ok(null));
    istek.on('close', () => ok(null));
    istek.end(govde);
  });
  return { istek, durum };
}
// bcrypt.compare'i geçici olarak değiştirir (rota her çağrıda modülden okur)
async function bcryptYerine(sahte, is) {
  const asil = bcrypt.compare;
  bcrypt.compare = sahte;
  try { await is(); } finally { bcrypt.compare = asil; }
}

test('1 gecikme beklerken kopan istekler giriş kapısını tüketmez ve bcrypt\'e ulaşmaz', async () => {
  const geri = envGecici({ HESAP_GECIKME_ESIGI: '1', BCRYPT_ESZAMANLI: '1' });
  let cagri = 0;
  try {
    await bcryptYerine(async () => { cagri++; return false; }, async () => {
      const form = await girisFormu();
      const eposta = epostaUret('kopan');
      assert.strictEqual(await girisGonder(form, eposta).durum, 401); // sayaç 1: gecikme henüz yok
      for (let i = 0; i < 3; i++) { // sonrakiler 250 / 500 / 750 ms bekletilir; beklerken koparılır
        const g = girisGonder(form, eposta);
        await bekle(120);
        g.istek.destroy();
        assert.strictEqual(await g.durum, null, 'yanıt gelmeden koparıldı');
      }
      await bekle(1100); // en uzun gecikme de geçsin
      assert.strictEqual(cagri, 1, 'kopan istekler şifre denetimine ulaşmadı');
      for (let i = 0; i < 3; i++) {
        assert.strictEqual(await girisGonder(form, epostaUret('sonra' + i)).durum, 401, 'kapı açık (503 değil)');
      }
    });
  } finally { geri(); }
});

test('1 + 10 dolu kapının 503 yanıtı e-posta sayacına yazılmaz; kapı her yanıtta bir kez bırakılır', async () => {
  const geri = envGecici({ HESAP_GENEL_SINIRI: '2', BCRYPT_ESZAMANLI: '1' });
  let birak, girdi;
  const iceride = new Promise((ok) => { girdi = ok; });
  const kilit = new Promise((ok) => { birak = ok; });
  let ilk = true;
  try {
    await bcryptYerine(async () => { if (ilk) { ilk = false; girdi(); await kilit; } return false; }, async () => {
      const form = await girisFormu();
      const isgal = girisGonder(form, epostaUret('isgal'));
      await iceride;
      const eposta = epostaUret('dolu');
      for (let i = 0; i < 4; i++) assert.strictEqual(await girisGonder(form, eposta).durum, 503, 'kapı dolu ' + i);
      birak();
      assert.strictEqual(await isgal.durum, 401);
      // 503'ler sayılmadı: iki gerçek deneme hakkı duruyor, üçüncüsü 429
      assert.strictEqual(await girisGonder(form, eposta).durum, 401);
      assert.strictEqual(await girisGonder(form, eposta).durum, 401);
      assert.strictEqual(await girisGonder(form, eposta).durum, 429);
      // Kapı tam bir kez azaldıysa sınır hâlâ 1'dir: yeni bir işgal varken ikinci istek 503 alır
      let birak2, girdi2;
      const iceride2 = new Promise((ok) => { girdi2 = ok; });
      const kilit2 = new Promise((ok) => { birak2 = ok; });
      bcrypt.compare = async () => { girdi2(); await kilit2; return false; };
      const isgal2 = girisGonder(form, epostaUret('isgal2'));
      await iceride2;
      assert.strictEqual(await girisGonder(form, epostaUret('ikinci')).durum, 503);
      birak2();
      assert.strictEqual(await isgal2.durum, 401);
    });
  } finally { birak(); geri(); }
});

// ---------- 2 + 11: varlık yolları ve özet belleği ----------

test('2 çoklu "/" tek kayda iner; özet belleği normalize yolla anahtarlanır ve sınırlıdır', () => {
  varlik.temizle();
  const asil = varlik.ozet('/css/site.css');
  assert.ok(asil);
  for (const y of ['//css/site.css', '/css//site.css', '///css////site.css', '/css/site.css?v=1']) {
    assert.strictEqual(varlik.ozet(y), asil, y);
  }
  assert.strictEqual(varlik.bellekBoyutu(), 1);
  assert.strictEqual(varlik.dosyaYolu('//css///site.css'), varlik.dosyaYolu('/css/site.css'));
  assert.strictEqual(varlik.dosyaYolu('//.env'), null);
  assert.match(varlik.onbellekBasligi({ query: {} }, '//vendor//a.js'), /immutable/);
  const sinir = varlik.SINIRLAR.kayit;
  varlik.SINIRLAR.kayit = 2;
  try {
    varlik.temizle();
    for (const y of ['/css/site.css', '/js/site.js', '/js/planla.js', '/js/planla-hesap.js']) assert.ok(varlik.ozet(y), y);
    assert.strictEqual(varlik.bellekBoyutu(), 2);
  } finally { varlik.SINIRLAR.kayit = sinir; varlik.temizle(); }
});

test('11 ters bölü (düz ya da %5c) içeren yol reddedilir', () => {
  for (const y of ['/css\\site.css', '/css%5csite.css', '/css%5Csite.css', '/css/..\\..\\.env', '/\\.env']) {
    assert.strictEqual(varlik.dosyaYolu(y), null, y);
    assert.strictEqual(varlik.ozet(y), null, y);
  }
  assert.ok(varlik.dosyaYolu('/css/site.css?x=%5c'), 'sorgudaki işaret yolu etkilemez');
});

// ---------- 3 + 4: sıkıştırma ----------

test('3 sınırı aşan güncellemede bayat kopya silinir; bayt muhasebesi eksiye düşmez', async () => {
  const klasor = fs.mkdtempSync(path.join(os.tmpdir(), 'sikistir-'));
  const dosya = path.join(klasor, 'a.js');
  const sinir = sikistir.SINIRLAR.bellekBayt;
  const hazirla = () => sikistir.hazirla(dosya, 'gzip', fs.statSync(dosya));
  try {
    sikistir.temizle();
    sikistir.SINIRLAR.bellekBayt = 200;
    fs.writeFileSync(dosya, 'a'.repeat(2000)); // sıkışmış hâli sınırın altında
    await hazirla();
    assert.strictEqual(sikistir.durum().kayit, 1);
    const ilkBayt = sikistir.durum().bellekBayt;
    assert.ok(ilkBayt > 0 && ilkBayt <= 200);
    await hazirla(); // aynı boyla güncelleme: iki kez toplanmaz
    assert.deepStrictEqual(sikistir.durum(), { kayit: 1, bellekBayt: ilkBayt });
    fs.writeFileSync(dosya, require('crypto').randomBytes(4000)); // sıkışmaz: sınırı aşar
    for (let i = 0; i < 3; i++) {
      await hazirla();
      assert.deepStrictEqual(sikistir.durum(), { kayit: 0, bellekBayt: 0 }, 'tur ' + i);
    }
  } finally {
    sikistir.SINIRLAR.bellekBayt = sinir;
    sikistir.temizle();
    fs.rmSync(klasor, { recursive: true, force: true });
  }
});

test('4 sıkıştırma hata verirse Content-Encoding yazılmamış olur', async () => {
  const basliklar = {};
  let gonderilen = null;
  let bitti;
  const bekle = new Promise((ok) => { bitti = ok; });
  const res = {
    statusCode: 200,
    send: (g) => { gonderilen = g; bitti(); },
    get: (k) => basliklar[k.toLowerCase()], set: (k, v) => { basliklar[k.toLowerCase()] = v; },
    type: () => { basliklar['content-type'] = 'text/html; charset=utf-8'; }, vary: () => {},
  };
  sikistir.dinamik({ headers: { 'accept-encoding': 'gzip' } }, res, () => {});
  const asil = zlib.gzip;
  zlib.gzip = (_veri, _ayar, cb) => cb(new Error('zlib hatası'));
  try {
    res.send('x'.repeat(5000));
    await bekle;
  } finally { zlib.gzip = asil; }
  assert.strictEqual(basliklar['content-encoding'], undefined);
  assert.strictEqual(gonderilen, 'x'.repeat(5000));
});

// ---------- 5, 6, 9 ----------

test('5 aynı kaynak: büyük harf ve varsayılan port fark yaratmaz', () => {
  const sonuc = (origin, host) => ayniKaynak({ get: (k) => ({ origin, host })[k.toLowerCase()] });
  assert.strictEqual(sonuc('http://a.test', 'A.Test'), 'ayni');
  assert.strictEqual(sonuc('http://a.test', 'a.test:80'), 'ayni');
  assert.strictEqual(sonuc('https://a.test', 'A.TEST:443'), 'ayni');
  assert.strictEqual(sonuc('https://A.test:443', 'a.test'), 'ayni');
  assert.strictEqual(sonuc('http://a.test:3000', 'a.test:3000'), 'ayni');
  assert.strictEqual(sonuc('https://a.test', 'a.test:80'), 'baska');
  assert.strictEqual(sonuc('http://a.test:3000', 'a.test'), 'baska');
  assert.strictEqual(sonuc('http://a.test', 'kotu@a.test'), 'baska');
  assert.strictEqual(sonuc('http://a.test', 'a.test/yol'), 'baska');
  assert.strictEqual(sonuc('http://a.test', undefined), 'baska');
});

test('6 /yonetim/giris/ (sonda /) de giriş jetonu alır', async () => {
  const r = await request(app).get('/yonetim/giris/').expect(200);
  jetonu(r.text);
});

test('9 SITE_URL yalnız kök adres; siteAdresi origin döner', () => {
  assert.strictEqual(siteUrlDogrula('https://ornek.test'), 'https://ornek.test');
  assert.strictEqual(siteUrlDogrula('https://Ornek.test:443/'), 'https://ornek.test');
  assert.strictEqual(siteUrlDogrula('http://localhost:3000'), 'http://localhost:3000');
  for (const kotu of ['https://ornek.test/yol', 'https://ornek.test//', 'https://ornek.test/.', 'https://ornek.test?a=1',
    'https://ornek.test/?', 'https://ornek.test#x', 'https://ornek.test#', 'https://k:p@ornek.test', 'https://@ornek.test',
    ' https://ornek.test', 'https://ornek.test ', 'https://ornek.test\n', 'https:ornek.test', 'https://ornek.test\\yol']) {
    assert.throws(() => siteUrlDogrula(kotu), /SITE_URL/, JSON.stringify(kotu));
  }
  const geri = envGecici({ SITE_URL: 'https://Ornek.test/' });
  try { assert.strictEqual(siteAdresi({}), 'https://ornek.test'); } finally { geri(); }
});
