// Grup B eksik otomatik testler: CSRF, üretim/yerel çerezler, giriş ve form hız sınırları,
// hata sayfaları (500/404), genelPost tekil sayım, /footer-foto.json şeması ve eski *.html 301 yönlendirmeleri.
require('dotenv').config();
process.env.CF_IP_GUVEN = 'true'; // her senaryo ayrı istemci IP'siyle izole edilir
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const path = require('path');
const { spawnSync } = require('child_process');
const express = require('express');
const request = require('supertest');

require('../lib/test-koruma').zorunlu();

const app = require('../app');
const pool = require('../db/pool');
const hataYakala = require('../lib/hata');
const P = require('../lib/planlayici');
const kayitIzle = require('./kayit-temizle');
const { jetonu, girisYap, geciciYonetici } = require('./yardimci/yonetim');

const KOK = path.join(__dirname, '..');
const DAMGA = Date.now();
const ETIKET = 'TEST-eksik-b-' + DAMGA;

let kayitTemizle = async () => {};
let olayIlk = 0;
let gecici;
let oturum;
let eskiPlanAyar = null;
const eklenenPlanlar = [];
const eklenenOturumlar = [];

// Her çağrıda farklı /24 bloğunda benzersiz IP üretir (hız sınırı ve blok payı sızmasın)
let ipNo = 0;
const yeniIp = () => `198.18.${++ipNo}.10`;

const envGecici = (ad, deger) => {
  const eski = process.env[ad];
  process.env[ad] = deger;
  return () => {
    if (eski === undefined) delete process.env[ad];
    else process.env[ad] = eski;
  };
};

const yarin = () => new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
const gecerliTeklif = (ek = {}) => ({
  ad_soyad: ETIKET + ' Müşteri',
  telefon: '0555 123 45 67',
  eposta: 'eksik-b@example.com',
  etkinlik_turu: 'Fuar standı',
  sehir: 'İstanbul',
  tarih: yarin(),
  gun_sayisi: '2',
  kvkk: 'on',
  ...ek,
});

function sidKaydet(res) {
  const c = (res.headers['set-cookie'] || []).find((x) => /^connect\.sid=/.test(x));
  if (!c) return;
  const ham = decodeURIComponent(c.split(';')[0].slice('connect.sid='.length));
  const sid = ham.replace(/^s:/, '').split('.')[0];
  if (sid) eklenenOturumlar.push(sid);
}

async function teklifOlustur(ek = '') {
  const { rows } = await pool.query(
    `INSERT INTO teklifler (ad_soyad, firma, telefon, eposta, etkinlik_turu, sehir, tarih, kvkk_onay)
     VALUES ($1, 'Eksik B Test A.Ş.', '05321234567', 'eksik-b@example.com', 'Fuar standı', 'Ankara', now() + interval '10 days', true)
     RETURNING id`,
    [ETIKET + ek],
  );
  return rows[0].id;
}

before(async () => {
  kayitTemizle = await kayitIzle(pool);
  olayIlk = (await pool.query('SELECT coalesce(max(id), 0)::int AS n FROM olay_kayitlari')).rows[0].n;
  gecici = await geciciYonetici(pool, ETIKET);
  oturum = await girisYap(gecici.eposta, gecici.sifre);
  eskiPlanAyar = (await pool.query('SELECT * FROM planlayici_ayarlar WHERE id = 1')).rows[0] || null;
});

after(async () => {
  await kayitTemizle();
  if (process.env.TEST_TOPLU !== '1') {
    await pool.query('DELETE FROM olay_kayitlari WHERE id > $1', [olayIlk]);
  }
  await pool.query('DELETE FROM teklifler WHERE ad_soyad LIKE $1', [ETIKET + '%']);
  if (eklenenPlanlar.length) {
    await pool.query('DELETE FROM planlayici_planlar WHERE id = ANY($1)', [eklenenPlanlar]);
  }
  if (eklenenOturumlar.length) {
    await pool.query('DELETE FROM oturumlar WHERE sid = ANY($1)', [eklenenOturumlar]);
  }
  if (eskiPlanAyar) {
    await pool.query(
      `UPDATE planlayici_ayarlar SET acik = $1, profiller = $2, boylar = $3, stok_metretul = $4, metretul_fiyat = $5,
         kurulum_ucreti = $6, para_notu = $7, varsayilan = $8, guncelleme = $9 WHERE id = 1`,
      [eskiPlanAyar.acik, JSON.stringify(eskiPlanAyar.profiller), JSON.stringify(eskiPlanAyar.boylar),
        eskiPlanAyar.stok_metretul, eskiPlanAyar.metretul_fiyat, eskiPlanAyar.kurulum_ucreti,
        eskiPlanAyar.para_notu, eskiPlanAyar.varsayilan, eskiPlanAyar.guncelleme],
    );
    P.onbellegiTemizle();
  }
  if (gecici) await gecici.sil();
  await pool.end();
});

