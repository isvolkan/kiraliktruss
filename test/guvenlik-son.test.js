// Son güvenlik maddeleri ve DB/önbellek doğrulamaları (1–7):
//  1–2) Kökte ackapa-*.png kalmadı; DB'de sahte "salon"/"düğün" türü yok.
//  3)   Yönetim → Türler'den eklenen tür önbelleği temizler; proje formunda ve Çalışmalar süzgecinde anında görünür.
//  4)   GET /yonetim/teklifler/:id teklifi "okundu" yapmaz; CSRF korumalı POST /yonetim/teklifler/:id/okundu yapar (JS otomatik POST + JS'siz form).
//  5)   Giriş formunda oturumsuz CSRF + çapraz kaynak / alt alan adı (Login CSRF) engeli + üretimde __Host- giriş çerezi.
//  6)   Üretimde (NODE_ENV=production) oturum çerezi __Host- önekli (Secure, Path=/, Domain yok); yerelde HTTP'de çalışır.
//  7)   BREACH koruması: CSRF jetonu her yanıtta rastgele maskelenir (çoklu sekme uyumlu) ve yönetim HTML yanıtları sıkıştırılmaz.
require('dotenv').config();
process.env.CF_IP_GUVEN = 'true';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');
const request = require('supertest');

require('../lib/test-koruma').zorunlu();

const app = require('../app');
const pool = require('../db/pool');
const turler = require('../lib/turler');
const kayitIzle = require('./kayit-temizle');
const { jetonu, girisYap, geciciYonetici } = require('./yardimci/yonetim');

const KOK = path.join(__dirname, '..');
const DAMGA = Date.now();
const ETIKET = 'TEST-guvson-' + DAMGA;
const FOTO = path.join(KOK, 'veri', 'eski-gorseller', '1543314354_ari-makina-foteg-2013.jpg');

let kayitTemizle = async () => {};
let gecici;
let oturum;
let ipSayac = 0;
const yeniIp = () => `198.51.100.${(++ipSayac % 240) + 10}`;

before(async () => {
  kayitTemizle = await kayitIzle(pool);
  gecici = await geciciYonetici(pool, ETIKET);
  oturum = await girisYap(gecici.eposta, gecici.sifre);
});

after(async () => {
  await kayitTemizle();
  await pool.query('DELETE FROM teklifler WHERE ad_soyad LIKE $1', [ETIKET + '%']);
  await pool.query('DELETE FROM projeler WHERE musteri LIKE $1', [ETIKET + '%']);
  await pool.query('DELETE FROM turler WHERE anahtar LIKE $1', [`kurumsal-ozel-${DAMGA}%`]);
  turler.temizle();
  if (gecici) await gecici.sil();
  await pool.end();
});

async function teklifOlustur(ek = '') {
  const { rows } = await pool.query(
    `INSERT INTO teklifler (ad_soyad, firma, telefon, eposta, etkinlik_turu, sehir, tarih, kvkk_onay)
     VALUES ($1, 'Güvenlik Test A.Ş.', '05321234567', 'test@ornek.com', 'Fuar standı', 'İzmir', now() + interval '10 days', true)
     RETURNING id`,
    [ETIKET + ek],
  );
  return rows[0].id;
}

// ---------- Madde 1 & 2: Kök dizin ve DB temizliği ----------

test('1–2: proje kökünde ackapa-*.png kalmadı ve veritabanında sahte salon/düğün türü yok', async () => {
  const kokPngler = fs.readdirSync(KOK).filter((ad) => /^ackapa-.*\.png$/i.test(ad));
  assert.deepStrictEqual(kokPngler, [], 'proje kökünde ackapa-*.png olmamalı');

  const sahteTurler = await pool.query(
    `SELECT anahtar, ad FROM turler WHERE lower(anahtar) IN ('salon', 'dugun', 'düğün') OR lower(ad) IN ('salon', 'dugun', 'düğün')`,
  );
  assert.deepStrictEqual(sahteTurler.rows, [], 'veritabanında sahte salon/düğün türü olmamalı');
});

// ---------- Madde 3: Yönetim → Türler önbellek temizliği ----------

