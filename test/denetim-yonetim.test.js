// Yönetim paneli güvenlik denetimi bulgularının regresyon testleri (A–F; her testin başındaki harf bulgu harfidir).
// Seed testleri db/seed.js'yi sahte bir veritabanıyla çalıştırır: gerçek veritabanına ve yönetici şifresine dokunmaz.
// Çalıştırma: node --test test/denetim-yonetim.test.js
require('dotenv').config();
process.env.CF_IP_GUVEN = 'true'; // testler istemciyi CF-Connecting-IP ile ayırır
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const request = require('supertest');

require('../lib/test-koruma').zorunlu(); // testler satır siler: yalnız yerel / test veritabanı

const app = require('../app');
const pool = require('../db/pool');
const { csvHucre } = require('../lib/yonetim-yardim');
const { jetonu, girisYap } = require('./yardimci/yonetim');

const KOK = path.join(__dirname, '..');
const DAMGA = Date.now();
const ETIKET = 'TEST-denetim-' + DAMGA;
const ALAN = 'denetim-yonetim.invalid'; // temizlik bu alan adıyla yalnız kendi günlük satırlarını siler
const SIFRE = 'gecici-sifre-8642';
const YOK_ID = 2147483647;
let ipNo = 0;
const yeniIp = () => `198.51.${Math.floor(++ipNo / 250)}.${(ipNo % 250) + 1}`;
const envGecici = (degerler) => {
  const eski = Object.fromEntries(Object.keys(degerler).map((k) => [k, process.env[k]]));
  Object.assign(process.env, degerler);
  return () => {
    for (const [k, v] of Object.entries(eski)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  };
};

const kullanicilar = [];
const projeIdleri = [];
let ilkIslem, oturum;
async function kullaniciEkle(ad) {
  const eposta = `${ad}-${DAMGA}@${ALAN}`;
  const id = (await pool.query('INSERT INTO kullanicilar (eposta, sifre_hash) VALUES ($1, $2) RETURNING id', [eposta, await bcrypt.hash(SIFRE, 4)])).rows[0].id;
  kullanicilar.push({ id, eposta });
  return eposta;
}

before(async () => {
  ilkIslem = (await pool.query('SELECT coalesce(max(id), 0)::int AS n FROM islem_kayitlari')).rows[0].n;
  oturum = await girisYap(await kullaniciEkle('oturum'), SIFRE);
});

after(async () => {
  const idler = kullanicilar.map((k) => k.id);
  await pool.query(
    `DELETE FROM islem_kayitlari WHERE id > $1 AND (kullanici_id = ANY($2) OR mesaj LIKE $3 OR mesaj = '(boş) ile giriş denendi')`,
    [ilkIslem, idler, `%@${ALAN}%`]);
  await pool.query('DELETE FROM teklifler WHERE ad_soyad LIKE $1', [ETIKET + '%']);
  await pool.query('DELETE FROM projeler WHERE id = ANY($1)', [projeIdleri]);
  await pool.query(`DELETE FROM olay_kayitlari WHERE yol LIKE $1`, [`/denetim-yonetim-${DAMGA}%`]);
  await pool.query('DELETE FROM kullanicilar WHERE id = ANY($1)', [idler]);
  await pool.query(`DELETE FROM oturumlar WHERE sess->'kullanici'->>'eposta' = ANY($1)`, [kullanicilar.map((k) => k.eposta)]);
  await pool.end();
});

// Girişsiz giriş formunun çerezi ve jetonu
async function girisFormu() {
  const r = await request(app).get('/yonetim/giris').expect(200);
  return { cerez: r.headers['set-cookie'].find((c) => c.startsWith('y_giris_csrf=')).split(';')[0], jeton: jetonu(r.text) };
}
const girisDene = (form, eposta, ip, sifre = 'yanlis') => request(app).post('/yonetim/giris')
  .set('Cookie', form.cerez).set('CF-Connecting-IP', ip).type('form').send({ _csrf: form.jeton, eposta, sifre });

// Aynı adı tekrar edebilen form gövdesi: [['musteri', 'a'], ['musteri', 'b']]
const formGovdesi = (ciftler) => new URLSearchParams([['_csrf', oturum.jeton], ...ciftler]).toString();
const formGonder = (url, ciftler) => oturum.ajan.post(url).type('form').send(formGovdesi(ciftler));

async function teklifEkle(ek) {
  return (await pool.query(
    `INSERT INTO teklifler (ad_soyad, telefon, eposta, etkinlik_turu, sehir, tarih, kvkk_onay)
     VALUES ($1, '05321234567', 'a@ornek.com', 'Fuar standı', 'İzmir', now() + interval '7 days', true) RETURNING id`,
    [`${ETIKET} ${ek}`])).rows[0].id;
}
const teklifOku = async (id) => (await pool.query('SELECT durum, yonetici_notu FROM teklifler WHERE id = $1', [id])).rows[0];
const turOku = async () => (await pool.query('SELECT anahtar, ad FROM turler ORDER BY sira, ad LIMIT 1')).rows[0];
async function projeEkle() {
  const id = (await pool.query(`INSERT INTO projeler (musteri, etkinlik, tur) VALUES ($1, '', $2) RETURNING id`,
    [ETIKET, (await turOku()).anahtar])).rows[0].id;
  projeIdleri.push(id);
  return id;
}
const projeOku = async (id) => (await pool.query('SELECT musteri, etkinlik, sehir, yil, aciklama FROM projeler WHERE id = $1', [id])).rows[0];

// ---------- A: giriş hız sınırları ----------

const SINIRLAR = { HESAP_GIRIS_SINIRI: '10', GIRIS_IP_SINIRI: '30', HESAP_GENEL_SINIRI: '100', HESAP_GECIKME_ESIGI: '100000' };

test('A: 4 adresten 100 başarısız deneme gerçek yöneticiyi kilitlemez (adres sınırına takılan istek e-posta sayacına yazılmaz)', async () => {
  const geri = envGecici(SINIRLAR);
  try {
    const eposta = await kullaniciEkle('kilit');
    const form = await girisFormu();
    for (let a = 0; a < 4; a++) {
      const ip = yeniIp();
      const durumlar = [];
      for (let i = 0; i < 25; i++) durumlar.push((await girisDene(form, eposta, ip)).status);
      assert.deepStrictEqual(durumlar.slice(0, 10), Array(10).fill(401), 'ilk 10 deneme şifreye bakar');
      assert.deepStrictEqual(durumlar.slice(10), Array(15).fill(429), 'sonrası bu adrese kapalı');
    }
    assert.strictEqual((await girisDene(form, eposta, yeniIp(), SIFRE)).status, 302, 'yönetici başka adresten doğru şifreyle girer');
  } finally { geri(); }
});

test('A: e-posta genel sınırının 429\'u adres sayacına yazılmaz', async () => {
  const geri = envGecici({ ...SINIRLAR, HESAP_GIRIS_SINIRI: '2', HESAP_GENEL_SINIRI: '1' });
  try {
    const eposta = await kullaniciEkle('genel');
    const form = await girisFormu();
    const ip = yeniIp();
    assert.strictEqual((await girisDene(form, eposta, yeniIp())).status, 401);
    for (let i = 0; i < 4; i++) assert.strictEqual((await girisDene(form, eposta, ip)).status, 429, 'genel sınır ' + i);
    process.env.HESAP_GENEL_SINIRI = '100';
    assert.strictEqual((await girisDene(form, eposta, ip, SIFRE)).status, 302, 'adres hakkı harcanmadı');
  } finally { geri(); }
});

test('A: dolu giriş kapısının 503 yanıtı adres sayacına da yazılmaz', async () => {
  const geri = envGecici({ ...SINIRLAR, HESAP_GIRIS_SINIRI: '2', BCRYPT_ESZAMANLI: '1' });
  const asil = bcrypt.compare;
  let birak, girdi;
  const iceride = new Promise((ok) => { girdi = ok; });
  const kilit = new Promise((ok) => { birak = ok; });
  let ilk = true;
  bcrypt.compare = async () => { if (ilk) { ilk = false; girdi(); await kilit; } return false; };
  try {
    const eposta = await kullaniciEkle('kapi');
    const form = await girisFormu();
    const ip = yeniIp();
    const isgal = girisDene(form, 'isgal-' + eposta, yeniIp()).then((r) => r.status);
    await iceride;
    for (let i = 0; i < 4; i++) assert.strictEqual((await girisDene(form, eposta, ip)).status, 503, 'kapı dolu ' + i);
    birak();
    assert.strictEqual(await isgal, 401);
    assert.strictEqual((await girisDene(form, eposta, ip)).status, 401);
    assert.strictEqual((await girisDene(form, eposta, ip)).status, 401);
    assert.strictEqual((await girisDene(form, eposta, ip)).status, 429);
  } finally { birak(); bcrypt.compare = asil; geri(); }
});

// ---------- B: dizi / nesne gelen metin alanları ----------

test('B: teklifte tekrarlanan durum / yonetici_notu 422 alır, kayıt değişmez', async () => {
  const id = await teklifEkle('dizi');
  const once = await teklifOku(id);
  const uzun = 'x'.repeat(2000);
  const denemeler = [
    [[['durum', 'yeni'], ['durum', 'arandi']], /Geçerli bir durum seçin/],
    [[['durum', 'arandi'], ['yonetici_notu', uzun], ['yonetici_notu', uzun]], /Not en fazla 2000 karakter/],
  ];
  for (const [ciftler, mesaj] of denemeler) {
    const r = await formGonder('/yonetim/teklifler/' + id, ciftler);
    assert.strictEqual(r.status, 422, ciftler.map((c) => c[0]).join(','));
    assert.match(r.text, mesaj);
    assert.deepStrictEqual(await teklifOku(id), once);
  }
  // Çok parçalı gövdede köşeli ayraçlı ad nesne üretir
  const n = await oturum.ajan.post('/yonetim/teklifler/' + id).field('_csrf', oturum.jeton).field('durum', 'arandi').field('yonetici_notu[x]', '1');
  assert.strictEqual(n.status, 422, 'nesne');
  assert.deepStrictEqual(await teklifOku(id), once);
});

test('B: çalışmada tekrarlanan metin alanları 422 alır, kayıt değişmez', async () => {
  const id = await projeEkle();
  const once = await projeOku(id);
  const tur = (await turOku()).anahtar;
  const alanlar = {
    musteri: [`${ETIKET} ${'a'.repeat(60)}`, `${ETIKET} ${'b'.repeat(60)}`, /Müşteri adı 2–100 karakter olmalı/],
    etkinlik: ['a'.repeat(100), 'b'.repeat(100), /Etkinlik adı en fazla 120 karakter/],
    sehir: ['a'.repeat(50), 'b'.repeat(50), /Şehir en fazla 60 karakter/],
    yil: ['2024', '2025', /Yıl 2000–2100 arası olmalı/],
    aciklama: ['a'.repeat(900), 'b'.repeat(900), /Açıklama en fazla 1000 karakter/],
  };
  for (const [alan, [a, b, mesaj]] of Object.entries(alanlar)) {
    const temel = [['musteri', ETIKET], ['tur', tur]].filter(([ad]) => ad !== alan);
    const r = await formGonder('/yonetim/projeler/' + id, [...temel, [alan, a], [alan, b]]);
    assert.strictEqual(r.status, 422, alan);
    assert.match(r.text, mesaj, alan);
    assert.deepStrictEqual(await projeOku(id), once, alan);
  }
  const n = await oturum.ajan.post('/yonetim/projeler/' + id).field('_csrf', oturum.jeton).field('tur', tur).field('musteri[x]', '1');
  assert.strictEqual(n.status, 422, 'nesne');
  assert.deepStrictEqual(await projeOku(id), once);
});

test('B: 422 sonrası yeniden çizilen formda geçerli yıl korunur', async () => {
  const id = await projeEkle();
  const once = await projeOku(id);
  const r = await formGonder('/yonetim/projeler/' + id, [['musteri', 'a'], ['tur', (await turOku()).anahtar], ['yil', '2024']]);
  assert.strictEqual(r.status, 422);
  assert.match(r.text, /Müşteri adı 2–100 karakter olmalı/);
  assert.match(r.text, /<input id="yil"[^>]*value="2024"/);
  assert.deepStrictEqual(await projeOku(id), once);
});

// ---------- C: gövdesiz / form olmayan POST ----------

const GOVDELER = [['gövdesiz', null], ['text/plain', 'merhaba'], ['application/json', '{"a":1}']];
const govdeEkle = (istek, tip, govde) => (govde === null ? istek : istek.set('Content-Type', tip).send(govde));

test('C: girişsiz POST /yonetim/giris gövdesiz / text / JSON gelince 500 vermez; CSRF yine zorunlu', async () => {
  for (const [tip, govde] of GOVDELER) {
    const form = await girisFormu();
    const istek = request(app).post('/yonetim/giris').set('Cookie', form.cerez).set('CF-Connecting-IP', yeniIp()).set('x-csrf-token', form.jeton);
    assert.strictEqual((await govdeEkle(istek, tip, govde)).status, 401, tip);
    const jetonsuz = request(app).post('/yonetim/giris').set('Cookie', form.cerez).set('CF-Connecting-IP', yeniIp());
    assert.strictEqual((await govdeEkle(jetonsuz, tip, govde)).status, 403, tip + ' jetonsuz');
  }
});

test('C: girişli POST uçları gövdesiz / text / JSON gelince 500 vermez; CSRF ve kaynak denetimi sürer', async () => {
  // Saklama ucu boş gönderide 400 döner (ayrı testi aşağıda)
  // Ayarı boş gövdeyle de kaydeden uçlar (vitrin listeleri, planlayıcı) burada çağrılmaz: ortak veritabanındaki ayarlar değişmesin
  const uclar = [`/yonetim/teklifler/${YOK_ID}`, '/yonetim/projeler', `/yonetim/projeler/${YOK_ID}`, '/yonetim/turler', '/yonetim/turler/olmayan-tur',
    '/yonetim/hesap/sifre', '/yonetim/hesap/saklama', '/yonetim/onizleme/vitrin', '/yonetim/onizleme/calisma'];
  const hatali = [];
  for (const url of uclar) {
    for (const [tip, govde] of url.endsWith('sifre') ? GOVDELER.slice(0, 3) : GOVDELER) {
      const r = await govdeEkle(oturum.ajan.post(url).set('x-csrf-token', oturum.jeton), tip, govde);
      if (r.status >= 500) hatali.push(`${url} ${tip} ${r.status}`);
    }
    assert.strictEqual((await oturum.ajan.post(url)).status, 403, url + ' jetonsuz');
    assert.strictEqual((await oturum.ajan.post(url).set('x-csrf-token', 'f'.repeat(64))).status, 403, url + ' yanlış jeton');
  }
  assert.deepStrictEqual(hatali, []);
});

// Gerekli alanı olmayan gönderiler: [ad, gövde çiftleri | null (hiç gövde yok)]
const eksikGonder = (url, ciftler) => (ciftler === null
  ? oturum.ajan.post(url).set('x-csrf-token', oturum.jeton)
  : formGonder(url, ciftler));
const gunlukSayisi = async (tur) => (await pool.query(
  'SELECT count(*)::int AS n FROM islem_kayitlari WHERE tur = $1 AND kullanici_id = $2', [tur, kullanicilar[0].id])).rows[0].n;

test('C: imza_mod gelmeyen POST /yonetim/vitrin/imza 400 döner, ayara dokunmaz', async () => {
  const oku = async () => (await pool.query(`SELECT deger, guncelleme FROM vitrin_ayarlari WHERE anahtar = 'imza_mod'`)).rows[0];
  const once = await oku();
  for (const ciftler of [null, [], [['imza_mod', '']], [['baska', 'tek']]]) {
    const r = await eksikGonder('/yonetim/vitrin/imza', ciftler);
    assert.strictEqual(r.status, 400, JSON.stringify(ciftler));
    assert.match(r.text, /İstek anlaşılamadı/);
  }
  assert.deepStrictEqual(await oku(), once);
  assert.strictEqual(await gunlukSayisi('vitrin_guncellendi'), 0);
});

test('C: saklama_gun gelmeyen POST /yonetim/hesap/saklama 400 döner; süre yazılmaz, kayıt silinmez', async () => {
  const yol = `/denetim-yonetim-${DAMGA}-eski`;
  await pool.query(`INSERT INTO olay_kayitlari (tur, yol, cihaz, olusturuldu) VALUES ('arama', $1, 'mobil', now() - interval '120 days')`, [yol]);
  const oku = async () => (await pool.query(`SELECT deger FROM olay_ayarlari WHERE anahtar = 'saklama_gun'`)).rows;
  const once = await oku();
  for (const ciftler of [null, [], [['onay', 'evet']], [['saklama_gun', ''], ['onay', 'evet']]]) {
    const r = await eksikGonder('/yonetim/hesap/saklama', ciftler);
    assert.strictEqual(r.status, 400, JSON.stringify(ciftler));
    assert.match(r.text, /Saklama süresini gün olarak yazın/);
  }
  assert.deepStrictEqual(await oku(), once);
  assert.strictEqual((await pool.query('SELECT 1 FROM olay_kayitlari WHERE yol = $1', [yol])).rowCount, 1);
  assert.strictEqual(await gunlukSayisi('olay_ayari'), 0);
});

// ---------- D: boş bayt (%00) ----------

test('D: giriş e-postasındaki %00 500 vermez', async () => {
  const form = await girisFormu();
  assert.strictEqual((await girisDene(form, `bos\0bayt-${DAMGA}@${ALAN}`, yeniIp())).status, 401);
});

test('D: yönetim sorgu parametrelerindeki %00 500 vermez', async () => {
  const hatali = [];
  for (const url of ['/yonetim/teklifler?q=%00', '/yonetim/teklifler.csv?q=a%00', '/yonetim/projeler?q=%00a', '/yonetim/gunluk?yol=a%00',
    '/yonetim/gunluk.csv?yol=a%00', '/yonetim/islemler?tur=%00', '/yonetim/vitrin/ara?q=a%00']) {
    const r = await oturum.ajan.get(url);
    if (r.status !== 200) hatali.push(`${url} ${r.status}`);
  }
  assert.deepStrictEqual(hatali, []);
});

test('D: yönetim form alanlarındaki %00 temizlenir (teklif notu, çalışma — urlencoded ve çok parçalı —, tür adı)', async () => {
  const teklif = await teklifEkle('bos-bayt');
  const r = await formGonder('/yonetim/teklifler/' + teklif, [['durum', 'arandi'], ['yonetici_notu', 'ab\0cd']]);
  assert.strictEqual(r.status, 302, 'teklif notu');
  assert.strictEqual((await teklifOku(teklif)).yonetici_notu, 'abcd');

  const proje = await projeEkle();
  const tur = await turOku();
  const u = await formGonder('/yonetim/projeler/' + proje, [['musteri', ETIKET + '\0 url'], ['tur', tur.anahtar]]);
  assert.strictEqual(u.status, 302, 'çalışma urlencoded');
  assert.strictEqual((await projeOku(proje)).musteri, ETIKET + ' url');
  const m = await oturum.ajan.post('/yonetim/projeler/' + proje)
    .field('_csrf', oturum.jeton).field('musteri', ETIKET + '\0 parca').field('tur', tur.anahtar);
  assert.strictEqual(m.status, 302, 'çalışma çok parçalı');
  assert.strictEqual((await projeOku(proje)).musteri, ETIKET + ' parca');

  // Var olan tür adı + %00: temizlenince "zaten var" (yeni tür eklenmez)
  const t = await formGonder('/yonetim/turler', [['ad', tur.ad + '\0']]);
  assert.strictEqual(t.status, 422, 'tür adı');
  assert.match(t.text, /türü zaten var/);
});

// ---------- E: CSV ----------

test('E: CSV hücresi baştaki boşluk / satır sonu / sekme ardındaki formülü de etkisizleştirir', () => {
  const icerik = (s) => csvHucre(s).replace(/^"/, '');
  for (const kotu of ['=1+1', '+1', '-1', '@x', '\t=1', '\r=1', '\n=1', '\r\n@x', ' =1', '   +1', ' \t\n-1', ' =1', '\nmetin']) {
    assert.ok(icerik(kotu).startsWith("'"), JSON.stringify(kotu));
  }
  for (const iyi of ['metin', '  metin', 'a=1', 'İzmir - Konya', '0532 123 45 67']) assert.strictEqual(csvHucre(iyi), iyi);
});

test('E: günlük CSV tarihi tek haneli günde de GG.AA.YYYY (İstanbul saati)', async () => {
    // Geçen ayın 4'ü 22:30 UTC = İstanbul'da 5'i 01:30
    const simdi = new Date();
    const an = new Date(Date.UTC(simdi.getUTCFullYear(), simdi.getUTCMonth() - 1, 4, 22, 30, 0));
    const yol = `/denetim-yonetim-${DAMGA}-csv`;
    await pool.query(`INSERT INTO olay_kayitlari (tur, yol, cihaz, olusturuldu) VALUES ('arama', $1, 'mobil', $2)`, [yol, an]);
    const r = await oturum.ajan.get('/yonetim/gunluk.csv?yol=' + encodeURIComponent(yol)).expect(200);
    const ay = String(an.getUTCMonth() + 1).padStart(2, '0');
    assert.strictEqual(r.text.trim().split('\r\n')[1].split(';')[0], `05.${ay}.${an.getUTCFullYear()} 01:30:00`);
  });

// ---------- F: seed yönetici şifresi kuralı ----------

// db/seed.js'yi sahte veritabanıyla çalıştırır. Dönüş: { kod: çıkış kodu, eklenen: açılan hesaplar, cikti }
async function seedSahte(env, mevcut = []) {
  const eklenen = [];
  const satirlar = [];
  let bitir;
  const bitti = new Promise((ok) => { bitir = ok; });
  const hesaplar = new Set(mevcut);
  const sahtePool = {
    async query(sql, p = []) {
      if (/INSERT INTO kullanicilar/.test(sql)) {
        if (hesaplar.has(p[0])) return { rows: [], rowCount: 0 };
        hesaplar.add(p[0]); eklenen.push(p[0]);
        return { rows: [], rowCount: 1 };
      }
      if (/FROM kullanicilar/.test(sql)) {
        const var_ = p.length ? hesaplar.has(p[0]) : hesaplar.size > 0;
        return { rows: var_ ? [{ id: 1, sifre_hash: 'x' }] : [], rowCount: var_ ? 1 : 0 };
      }
      if (/count\(\*\)::int AS n FROM projeler/.test(sql)) return { rows: [{ n: 1 }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
    async end() { bitir(0); },
  };
  const moduller = {
    dotenv: { config() {} }, fs, path, './pool': sahtePool, './baslik': {}, './goc': async () => {},
    bcryptjs: { hash: async () => 'sahte-ozet', compare: async () => false },
    '../lib/kayit': { kaydet: async () => {}, epostaMaskele: () => 'y***' },
  };
  const yaz = (...a) => satirlar.push(a.map((x) => (x && x.message) || String(x)).join(' '));
  const kaynak = fs.readFileSync(path.join(KOK, 'db', 'seed.js'), 'utf8');
  new Function('require', 'process', 'console', '__dirname', kaynak)(
    (ad) => { assert.ok(Object.hasOwn(moduller, ad), 'sahtesi olmayan modül: ' + ad); return moduller[ad]; },
    { env, exit: (k) => bitir(k) }, { log: yaz, warn: yaz, error: yaz }, path.join(KOK, 'db'));
  return { kod: await bitti, eklenen, cikti: satirlar.join('\n') };
}
const YONETICI = 'yonetici@' + ALAN;
const KURAL_DISI = [['kısa', 'kisa-9chr'], ['72 bayttan uzun', 'ş'.repeat(37)]];
const HESAP_YOK_HATASI = /10 karakter.*72 bayt.*yönetici hesabı oluşturulmadı/;

test('F: ADMIN_SIFRE_SIFIRLA=true ve kural dışı şifrede uyarılır, hesap açılmaz', async () => {
  for (const [ad, sifre] of KURAL_DISI) {
    const s = await seedSahte({ ADMIN_EMAIL: YONETICI, ADMIN_PASSWORD: sifre, ADMIN_SIFRE_SIFIRLA: 'true' });
    assert.deepStrictEqual(s.eklenen, [], ad);
    assert.match(s.cikti, /ADMIN_SIFRE_SIFIRLA atlandı/, ad);
    assert.match(s.cikti, HESAP_YOK_HATASI, ad);
    assert.ok(!s.cikti.includes(sifre) && !s.cikti.includes('sıfırlandı'), ad);
    assert.strictEqual(s.kod, 0, ad);
    // Hesap varsa yalnız uyarı: "oluşturulmadı" hatası yazılmaz
    const v = await seedSahte({ ADMIN_EMAIL: YONETICI, ADMIN_PASSWORD: sifre, ADMIN_SIFRE_SIFIRLA: 'true' }, [YONETICI]);
    assert.doesNotMatch(v.cikti, HESAP_YOK_HATASI, ad);
  }
});

test('F: ilk oluşturmada kural dışı şifreyle hesap açılmaz; açık hata yazılır, seed sürer (çıkış 0)', async () => {
  for (const [ad, sifre] of KURAL_DISI) {
    const s = await seedSahte({ ADMIN_EMAIL: YONETICI, ADMIN_PASSWORD: sifre });
    assert.deepStrictEqual(s.eklenen, [], ad);
    assert.strictEqual(s.kod, 0, ad);
    assert.match(s.cikti, HESAP_YOK_HATASI, ad);
    assert.match(s.cikti, /Projeler zaten dolu/, ad + ': sonraki adımlar çalışır');
    assert.ok(!s.cikti.includes(sifre), ad);
  }
});

test('F: sınır değerleri (10 karakter, 72 bayt) hesap açar; var olan hesapta eski kısa değişken açılışı durdurmaz', async () => {
  for (const sifre of ['a'.repeat(10), 'a'.repeat(72)]) {
    const s = await seedSahte({ ADMIN_EMAIL: YONETICI, ADMIN_PASSWORD: sifre });
    assert.deepStrictEqual([s.kod, s.eklenen], [0, [YONETICI]], sifre.length + ' karakter');
  }
  const v = await seedSahte({ ADMIN_EMAIL: YONETICI, ADMIN_PASSWORD: 'kisa' }, [YONETICI]);
  assert.deepStrictEqual([v.kod, v.eklenen], [0, []]);
  assert.match(v.cikti, /zaten var/);
});