// ---------- 1) lib/csrf.js ----------

test('1a: CSRF maskesi bozuk token ve başka oturumun tokenı 403 döner', async () => {
  const { ajan, jeton } = oturum;
  const tId = await teklifOlustur(' CsrfBozuk');

  // Maske kısmı (ilk 16 bayt) değiştirilince çözülen sır bozulur → 403
  const ilkBayt = (parseInt(jeton.slice(0, 2), 16) ^ 0xff).toString(16).padStart(2, '0');
  const bozukMaske = ilkBayt + jeton.slice(2);
  // Maskeli sır kısmı (son 16 bayt) değiştirilince → 403
  const sonBayt = (parseInt(jeton.slice(-2), 16) ^ 0xff).toString(16).padStart(2, '0');
  const bozukSir = jeton.slice(0, -2) + sonBayt;

  for (const kotu of [bozukMaske, bozukSir, jeton.slice(0, 63), jeton + 'a', 'z'.repeat(64), '']) {
    const r = await ajan.post(`/yonetim/teklifler/${tId}/okundu`)
      .type('form')
      .send({ _csrf: kotu });
    assert.strictEqual(r.status, 403, 'bozuk token 403 vermeli: ' + kotu.slice(0, 12));
  }

  // Başka girişli oturumun geçerli jetonu bu oturumda 403 döner
  const baskaOturum = await girisYap(gecici.eposta, gecici.sifre);
  const caprazOturum = await ajan.post(`/yonetim/teklifler/${tId}/okundu`)
    .type('form')
    .send({ _csrf: baskaOturum.jeton });
  assert.strictEqual(caprazOturum.status, 403, 'başka oturumun jetonu kabul edilmemeli');

  // Girişsiz iki ayrı istemci: başkasının giriş jetonu ve bozuk maske → 403
  const ajanA = request.agent(app);
  const ajanB = request.agent(app);
  const jA = jetonu((await ajanA.get('/yonetim/giris').expect(200)).text);
  const jB = jetonu((await ajanB.get('/yonetim/giris').expect(200)).text);
  const ip = yeniIp();
  const bozukGiris = ((parseInt(jA.slice(0, 2), 16) ^ 0x01).toString(16).padStart(2, '0')) + jA.slice(2);
  await ajanA.post('/yonetim/giris').set('CF-Connecting-IP', ip).type('form')
    .send({ _csrf: bozukGiris, eposta: 'yok@eksik-b.invalid', sifre: 'x' }).expect(403);
  await ajanA.post('/yonetim/giris').set('CF-Connecting-IP', ip).type('form')
    .send({ _csrf: jB, eposta: 'yok@eksik-b.invalid', sifre: 'x' }).expect(403);
});