test('3: Yönetim → Türler\'den yeni tür eklenince bellek önbelleği temizlenir; proje formunda ve Çalışmalar filtresinde görünür', async () => {
  const { ajan, jeton } = oturum;
  const ad = `Kurumsal & Özel ${DAMGA}`;
  const anahtar = `kurumsal-ozel-${DAMGA}`;
  let projeId = null;

  try {
    // Önce bellek önbelleğini (30 sn TTL) ısıt
    await request(app).get('/calismalar').expect(200);
    await ajan.get('/yonetim/projeler/yeni').expect(200);
    assert.strictEqual(await turler.varMi(anahtar), false);

    // Yönetimden yeni türü ekle (turler.temizle() çağrılmalı)
    await ajan.post('/yonetim/turler').type('form').send({ _csrf: jeton, ad }).expect(302);
    assert.strictEqual(await turler.varMi(anahtar), true, 'yeni tür önbellek süresi dolmadan bellekte görünmeli');

    // Proje ekleme formunda anında seçilebilir olmalı
    const formYaniti = await ajan.get('/yonetim/projeler/yeni').expect(200);
    assert.match(formYaniti.text, new RegExp(`name="tur" value="${anahtar}"`), 'proje formunda yeni tür seçeneği');
    assert.ok(formYaniti.text.includes(`Kurumsal &amp; Özel ${DAMGA}`), 'proje formunda yeni türün görünen adı');

    // Bu türde çalışma eklenince genel sitedeki Çalışmalar süzgecinde tam adıyla (önbellekten taze) görünmeli
    await ajan.post('/yonetim/projeler')
      .field('_csrf', jeton)
      .field('musteri', ETIKET + ' Kurumsal')
      .field('etkinlik', 'Önbellek Doğrulama')
      .field('yil', '2026')
      .field('tur', anahtar)
      .attach('gorsel', FOTO)
      .expect(302);

    const eklenen = await pool.query('SELECT id FROM projeler WHERE musteri = $1', [ETIKET + ' Kurumsal']);
    assert.strictEqual(eklenen.rowCount, 1);
    projeId = eklenen.rows[0].id;

    const calismalar = await request(app).get('/calismalar').expect(200);
    assert.match(
      calismalar.text,
      new RegExp(`tur=${anahtar}[^>]*>Kurumsal &amp; Özel ${DAMGA}<sup class="tur-adet">1</sup>`),
      'Çalışmalar filtresinde yeni tür tam görünen adıyla yer almalı',
    );

    const suzulen = await request(app).get('/calismalar?tur=' + anahtar).expect(200);
    assert.ok(suzulen.text.includes(ETIKET + ' Kurumsal'), 'yeni türe göre süzme çalışmalı');
  } finally {
    if (projeId) {
      await pool.query('DELETE FROM islem_kayitlari WHERE proje_id = $1', [projeId]);
      await pool.query('DELETE FROM projeler WHERE id = $1', [projeId]);
    }
    await pool.query('DELETE FROM turler WHERE anahtar = $1', [anahtar]);
    turler.temizle();
  }
});

// ---------- Madde 4: Teklif detayı GET okundu yapmaz, CSRF korumalı POST yapar ----------