test('1b: BREACH XOR maske — her yanıtta farklı token üretilir; farklı maskeli tokenlar çoklu sekmede iki kez geçerlidir', async () => {
  const { ajan } = oturum;
  const tId = await teklifOlustur(' CsrfSekme');

  // Aynı oturumdan iki ayrı yanıt (iki sekme): token metinleri farklı olmalı
  const j1 = jetonu((await ajan.get('/yonetim').expect(200)).text);
  const j2 = jetonu((await ajan.get('/yonetim').expect(200)).text);
  assert.notStrictEqual(j1, j2, 'her yanıtta farklı XOR maskeli jeton üretilmeli');

  // Aynı oturum sırrının iki farklı maskeli hâli de geçerlidir
  await ajan.post(`/yonetim/teklifler/${tId}/okundu`).set('X-Istek', 'fetch').type('form').send({ _csrf: j1 }).expect(200);
  await ajan.post(`/yonetim/teklifler/${tId}/okunmadi`).type('form').send({ _csrf: j2 }).expect(302);

  // Aynı sırrı yeni bir rastgele maskeyle yeniden maskeleyip iki kez göndermek de geçerlidir
  const ham1 = Buffer.from(j1, 'hex');
  const sir = Buffer.allocUnsafe(16);
  for (let i = 0; i < 16; i++) sir[i] = ham1[16 + i] ^ ham1[i];
  const yeniMaskeli = () => {
    const m = crypto.randomBytes(16);
    const g = Buffer.allocUnsafe(16);
    for (let i = 0; i < 16; i++) g[i] = sir[i] ^ m[i];
    return Buffer.concat([m, g]).toString('hex');
  };
  const m1 = yeniMaskeli();
  const m2 = yeniMaskeli();
  assert.notStrictEqual(m1, m2);
  await ajan.post(`/yonetim/teklifler/${tId}/okundu`).set('X-Istek', 'fetch').type('form').send({ _csrf: m1 }).expect(200);
  await ajan.post(`/yonetim/teklifler/${tId}/okunmadi`).type('form').send({ _csrf: m2 }).expect(302);

  // Girişsiz sayfada da aynı çerezle her yanıtta farklı maske üretilir ve ikisi de CSRF'yi geçer (401)
  const girisAjan = request.agent(app);
  const g1 = jetonu((await girisAjan.get('/yonetim/giris').expect(200)).text);
  const g2 = jetonu((await girisAjan.get('/yonetim/giris').expect(200)).text);
  assert.notStrictEqual(g1, g2);
  const ip = yeniIp();
  await girisAjan.post('/yonetim/giris').set('CF-Connecting-IP', ip).type('form')
    .send({ _csrf: g1, eposta: 'yok1@eksik-b.invalid', sifre: 'x' }).expect(401);
  await girisAjan.post('/yonetim/giris').set('CF-Connecting-IP', ip).type('form')
    .send({ _csrf: g2, eposta: 'yok2@eksik-b.invalid', sifre: 'x' }).expect(401);
});

test('1c: Sec-Fetch-Site: cross-site veya farklı Origin ile yönetim ve giriş POST 403; iki başlık da yokken geçer', async () => {
  const { ajan, jeton } = oturum;
  const tId = await teklifOlustur(' CsrfKaynak');

  // Yönetim POST: cross-site veya farklı Origin → 403
  await ajan.post(`/yonetim/teklifler/${tId}/okundu`).set('Sec-Fetch-Site', 'cross-site')
    .type('form').send({ _csrf: jeton }).expect(403);
  await ajan.post(`/yonetim/teklifler/${tId}/okundu`).set('Origin', 'https://saldirgan.invalid')
    .type('form').send({ _csrf: jeton }).expect(403);

  // Yönetim POST: Origin yok + Sec-Fetch-Site yok → mevcut davranış: geçerli _csrf ile geçer
  await ajan.post(`/yonetim/teklifler/${tId}/okundu`).set('X-Istek', 'fetch')
    .type('form').send({ _csrf: jeton }).expect(200);

  // Giriş POST: cross-site veya farklı Origin → 403
  const girisAjan = request.agent(app);
  const gj = jetonu((await girisAjan.get('/yonetim/giris').expect(200)).text);
  const ip = yeniIp();
  await girisAjan.post('/yonetim/giris').set('CF-Connecting-IP', ip).set('Sec-Fetch-Site', 'cross-site')
    .type('form').send({ _csrf: gj, eposta: gecici.eposta, sifre: gecici.sifre }).expect(403);
  await girisAjan.post('/yonetim/giris').set('CF-Connecting-IP', ip).set('Origin', 'https://saldirgan.invalid')
    .type('form').send({ _csrf: gj, eposta: gecici.eposta, sifre: gecici.sifre }).expect(403);

  // Giriş POST: Origin yok + Sec-Fetch-Site yok → mevcut davranış: CSRF'yi geçer (yanlış şifrede 401)
  await girisAjan.post('/yonetim/giris').set('CF-Connecting-IP', ip)
    .type('form').send({ _csrf: gj, eposta: 'yok-basliksiz@eksik-b.invalid', sifre: 'yanlis' }).expect(401);
});