test('4: GET /yonetim/teklifler/:id okundu işaretlemez; okundu yalnız CSRF korumalı POST ile değişir ve liste görünümü korunur', async () => {
  const { ajan, jeton } = oturum;
  const id = await teklifOlustur(' OkunduPost');

  // Kök liste: masaüstünde ilk satır önizlenir ama otomatik okundu formu taşımaz
  const liste = await ajan.get('/yonetim/teklifler?q=' + encodeURIComponent(ETIKET + ' OkunduPost')).expect(200);
  assert.match(liste.text, /y-okunmamis/, 'listede okunmamış sınıfı');
  assert.doesNotMatch(liste.text, /data-oto-okundu/, 'liste kökünde otomatik okundu işareti olmamalı');

  // GET ayrıntı: iki kez açılsa bile veritabanında okundu=false kalır ve günlük yazılmaz
  const detay1 = await ajan.get('/yonetim/teklifler/' + id).expect(200);
  await ajan.get('/yonetim/teklifler/' + id).expect(200);
  assert.match(detay1.text, /class="y-tk-liste"/, 'sol liste ayrıntı sayfasında da korunur');
  assert.match(detay1.text, /data-oto-okundu/, 'ayrıntı sayfasında istemci otomatik POST formu bulunur');

  let satir = (await pool.query('SELECT okundu FROM teklifler WHERE id = $1', [id])).rows[0];
  assert.strictEqual(satir.okundu, false, 'GET isteği okundu durumunu değiştirmemeli');
  let gunluk = await pool.query(`SELECT 1 FROM islem_kayitlari WHERE teklif_id = $1 AND tur = 'teklif_okundu'`, [id]);
  assert.strictEqual(gunluk.rowCount, 0, 'GET isteği teklif_okundu günlüğü yazmamalı');

  // CSRF jetonsuz ve yanlış jetonlu POST reddedilir (403)
  await ajan.post(`/yonetim/teklifler/${id}/okundu`).type('form').send({}).expect(403);
  await ajan.post(`/yonetim/teklifler/${id}/okundu`).type('form').send({ _csrf: 'a'.repeat(64) }).expect(403);
  satir = (await pool.query('SELECT okundu FROM teklifler WHERE id = $1', [id])).rows[0];
  assert.strictEqual(satir.okundu, false, 'CSRF hatasında okundu değişmemeli');

  // İstemci betiğinin gönderdiği arka plan POST'u (X-Istek: fetch): JSON döner, okundu=true yapar, tek günlük yazar
  const fetchYanit = await ajan.post(`/yonetim/teklifler/${id}/okundu`)
    .set('X-Istek', 'fetch')
    .type('form')
    .send({ _csrf: jetonu(detay1.text) })
    .expect(200);
  assert.strictEqual(fetchYanit.body.ok, true);
  assert.strictEqual(fetchYanit.body.degisti, true);
  assert.strictEqual(typeof fetchYanit.body.okunmamis, 'number');

  satir = (await pool.query('SELECT okundu FROM teklifler WHERE id = $1', [id])).rows[0];
  assert.strictEqual(satir.okundu, true, 'POST sonrası okundu=true olmalı');

  // İkinci POST günlük kaydını çiftlemez
  const tekrar = await ajan.post(`/yonetim/teklifler/${id}/okundu`)
    .set('X-Istek', 'fetch')
    .type('form')
    .send({ _csrf: jeton })
    .expect(200);
  assert.strictEqual(tekrar.body.degisti, false);
  gunluk = await pool.query(`SELECT 1 FROM islem_kayitlari WHERE teklif_id = $1 AND tur = 'teklif_okundu'`, [id]);
  assert.strictEqual(gunluk.rowCount, 1, 'teklif_okundu bir kez yazılmalı');

  // JS kapalıysa normal form POST'u: süzgeci koruyarak ayrıntı sayfasına yönlendirir
  await ajan.post(`/yonetim/teklifler/${id}/okunmadi`).type('form').send({ _csrf: jeton }).expect(302);
  const formPost = await ajan.post(`/yonetim/teklifler/${id}/okundu?durum=yeni&q=izmir&kotu=1`)
    .type('form')
    .send({ _csrf: jeton })
    .expect(302);
  assert.strictEqual(formPost.headers.location, `/yonetim/teklifler/${id}?durum=yeni&q=izmir`);
  satir = (await pool.query('SELECT okundu FROM teklifler WHERE id = $1', [id])).rows[0];
  assert.strictEqual(satir.okundu, true);
});