// ---------- 2) Üretim ve yerel mod çerezleri ----------

test('2: üretim modunda __Host-sid ve __Host-y_giris_csrf (Secure, Path=/, Domain yok); yerelde connect.sid ve Secure yok', async () => {
  // Yerel mod: connect.sid ve y_giris_csrf, Secure yok
  const yerelAjan = request.agent(app);
  const yerelSayfa = await yerelAjan.get('/yonetim/giris').expect(200);
  const yerelGirisCerez = (yerelSayfa.headers['set-cookie'] || []).find((c) => /^y_giris_csrf=/.test(c));
  assert.ok(yerelGirisCerez, 'yerelde y_giris_csrf olmalı');
  assert.doesNotMatch(yerelGirisCerez, /;\s*Secure/i, 'yerelde y_giris_csrf Secure olmamalı');

  const yerelGiris = await yerelAjan.post('/yonetim/giris')
    .set('CF-Connecting-IP', yeniIp())
    .type('form')
    .send({ _csrf: jetonu(yerelSayfa.text), eposta: gecici.eposta, sifre: gecici.sifre })
    .expect(302);
  const yerelSid = (yerelGiris.headers['set-cookie'] || []).find((c) => /^connect\.sid=/.test(c));
  assert.ok(yerelSid, 'yerelde connect.sid olmalı');
  assert.doesNotMatch(yerelSid, /;\s*Secure/i, 'yerelde connect.sid Secure olmamalı');
  assert.match(yerelSid, /;\s*Path=\/(?:;|$)/i);

  // Üretim modu: ayrı süreçte NODE_ENV=production + X-Forwarded-Proto: https
  const betik = `
    const assert = require('node:assert');
    const request = require('supertest');
    const app = require('./app');
    const pool = require('./db/pool');
    (async () => {
      const sayfa = await request(app).get('/yonetim/giris').set('X-Forwarded-Proto', 'https').expect(200);
      const girisCerez = (sayfa.headers['set-cookie'] || []).find((c) => c.startsWith('__Host-y_giris_csrf='));
      assert.ok(girisCerez, 'GET /yonetim/giris __Host-y_giris_csrf vermeli');
      assert.match(girisCerez, /;\\s*Secure/i);
      assert.match(girisCerez, /;\\s*Path=\\/(?:;|$)/i);
      assert.doesNotMatch(girisCerez, /;\\s*Domain=/i);

      const j = sayfa.text.match(/name="_csrf" value="([0-9a-f]{64})"/)[1];
      const giris = await request(app).post('/yonetim/giris')
        .set('X-Forwarded-Proto', 'https')
        .set('CF-Connecting-IP', '198.18.249.10')
        .set('Cookie', girisCerez.split(';')[0])
        .type('form')
        .send({ _csrf: j, eposta: process.env.TEST_EPOSTA, sifre: process.env.TEST_SIFRE });
      assert.strictEqual(giris.status, 302);

      const cerezler = giris.headers['set-cookie'] || [];
      const sid = cerezler.find((c) => c.startsWith('__Host-sid='));
      const temizlenenCsrf = cerezler.find((c) => c.startsWith('__Host-y_giris_csrf='));
      assert.ok(sid, 'giriş sonrası __Host-sid verilmeli');
      assert.ok(temizlenenCsrf, 'giriş sonrası __Host-y_giris_csrf silinmeli');
      for (const c of [sid, temizlenenCsrf]) {
        assert.match(c, /;\\s*Secure/i, 'Secure olmalı: ' + c);
        assert.match(c, /;\\s*Path=\\/(?:;|$)/i, 'Path=/ olmalı: ' + c);
        assert.doesNotMatch(c, /;\\s*Domain=/i, 'Domain olmamalı: ' + c);
      }
      await pool.end();
    })().catch((e) => { console.error(e); process.exit(1); });
  `;
  const sonuc = spawnSync(process.execPath, ['-e', betik], {
    cwd: KOK,
    encoding: 'utf8',
    timeout: 20000,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      SESSION_SECRET: 'eksik-b-uretim-gizli-anahtar-32bayt-uzun',
      SITE_URL: 'https://kiraliktruss.com',
      CF_IP_GUVEN: 'true',
      TEST_EPOSTA: gecici.eposta,
      TEST_SIFRE: gecici.sifre,
    },
  });
  assert.strictEqual(sonuc.status, 0, 'üretim alt süreci hatası:\n' + sonuc.stdout + sonuc.stderr);
});