test('4: yonetim.js ayrıntı açılınca CSRF jetonuyla otomatik POST gönderir ve liste/rozet durumunu günceller', async () => {
  const kaynak = fs.readFileSync(path.join(KOK, 'public', 'js', 'yonetim.js'), 'utf8');
  const siniflar = new Set(['y-okunmamis', 'secili']);
  let etiketSilindi = false;
  let rozetYazi = '3';
  const seciliSatir = {
    classList: { remove: (c) => siniflar.delete(c) },
    querySelector: (s) => (s === '.y-okunmadi-etiket' ? { remove: () => { etiketSilindi = true; } } : null),
  };
  const rozet = {
    textContent: rozetYazi,
    setAttribute: () => {},
    remove: () => { rozetYazi = ''; },
  };
  const okunduBtn = { hidden: false };
  const okunmadiBtn = { hidden: true };
  const form = {
    action: '/yonetim/teklifler/42/okundu',
    querySelector: (s) => (s === 'input[name="_csrf"]' ? { value: 'b'.repeat(64) } : null),
    remove: () => {},
  };
  const istekler = [];
  let cozumle;
  const bitti = new Promise((ok) => { cozumle = ok; });
  const sahteBelge = {
    visibilityState: 'visible',
    documentElement: { dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false } },
    querySelector: (s) => {
      if (s === 'form[data-oto-okundu]') return form;
      if (s === '.y-liste-kart > li.secili') return seciliSatir;
      if (s === '[data-tk-okundu-btn]') return okunduBtn;
      if (s === '[data-tk-okunmadi-btn]') return okunmadiBtn;
      return null;
    },
    querySelectorAll: (s) => (s === '.y-rozet' ? [rozet] : []),
    getElementById: () => null,
    addEventListener() {},
  };
  vm.runInNewContext(kaynak, {
    document: sahteBelge,
    window: { matchMedia: () => ({ matches: false, addEventListener() {} }), addEventListener() {} },
    location: { hash: '', pathname: '/yonetim/teklifler/42', search: '' },
    fetch: (adres, secenek) => {
      istekler.push({ adres, secenek });
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ ok: true, degisti: true, okunmamis: 0 }),
      }).then((y) => { setTimeout(cozumle, 0); return y; });
    },
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    encodeURIComponent,
  }, { filename: 'yonetim.js' });

  await Promise.race([
    bitti,
    new Promise((_, ret) => setTimeout(() => ret(new Error('yonetim.js otomatik okundu POST isteği göndermedi')), 1500)),
  ]);
  assert.strictEqual(istekler.length, 1);
  assert.strictEqual(istekler[0].adres, '/yonetim/teklifler/42/okundu');
  assert.strictEqual(istekler[0].secenek.method, 'POST');
  assert.strictEqual(istekler[0].secenek.headers['X-Istek'], 'fetch');
  assert.strictEqual(istekler[0].secenek.body, '_csrf=' + 'b'.repeat(64));
  assert.strictEqual(siniflar.has('y-okunmamis'), false, 'seçili satırdan y-okunmamis kalkmalı');
  assert.strictEqual(etiketSilindi, true, 'okunmadı etiketi silinmeli');
  assert.strictEqual(okunduBtn.hidden, true);
  assert.strictEqual(okunmadiBtn.hidden, false);
  assert.strictEqual(rozetYazi, '', 'okunmamış 0 olunca rozet kalkmalı');
});

// ---------- Madde 5: Giriş CSRF / Login CSRF engeli ----------

test('5: giriş formunda Login CSRF engellenir (eksik/başka istemci jetonu ve çapraz kaynak/alt alan adı 403)', async () => {
  const ajan = request.agent(app);
  const sayfa = await ajan.get('/yonetim/giris').expect(200);
  const j = jetonu(sayfa.text);
  assert.ok(!(sayfa.headers['set-cookie'] || []).some((c) => /^connect\.sid=/.test(c)), 'GET /yonetim/giris oturum açmamalı');

  // Başka istemcinin aldığı geçerli çift, kurbanın tarayıcısında çerez olmadan gönderilirse 403 (şifre doğru olsa bile!)
  const cersiz = await request(app).post('/yonetim/giris')
    .set('CF-Connecting-IP', yeniIp())
    .type('form')
    .send({ _csrf: j, eposta: gecici.eposta, sifre: gecici.sifre });
  assert.strictEqual(cersiz.status, 403);
  assert.strictEqual(cersiz.headers['set-cookie'], undefined, 'reddedilen 403 POST yeni çerez yazmamalı');

  // Alt alan adı çerez atma (cookie tossing) / çapraz site senaryosu: çerez + jeton eşleşse bile Sec-Fetch-Site / Origin başka ise 403
  for (const basliklar of [
    { 'Sec-Fetch-Site': 'cross-site' },
    { 'Sec-Fetch-Site': 'same-site' },
    { Origin: 'https://kotu.ornek.test' },
    { Origin: 'https://alt.127.0.0.1.nip.io' },
  ]) {
    const r = await ajan.post('/yonetim/giris')
      .set('CF-Connecting-IP', yeniIp())
      .set(basliklar)
      .type('form')
      .send({ _csrf: j, eposta: gecici.eposta, sifre: gecici.sifre });
    assert.strictEqual(r.status, 403, 'çapraz kaynak reddedilmeli: ' + JSON.stringify(basliklar));
    assert.ok(!(r.headers['set-cookie'] || []).some((c) => c.includes('sid=')), 'Login CSRF ile oturum açılmamalı');
  }

  // Aynı kaynaktan doğru çerez + jeton ile giriş başarılı olur
  const basarili = await ajan.post('/yonetim/giris')
    .set('CF-Connecting-IP', yeniIp())
    .set('Sec-Fetch-Site', 'same-origin')
    .type('form')
    .send({ _csrf: j, eposta: gecici.eposta, sifre: gecici.sifre });
  assert.strictEqual(basarili.status, 302);
});