// ---------- 3) Giriş hız sınırı ----------

test('3: giriş hız sınırı — yanlış şifreler sınırda 429 + Retry-After; sınır dolunca doğru şifre de reddedilir; e-posta varlığı sızmaz', async () => {
  // Önce var olan ve var olmayan e-postaya verilen hata yanıtı karşılaştırılır
  const deneTek = async (eposta, sifre, ip) => {
    const a = request.agent(app);
    const j = jetonu((await a.get('/yonetim/giris').expect(200)).text);
    return a.post('/yonetim/giris').set('CF-Connecting-IP', ip).type('form')
      .send({ _csrf: j, eposta, sifre });
  };

  const rVar = await deneTek(gecici.eposta, 'yanlis-sifre-1', yeniIp());
  const rYok = await deneTek(`olmayan-${DAMGA}@eksik-b.invalid`, 'yanlis-sifre-1', yeniIp());
  assert.strictEqual(rVar.status, 401);
  assert.strictEqual(rYok.status, 401);
  const hataMetni = (html) => {
    const m = html.match(/class="[^"]*hata[^"]*"[^>]*>([\s\S]*?)<\/[^>]+>/);
    assert.ok(m, 'hata mesajı kutusu bulunmalı');
    return m[1].trim();
  };
  assert.strictEqual(hataMetni(rVar.text), hataMetni(rYok.text), 'var olan ve olmayan e-posta için hata metni aynı olmalı');
  assert.match(rVar.text, /E-posta ya da şifre hatalı\./);

  // Sınır testi: HESAP_GIRIS_SINIRI=3 ile aynı IP'den 3 başarısız → 4. yanlış 429, 5. DOĞRU şifre de 429
  const geri = envGecici('HESAP_GIRIS_SINIRI', '3');
  const sinirIp = yeniIp();
  try {
    for (let i = 0; i < 3; i++) {
      const r = await deneTek(gecici.eposta, 'yanlis-' + i, sinirIp);
      assert.strictEqual(r.status, 401, `deneme ${i + 1} 401 olmalı`);
    }
    const sinirYanlis = await deneTek(gecici.eposta, 'yanlis-4', sinirIp);
    assert.strictEqual(sinirYanlis.status, 429);
    assert.ok(Number(sinirYanlis.headers['retry-after']) >= 1, 'Retry-After başlığı olmalı');

    // Sınır dolunca DOĞRU şifre de reddedilir ve oturum açılmaz
    const sinirDogru = await deneTek(gecici.eposta, gecici.sifre, sinirIp);
    assert.strictEqual(sinirDogru.status, 429, 'sınır dolunca doğru şifre de 429 almalı');
    assert.ok(Number(sinirDogru.headers['retry-after']) >= 1);
    assert.ok(!(sinirDogru.headers['set-cookie'] || []).some((c) => /^connect\.sid=/.test(c)), 'reddedilen giriş oturum açmamalı');
  } finally {
    geri();
  }
});

// ---------- 4) lib/hata.js ve lib/hiz-siniri.js ----------