// ---------- Madde 6: Oturum çerezi üretimde __Host- önekli, yerelde HTTP uyumlu ----------

test('6: oturum ve giriş çerezleri yerelde HTTP uyumlu, NODE_ENV=production iken __Host- önekli (Secure, Path=/, Domain yok)', async () => {
  // 1) Yerel (HTTP): connect.sid, Secure yok
  const ajan = request.agent(app);
  const g = await ajan.get('/yonetim/giris').expect(200);
  const r = await ajan.post('/yonetim/giris')
    .set('CF-Connecting-IP', yeniIp())
    .type('form')
    .send({ _csrf: jetonu(g.text), eposta: gecici.eposta, sifre: gecici.sifre })
    .expect(302);
  const yerelCerez = (r.headers['set-cookie'] || []).find((c) => /^connect\.sid=/.test(c));
  assert.ok(yerelCerez, 'yerelde connect.sid çerezi verilmeli');
  assert.doesNotMatch(yerelCerez, /;\s*Secure/i, 'yerelde HTTP üzerinde çalışması için Secure olmamalı');
  assert.match(yerelCerez, /;\s*Path=\/(?:;|$)/i);
  await ajan.get('/yonetim').expect(200);

  // 2) Üretim (NODE_ENV=production): alt süreçte X-Forwarded-Proto: https ile __Host-sid ve __Host-y_giris_csrf doğrulanır
  const betik = `
    const assert = require('node:assert');
    const request = require('supertest');
    const app = require('./app');
    const pool = require('./db/pool');
    (async () => {
      // Supertest yerelde http:// soketi açar; TLS'i öndeki yük dengeleyicinin (X-Forwarded-Proto: https) sonlandırdığı
      // canlı ortamı taklit ederken Secure çerezleri başlıkla iletilir.
      const sayfa = await request(app).get('/yonetim/giris').set('X-Forwarded-Proto', 'https').expect(200);
      const girisCerez = (sayfa.headers['set-cookie'] || []).find((c) => c.startsWith('__Host-y_giris_csrf='));
      assert.ok(girisCerez, '__Host-y_giris_csrf olmalı: ' + JSON.stringify(sayfa.headers['set-cookie']));
      assert.match(girisCerez, /;\\s*Path=\\/(?:;|$)/i);
      assert.match(girisCerez, /;\\s*Secure/i);
      assert.match(girisCerez, /;\\s*HttpOnly/i);
      assert.doesNotMatch(girisCerez, /;\\s*Domain=/i);

      const jeton = sayfa.text.match(/name="_csrf" value="([0-9a-f]{64})"/)[1];
      const giris = await request(app).post('/yonetim/giris')
        .set('X-Forwarded-Proto', 'https')
        .set('Cookie', girisCerez.split(';')[0])
        .set('CF-Connecting-IP', '198.51.100.250')
        .type('form')
        .send({ _csrf: jeton, eposta: process.env.TEST_GECICI_EPOSTA, sifre: process.env.TEST_GECICI_SIFRE });
      assert.strictEqual(giris.status, 302);
      const oturumCerez = (giris.headers['set-cookie'] || []).find((c) => c.startsWith('__Host-sid='));
      assert.ok(oturumCerez, 'üretimde __Host-sid oturum çerezi verilmeli: ' + JSON.stringify(giris.headers['set-cookie']));
      assert.match(oturumCerez, /;\\s*Path=\\/(?:;|$)/i);
      assert.match(oturumCerez, /;\\s*Secure/i);
      assert.match(oturumCerez, /;\\s*HttpOnly/i);
      assert.match(oturumCerez, /;\\s*SameSite=Lax/i);
      assert.doesNotMatch(oturumCerez, /;\\s*Domain=/i);

      const pano = await request(app).get('/yonetim')
        .set('X-Forwarded-Proto', 'https')
        .set('Cookie', oturumCerez.split(';')[0]);
      assert.strictEqual(pano.status, 200);
      await pool.end();
    })().catch((e) => { console.error(e); process.exit(1); });
  `;
  const uretimSonuc = spawnSync(process.execPath, ['-e', betik], {
    cwd: KOK,
    encoding: 'utf8',
    timeout: 20000,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      SESSION_SECRET: 'uretim-test-oturum-gizli-anahtari-32bayt',
      SITE_URL: 'https://kiraliktruss.com',
      CF_IP_GUVEN: 'true',
      TEST_GECICI_EPOSTA: gecici.eposta,
      TEST_GECICI_SIFRE: gecici.sifre,
    },
  });
  assert.strictEqual(uretimSonuc.status, 0, 'üretim alt süreci hatası:\n' + uretimSonuc.stdout + uretimSonuc.stderr);
});