test('4a: lib/hata.js — 500 HTML ve JSON yanıtında yığın izi/iç hata iletisi sızmaz; 404 sayfası Türkçe döner', async () => {
  // İzole Express uygulamasında gerçek hataYakala + views/hata.ejs sınanır
  const hataApp = express();
  hataApp.set('view engine', 'ejs');
  hataApp.set('views', path.join(KOK, 'views'));
  hataApp.locals.varlik = require('../lib/varlik').varlik;
  const gizliMesaj = 'GIZLI_SQL_BAGLANTI_HATASI_98765';
  hataApp.get('/patla', (req, res, next) => next(new Error(gizliMesaj)));
  hataApp.use(hataYakala);

  // console.error çıktısını bu test boyunca sustur (beklenen 500 hatası)
  const eskiErr = console.error;
  console.error = () => {};
  try {
    const html500 = await request(hataApp).get('/patla').set('Accept', 'text/html');
    assert.strictEqual(html500.status, 500);
    assert.match(html500.headers['content-type'] || '', /text\/html/);
    assert.match(html500.text, /Bir sorun oluştu/);
    assert.strictEqual(html500.text.includes(gizliMesaj), false, '500 HTML hata iletisini sızdırmamalı');
    assert.doesNotMatch(html500.text, /eksik-b\.test\.js|at\s+\S+\s+\(/, '500 HTML yığın izi sızdırmamalı');

    const json500 = await request(hataApp).get('/patla').set('Accept', 'application/json');
    assert.strictEqual(json500.status, 500);
    assert.match(json500.headers['content-type'] || '', /application\/json/);
    assert.deepStrictEqual(json500.body, { hata: 'Bir sorun oluştu.' });
    assert.strictEqual(json500.text.includes(gizliMesaj), false, '500 JSON hata iletisini sızdırmamalı');
  } finally {
    console.error = eskiErr;
  }

  // 404 sayfaları (genel site + yönetim)
  const site404 = await request(app).get('/olmayan-sayfa-eksik-b-' + DAMGA);
  assert.strictEqual(site404.status, 404);
  assert.match(site404.text, /Sayfa bulunamadı|bulunamadı/i);

  const yonetim404 = await oturum.ajan.get('/yonetim/olmayan-sayfa-eksik-b-' + DAMGA);
  assert.strictEqual(yonetim404.status, 404);
  assert.match(yonetim404.text, /Sayfa bulunamadı|bulunamadı/i);
});

test('4b: lib/hiz-siniri.js — genelPost sınırı aşılınca 429; iki yönlendiriciden geçen POST /teklif tek kez sayılır', async () => {
  const geri = envGecici('GENEL_POST_SINIRI', '3');
  const ip = yeniIp();
  try {
    // POST /teklif hem routes/planla.js hem routes/site.js'teki genelPost'tan geçer; iki kez sayılsaydı 2. istekte 429 olurdu
    for (let i = 0; i < 3; i++) {
      const r = await request(app).post('/teklif').set('CF-Connecting-IP', ip).type('form').send({});
      assert.strictEqual(r.status, 422, `istek ${i + 1} 422 olmalı (tek kez sayılmalı)`);
    }
    const asim = await request(app).post('/teklif').set('CF-Connecting-IP', ip).type('form').send({});
    assert.strictEqual(asim.status, 429);
    assert.ok(Number(asim.headers['retry-after']) >= 1);

    // Farklı IP etkilenmez
    const baska = await request(app).post('/teklif').set('CF-Connecting-IP', yeniIp()).type('form').send({});
    assert.strictEqual(baska.status, 422);
  } finally {
    geri();
  }
});

// ---------- 5) POST /teklif (teklifSiniri) ve POST /planla/kaydet (kayitSiniri) ----------

test('5a: POST /teklif (teklifSiniri) — 422 doğrulama hataları sayaca yazılmaz; 5 geçerli gönderimden sonra 6. istekte 429', async () => {
  const ip = yeniIp();
  // Önce 6 kez doğrulama hatası (422): teklifSiniri (limit=5) doğrulamadan sonra çalıştığı için sayaca girmemeli
  for (let i = 0; i < 6; i++) {
    const r = await request(app).post('/teklif').set('CF-Connecting-IP', ip).type('form').send({ sehir: 'İzmir' });
    assert.strictEqual(r.status, 422, `hatalı gönderim ${i + 1} 422 olmalı`);
  }

  // Aynı IP'den 5 geçerli gönderim kabul edilmeli
  for (let i = 0; i < 5; i++) {
    const r = await request(app).post('/teklif').set('CF-Connecting-IP', ip).type('form')
      .send(gecerliTeklif({ ad_soyad: `${ETIKET} Sinir ${i + 1}` }));
    sidKaydet(r);
    assert.strictEqual(r.status, 302, `geçerli gönderim ${i + 1} 302 olmalı`);
    assert.strictEqual(r.headers.location, '/teklif/tesekkurler');
  }

  // 6. geçerli gönderim teklifSiniri'ne takılır → 429
  const asim = await request(app).post('/teklif').set('CF-Connecting-IP', ip).type('form')
    .send(gecerliTeklif({ ad_soyad: `${ETIKET} Sinir 6` }));
  assert.strictEqual(asim.status, 429);
  assert.match(asim.text, /Çok fazla teklif gönderildi/);
});

test('5b: POST /planla/kaydet (kayitSiniri) — 10 kayıttan sonra 11. istekte 429 + Retry-After', async () => {
  // Planlayıcı kapalıysa bu test için geçici açılır
  const mevcut = await P.ayarlar({ taze: true });
  const geciciAcildi = !mevcut.acik;
  if (geciciAcildi) {
    await P.ayarKaydet({ ...mevcut, acik: true });
  }
  const ip = yeniIp();
  try {
    for (let i = 0; i < 10; i++) {
      const r = await request(app).post('/planla/kaydet')
        .set('CF-Connecting-IP', ip)
        .send({ kalip: 'duz', en: 6 });
      assert.strictEqual(r.status, 201, `plan kaydı ${i + 1} 201 olmalı`);
      assert.ok(r.body && r.body.id, 'kayıt id dönmeli');
      eklenenPlanlar.push(r.body.id);
    }
    const asim = await request(app).post('/planla/kaydet')
      .set('CF-Connecting-IP', ip)
      .send({ kalip: 'duz', en: 6 });
    assert.strictEqual(asim.status, 429);
    assert.ok(Number(asim.headers['retry-after']) >= 1, 'Retry-After başlığı olmalı');
    assert.ok(asim.body && typeof asim.body.hata === 'string', 'JSON hata nesnesi dönmeli');
  } finally {
    if (geciciAcildi) {
      await P.ayarKaydet(mevcut);
    }
  }
});

// ---------- 6) GET /footer-foto.json ve eski *.html 301 yönlendirmeleri ----------

test('6: GET /footer-foto.json geçerli yanıt şeması döner; eski *.html adresleri 301 ile doğru hedefe yönlenir', async () => {
  const f = await request(app).get('/footer-foto.json').expect(200);
  assert.match(f.headers['content-type'] || '', /application\/json/);
  assert.match(f.headers['cache-control'] || '', /max-age=300/);
  assert.ok(f.body && typeof f.body === 'object');
  assert.ok(Array.isArray(f.body.harfler), 'harfler dizi olmalı');
  assert.ok(Array.isArray(f.body.odaklar), 'odaklar dizi olmalı');
  assert.strictEqual(f.body.harfler.length, f.body.odaklar.length, 'harfler ve odaklar aynı uzunlukta olmalı');
  for (const adres of f.body.harfler) {
    assert.strictEqual(typeof adres, 'string');
    assert.match(adres, /^\/gorsel\/\d+/);
  }
  for (const odak of f.body.odaklar) {
    assert.strictEqual(typeof odak, 'number');
    assert.ok(odak >= 0 && odak <= 1, 'odak 0..1 arasında olmalı');
  }
  if (f.body.tek !== null) {
    assert.strictEqual(typeof f.body.tek, 'object');
    assert.match(f.body.tek.adres, /^\/gorsel\/\d+/);
    assert.strictEqual(typeof f.body.tek.odak, 'number');
    assert.ok(f.body.tek.odak >= 0 && f.body.tek.odak <= 1);
  }

  // Eski .html adresleri 301 kalıcı yönlendirme
  const yonlendirmeler = [
    ['/hakkimizda.html', '/hakkimizda'],
    ['/iletisim.html', '/iletisim'],
    ['/index.html', '/'],
  ];
  for (const [eski, hedef] of yonlendirmeler) {
    const r = await request(app).get(eski);
    assert.strictEqual(r.status, 301, `${eski} 301 dönmeli`);
    assert.strictEqual(r.headers.location, hedef, `${eski} → ${hedef}`);
  }
});