// ---------- Madde 7: BREACH koruması ----------

test('7: BREACH koruması — CSRF jetonu her yanıtta farklı maskelenir (ikisi de geçerli) ve yönetim HTML yanıtları sıkıştırılmaz', async () => {
  const { ajan } = oturum;

  // 1) Girişli oturumda iki ayrı yanıtta iki farklı maskeli jeton üretilir; ikisi de geçerlidir (çoklu sekme bozulmaz)
  const p1 = await ajan.get('/yonetim').set('Accept-Encoding', 'br, gzip').expect(200);
  const p2 = await ajan.get('/yonetim').set('Accept-Encoding', 'br, gzip').expect(200);
  const j1 = jetonu(p1.text);
  const j2 = jetonu(p2.text);
  assert.notStrictEqual(j1, j2, 'her yanıtta farklı maskeli CSRF jetonu üretilmeli');

  // İki sekmedeki jeton da POST işleminde kabul edilmeli
  const tId = await teklifOlustur(' BreachSekme');
  await ajan.post(`/yonetim/teklifler/${tId}/okundu`).set('X-Istek', 'fetch').type('form').send({ _csrf: j1 }).expect(200);
  await ajan.post(`/yonetim/teklifler/${tId}/okunmadi`).type('form').send({ _csrf: j2 }).expect(302);

  // 2) Oturumsuz giriş sayfasında da aynı çerezle her yenilemede farklı maskeli jeton üretilir
  const girisAjan = request.agent(app);
  const g1 = await girisAjan.get('/yonetim/giris').set('Accept-Encoding', 'br, gzip').expect(200);
  const g2 = await girisAjan.get('/yonetim/giris').set('Accept-Encoding', 'br, gzip').expect(200);
  assert.notStrictEqual(jetonu(g1.text), jetonu(g2.text), 'giriş formunda da jeton her yanıtta maskelenmeli');

  // 3) Gizli jeton ve yönetici verisi taşıyan /yonetim HTML yanıtlarında HTTP sıkıştırması kapalı olmalı
  for (const yanit of [p1, g1, await ajan.get('/yonetim/teklifler').set('Accept-Encoding', 'br, gzip').expect(200)]) {
    assert.strictEqual(yanit.headers['content-encoding'], undefined, 'yönetim HTML yanıtı sıkıştırılmamalı');
    assert.match(yanit.headers['cache-control'] || '', /no-transform/i, 'vekil sıkıştırmasını da kapatan no-transform olmalı');
  }

  // 4) Gizli jeton taşımayan genel site sayfaları ise sıkıştırılmaya devam eder
  const genel = await request(app).get('/kvkk').set('Accept-Encoding', 'gzip').expect(200);
  assert.strictEqual(genel.headers['content-encoding'], 'gzip');
});
