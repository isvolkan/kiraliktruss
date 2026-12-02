// Son kontrol (docs/yonetim-tasarim/son-kontrol: GUVENLIK.md, DOGRULUK.md) bulgularının regresyon testleri.
// Her testin başındaki kod rapordaki bulgudur: G = güvenlik, D = doğruluk.
// Genel tavanları küçülttüğü, saklama süresi temizliğini çalıştırdığı ve vitrin ayarına dokunduğu için diğer dosyalarla
// aynı anda koşmaz (scripts/test.js SERI). Tarayıcı betiklerinin testleri: test/istemci-js.test.js.
require('dotenv').config();
// Testler istemciyi CF-Connecting-IP ile ayırır; başlığa güven varsayılan kapalı (lib/istemci-ip.js), bu dosyada açılır
process.env.CF_IP_GUVEN = 'true';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const request = require('supertest');
const sharp = require('sharp');

require('../lib/test-koruma').zorunlu(); // satır silen testler: yalnız yerel / test veritabanı

// D10: küçük boy üretimi "kayıt yok" (null) dönebilsin diye, site yönlendiricisi yüklenmeden önce sarılır
const uretMod = require('../lib/gorsel-uret');
const asilKucukUret = uretMod.kucukUret;
let uretNullDonsun = false;
uretMod.kucukUret = (...a) => (uretNullDonsun ? Promise.resolve(null) : asilKucukUret(...a));

const app = require('../app');
const pool = require('../db/pool');
const P = require('../lib/planlayici');
const H = require('../public/js/planla-hesap.js');
const olay = require('../lib/olay');
const vitrin = require('../lib/vitrin');
const temizlik = require('../lib/temizlik');
const onbellek = require('../lib/gorsel-onbellek');
const bildirim = require('../lib/bildirim');
const istemciIp = require('../lib/istemci-ip');
const { gecerliIsoGun, bugunIstanbul } = require('../lib/tarih');
const { yt } = require('../lib/yonetim-yardim');
const { girisYap, geciciYonetici, jetonu } = require('./yardimci/yonetim');

const KOK = path.join(__dirname, '..');
const ETIKET = 'TEST-son-' + Date.now();
const MOBIL = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';
const planlar = [];
let ipNo = 0;
const yeniIp = () => `10.88.${Math.floor(++ipNo / 250)}.${(ipNo % 250) + 1}`;
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
const oku = (...p) => fs.readFileSync(path.join(KOK, ...p), 'utf8');
const gunEkle = (gun) => new Date(new Date(bugunIstanbul() + 'T00:00:00Z').getTime() + gun * 86400000).toISOString().slice(0, 10);

let yonetici, oturum, ilkOlay, ilkIslem, planAyari, vitrinOnce, sayacOnce;
const BUGUN_SQL = "(now() AT TIME ZONE 'Europe/Istanbul')::date";

before(async () => {
  await require('../db/goc')();
  ilkOlay = (await pool.query('SELECT coalesce(max(id), 0)::int AS n FROM olay_kayitlari')).rows[0].n;
  ilkIslem = (await pool.query('SELECT coalesce(max(id), 0)::int AS n FROM islem_kayitlari')).rows[0].n;
  planAyari = (await pool.query('SELECT * FROM planlayici_ayarlar WHERE id = 1')).rows[0];
  await vitrin.oku(); // eksik varsayılan satırlar oluşsun
  vitrinOnce = (await pool.query('SELECT * FROM vitrin_listeleri')).rows;
  // Sayaç testi yalnız /kvkk yoluna yazar
  sayacOnce = (await pool.query(`SELECT sayi FROM gunluk_sayac WHERE yol = '/kvkk' AND gun = ${BUGUN_SQL}`)).rows[0];
  await P.ayarKaydet({ ...(await P.ayarlar({ taze: true })), acik: true });
  yonetici = await geciciYonetici(pool, ETIKET);
  oturum = await girisYap(yonetici.eposta, yonetici.sifre);
});

after(async () => {
  const a = planAyari;
  await pool.query(
    `UPDATE planlayici_ayarlar SET acik = $1, profiller = $2, boylar = $3, stok_metretul = $4, metretul_fiyat = $5,
       kurulum_ucreti = $6, para_notu = $7, varsayilan = $8, guncelleme = $9 WHERE id = 1`,
    [a.acik, JSON.stringify(a.profiller), JSON.stringify(a.boylar), a.stok_metretul, a.metretul_fiyat, a.kurulum_ucreti,
      a.para_notu, a.varsayilan, a.guncelleme]);
  for (const v of vitrinOnce) {
    await pool.query('UPDATE vitrin_listeleri SET mod = $2, sinir = $3, secili = $4, sabit = $5, tekil = $6, guncelleme = $7 WHERE ad = $1',
      [v.ad, v.mod, v.sinir, v.secili, v.sabit, v.tekil, v.guncelleme]);
  }
  if (sayacOnce) await pool.query(`UPDATE gunluk_sayac SET sayi = $1 WHERE yol = '/kvkk' AND gun = ${BUGUN_SQL}`, [sayacOnce.sayi]);
  else await pool.query(`DELETE FROM gunluk_sayac WHERE yol = '/kvkk' AND gun = ${BUGUN_SQL}`);
  if (planlar.length) await pool.query('DELETE FROM planlayici_planlar WHERE id = ANY($1)', [planlar]);
  await pool.query('DELETE FROM teklifler WHERE ad_soyad LIKE $1', [ETIKET + '%']);
  await pool.query('DELETE FROM olay_kayitlari WHERE id > $1', [ilkOlay]);
  await pool.query('DELETE FROM islem_kayitlari WHERE id > $1', [ilkIslem]);
  if (yonetici) await yonetici.sil();
  await pool.end();
});

async function teklifEkle(ad, ek = {}) {
  const d = { durum: 'yeni', okundu: false, yas: '0 days', ...ek };
  return (await pool.query(
    `INSERT INTO teklifler (ad_soyad, telefon, eposta, etkinlik_turu, sehir, tarih, kvkk_onay, durum, okundu, olusturma)
     VALUES ($1, '05321234567', 'a@b.com', 'Diğer', 'İzmir', now(), true, $2, $3, now() - $4::interval) RETURNING id`,
    [ETIKET + ad, d.durum, d.okundu, d.yas])).rows[0].id;
}

// Sorguları sayarak bir isteği çalıştırır
async function sorgulariTopla(is) {
  const asil = pool.query;
  const sorgular = [];
  pool.query = function (q, ...a) { sorgular.push(typeof q === 'string' ? q : q.text); return asil.call(this, q, ...a); };
  try { await is(); } finally { pool.query = asil; }
  return sorgular;
}

// ---------- G1: plan görüntüsü ve girişsiz plan deposu ----------

const veriAdresi = (b) => 'data:image/png;base64,' + b.toString('base64');
const duzPng = (en = 480, boy = 320) => sharp({ create: { width: en, height: boy, channels: 4, background: { r: 20, g: 60, b: 200, alpha: 0.5 } } }).png().toBuffer();
async function planGonder(govde, ip = yeniIp()) {
  const r = await request(app).post('/planla/kaydet').set('CF-Connecting-IP', ip).send({ kalip: 'duz', en: '7', ...govde });
  if (r.body && r.body.id) planlar.push(r.body.id);
  return r;
}
const gorselAl = (id) => request(app).get(`/planla/plan/${id}.png`).buffer(true)
  .parse((res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });

test('G1 PNG başlıklı rastgele veri saklanmaz (yalnız imza ve boyuta güvenilmez)', async () => {
  const b = crypto.randomBytes(150 * 1024);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(b, 0);
  b.writeUInt32BE(480, 16); b.writeUInt32BE(320, 20);
  const k = await planGonder({ gorsel: veriAdresi(b) });
  assert.strictEqual(k.status, 201, 'plan yine kaydedilir (görüntüsüz)');
  assert.strictEqual((await gorselAl(k.body.id)).status, 404);
});

test('G1 geçerli görüntü yeniden kodlanır: sona eklenen veri atılır, boyut küçük, ölçü korunur', async () => {
  const cop = Buffer.from('GIZLI-YUK-' + 'x'.repeat(50 * 1024));
  const k = await planGonder({ gorsel: veriAdresi(Buffer.concat([await duzPng(), cop])) });
  const r = await gorselAl(k.body.id);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.headers['content-type'], 'image/png');
  assert.ok(!r.body.includes('GIZLI-YUK'), 'eklenen baytlar saklanmadı');
  assert.ok(r.body.length <= P.GORSEL_SAKLAMA_EN_COK, String(r.body.length));
  const m = await sharp(r.body).metadata();
  assert.deepStrictEqual([m.format, m.width, m.height], ['png', 480, 320]);
});

test('G1 sıkıştırılamayan büyük görüntü ve sınır üstü gövde saklanmaz', async () => {
  const gurultu = await sharp(crypto.randomBytes(480 * 320), { raw: { width: 480, height: 320, channels: 1 } }).toColourspace('b-w').png().toBuffer();
  assert.ok(gurultu.length < 200 * 1024, 'giriş sınırı içinde');
  assert.strictEqual(await P.gorselHazirla(veriAdresi(gurultu)), null, 'yeniden kodlanınca da büyük: görüntüsüz');
  const buyuk = await planGonder({ gorsel: 'data:image/png;base64,' + 'A'.repeat(320 * 1024) });
  assert.strictEqual(buyuk.status, 413);
  assert.ok(buyuk.body.hata, 'JSON hata');
});

test('G1 kayıt sınırı: istemci başına 15 dakikada 10; sonrası 429 (JSON)', async () => {
  const ip = yeniIp();
  for (let i = 0; i < 10; i++) assert.strictEqual((await planGonder({}, ip)).status, 201, 'kayıt ' + (i + 1));
  const r = await planGonder({}, ip);
  assert.strictEqual(r.status, 429);
  assert.match(r.body.hata, /Çok fazla istek/); // ortak Türkçe 429 (lib/hiz-siniri.js)
  assert.ok(Number(r.headers['retry-after']) >= 1);
  assert.strictEqual((await planGonder({})).status, 201, 'başka istemci serbest');
});

test('G1 süre ve genel tavan: eski bağlanmamış planlar silinir, adet / görüntü bütçesi uygulanır, teklife bağlı plana dokunulmaz', async () => {
  const png = await P.gorselHazirla(veriAdresi(await duzPng()));
  const ekle = async (id, yas, teklif = null) => {
    planlar.push(id);
    await pool.query(`INSERT INTO planlayici_planlar (id, kalip, veri, gorsel, teklif_id, olusturma)
      VALUES ($1, 'duz', '{}', $2, $3, now() - $4::interval)`, [id, png, teklif, yas]);
  };
  const var_ = async (id) => (await pool.query('SELECT gorsel IS NOT NULL AS g FROM planlayici_planlar WHERE id = $1', [id])).rows[0];
  const teklif = await teklifEkle(' plan');
  await ekle('sonSureAAA', '3 days');
  await ekle('sonSureBBB', '3 days', teklif);
  await P.eskiPlanlariTemizle();
  assert.strictEqual(await var_('sonSureAAA'), undefined, `${P.PLAN_OMRU_GUN} günü geçen bağlanmamış plan silindi`);
  assert.ok(await var_('sonSureBBB'), 'teklife bağlı plan durur');

  const asil = { ...P.SINIRLAR };
  try {
    const say = async () => (await pool.query(`SELECT count(*)::int AS n, coalesce(sum(octet_length(gorsel)), 0)::int AS b
      FROM planlayici_planlar WHERE teklif_id IS NULL`)).rows[0];
    const once = await say();
    // Deneme planları en eskiler (47 saat): tavan aşılınca önce onlar gider
    for (let i = 0; i < 4; i++) await ekle('sonTavan0' + i, `${47 * 60 - i} minutes`);
    P.SINIRLAR.planSayisi = once.n + 2;
    await P.eskiPlanlariTemizle();
    assert.deepStrictEqual([await var_('sonTavan00'), await var_('sonTavan01')], [undefined, undefined]);
    assert.ok(await var_('sonTavan02') && await var_('sonTavan03'));
    P.SINIRLAR.gorselToplamBayt = once.b + png.length; // yalnız en yeni deneme görüntüsüne yer var
    await P.eskiPlanlariTemizle();
    assert.strictEqual((await var_('sonTavan02')).g, false, 'bütçeyi aşan eski görüntü silindi, plan durur');
    assert.strictEqual((await var_('sonTavan03')).g, true);
    assert.strictEqual((await var_('sonSureBBB')).g, true);
  } finally { Object.assign(P.SINIRLAR, asil); }
});

// ---------- G2: three.js yerel ----------

test('G2 three.js yerelden gelir: dış betik kaynağı yok, dosyalar sunulur, kopyalar özgün dosyayla aynı', async () => {
  const s = await request(app).get('/planla');
  assert.doesNotMatch(s.headers['content-security-policy'] + s.text, /jsdelivr|unpkg|cdnjs/);
  const harita = JSON.parse(s.text.match(/<script type="importmap" nonce="[^"]+">([\s\S]*?)<\/script>/)[1]).imports;
  const adresler = [harita.three, harita['three/addons/'] + 'controls/OrbitControls.js'];
  for (const adres of adresler) {
    assert.ok(adres.startsWith('/vendor/three-0.160.0/'), adres); // sürüm klasörü: /vendor bir yıl immutable
    const r = await request(app).get(adres);
    assert.strictEqual(r.status, 200, adres);
    assert.match(r.headers['content-type'], /javascript/);
    const metin = oku('public', ...adres.split('?')[0].split('/').filter(Boolean));
    const baslik = metin.slice(0, metin.indexOf('*/\n') + 3);
    assert.match(baslik, /three\.js 0\.160\.0[\s\S]*Kaynak: https:[\s\S]*MIT/);
    const ozet = baslik.match(/SHA-256 \(base64\): (\S+)/)[1];
    assert.strictEqual(crypto.createHash('sha256').update(metin.slice(baslik.length)).digest('base64'), ozet, adres + ' değiştirilmiş');
  }
  assert.match(oku('public', 'vendor', 'three-0.160.0', 'LICENSE'), /MIT License/);
});

// ---------- G4: KVKK saklama süresi ----------

test('G4 saklama süresi: 2 yılı geçen teklif planı ve günlük satırlarıyla silinir, yenisi kalır; metinle tutarlı', async () => {
  assert.strictEqual(temizlik.TEKLIF_SAKLAMA_YIL, 2);
  assert.match((await request(app).get('/kvkk')).text, new RegExp(`en fazla ${temizlik.TEKLIF_SAKLAMA_YIL} yıl`));
  const eski = await teklifEkle(' KVKK eski', { yas: '2 years 1 day' });
  const yeni = await teklifEkle(' KVKK yeni', { yas: '1 year 11 months' });
  planlar.push('sonKvkkAAA');
  await pool.query(`INSERT INTO planlayici_planlar (id, kalip, veri, teklif_id) VALUES ('sonKvkkAAA', 'duz', '{}', $1)`, [eski]);
  const gunluk = (id, mesaj, yas = '0 days') => pool.query(
    `INSERT INTO islem_kayitlari (tur, mesaj, teklif_id, olusturuldu) VALUES ('teklif_geldi', $1, $2, now() - $3::interval)`, [mesaj, id, yas]);
  await gunluk(eski, ETIKET + ' eski günlük');
  await gunluk(null, ETIKET + ' sahipsiz eski günlük', '3 years'); // teklifi daha önce silinmiş eski satır
  await gunluk(yeni, ETIKET + ' yeni günlük');

  const sonuc = await temizlik.calistir();
  assert.ok(sonuc.teklif >= 1);
  const kalan = (await pool.query('SELECT id FROM teklifler WHERE id = ANY($1)', [[eski, yeni]])).rows.map((r) => r.id);
  assert.deepStrictEqual(kalan, [yeni]);
  assert.strictEqual((await pool.query(`SELECT 1 FROM planlayici_planlar WHERE id = 'sonKvkkAAA'`)).rowCount, 0);
  const mesajlar = (await pool.query('SELECT mesaj FROM islem_kayitlari WHERE id > $1', [ilkIslem])).rows.map((r) => r.mesaj);
  assert.ok(!mesajlar.some((m) => /eski günlük/.test(m)), 'ad taşıyan eski satırlar silindi');
  assert.ok(mesajlar.includes(ETIKET + ' yeni günlük'));
  const ozet = mesajlar.find((m) => /Saklama süresi \(2 yıl\) dolan \d+ teklif silindi/.test(m));
  assert.ok(ozet && !ozet.includes(ETIKET), 'adsız tek özet satırı');
});

test('G4 zamanlama: sunucu açılışında ve günde bir', async () => {
  const asil = global.setInterval;
  let sure = null;
  global.setInterval = (fn, ms) => { sure = ms; return { unref() {} }; };
  try { await temizlik.baslat(); } finally { global.setInterval = asil; }
  assert.strictEqual(sure, 24 * 60 * 60 * 1000);

  const id = await teklifEkle(' açılış', { yas: '3 years' });
  const s = spawn(process.execPath, ['server.js'], { cwd: KOK, env: { ...process.env, PORT: '0', NODE_ENV: 'development', ISIT_GORSEL: 'false' }, stdio: 'ignore' });
  try {
    let var_ = true;
    for (let i = 0; i < 100 && var_; i++) { await bekle(100); var_ = (await pool.query('SELECT 1 FROM teklifler WHERE id = $1', [id])).rowCount > 0; }
    assert.strictEqual(var_, false, 'sunucu açılınca süresi dolan teklif silinmeli');
  } finally { s.kill(); }
});

// ---------- G5: ziyaretçi olayları ----------

const olayGonder = ({ tur = 'arama', yol = '/iletisim', ip = yeniIp(), basliklar = { 'Sec-Fetch-Site': 'same-origin' } } = {}) => {
  let i = request(app).post('/olay').set('CF-Connecting-IP', ip).set('User-Agent', MOBIL);
  for (const [k, v] of Object.entries(basliklar)) i = i.set(k, v);
  return i.type('form').send({ tur, yol });
};
const olaySayisi = async () => (await pool.query('SELECT count(*)::int AS n FROM olay_kayitlari WHERE id > $1', [ilkOlay])).rows[0].n;
async function yazilan(is) { const once = await olaySayisi(); await is(); await bekle(350); return (await olaySayisi()) - once; }

test('G5 kendi sayfamızdan geldiği belli olmayan istek sayılmaz; tarayıcının gönderdiği başlıklar sayılır', async () => {
  assert.strictEqual(await yazilan(() => olayGonder({ basliklar: {} })), 0, 'Origin ve Sec-Fetch-Site yok');
  assert.strictEqual(await yazilan(() => olayGonder({ basliklar: { Origin: 'null' } })), 0);
  assert.strictEqual(await yazilan(() => olayGonder({ basliklar: { 'Sec-Fetch-Site': 'cross-site', Origin: 'http://x.test', Host: 'x.test' } })), 0);
  assert.strictEqual(await yazilan(() => olayGonder({ basliklar: { 'Sec-Fetch-Site': 'same-origin', Origin: 'null' } })), 1);
  assert.strictEqual(await yazilan(() => olayGonder({ basliklar: { Origin: 'http://x.test', Host: 'x.test' } })), 1);
});

test('G5 olmayan çalışma sayfası ve türüne uymayan yol yazılmaz', async () => {
  assert.strictEqual(await yazilan(() => olayGonder({ yol: '/calismalar/999999999' })), 0);
  assert.strictEqual(await yazilan(() => olayGonder({ tur: 'plan_teklif', yol: '/iletisim' })), 0);
  assert.strictEqual(await yazilan(() => olayGonder({ tur: 'plan_teklif', yol: '/teklif' })), 1);
});

test('G5 istemci başına saatlik pay ve günlük genel tavan', async () => {
  const ip = yeniIp();
  const idler = (await pool.query('SELECT id FROM projeler ORDER BY id LIMIT 25')).rows.map((r) => r.id);
  assert.strictEqual(await yazilan(async () => { for (const id of idler) await olayGonder({ ip, yol: '/calismalar/' + id }); }), Math.min(20, idler.length));

  const asil = { ...olay.TAVAN };
  try {
    const bugun = (await pool.query(`SELECT count(*)::int AS n FROM olay_kayitlari WHERE tur = 'harita'
      AND olusturuldu >= ((now() AT TIME ZONE 'Europe/Istanbul')::date)::timestamp AT TIME ZONE 'Europe/Istanbul'`)).rows[0].n;
    olay.TAVAN.olayGunluk = bugun + 2;
    assert.strictEqual(await yazilan(async () => { for (let i = 0; i < 5; i++) await olayGonder({ tur: 'harita' }); }), 2);
    assert.strictEqual(await olay.kaydet({ tur: 'harita', yol: '/', teklif_id: null }), false);
    await olay.sayfaSay('/kvkk');
    olay.TAVAN.sayfaGunluk = (await pool.query(`SELECT sayi FROM gunluk_sayac WHERE yol = '/kvkk' ORDER BY gun DESC LIMIT 1`)).rows[0].sayi;
    assert.strictEqual(await olay.sayfaSay('/kvkk'), false, 'sayfa sayacı tavanda durur');
  } finally { Object.assign(olay.TAVAN, asil); }
});

test('G6 CF-Connecting-IP yalnız CF_IP_GUVEN=true iken anahtar olur; varsayılan (tanımsız) ve false/başka değer req.ip', () => {
  const istek = { headers: { 'cf-connecting-ip': '203.0.113.9' }, ip: '198.51.100.7' };
  const once = process.env.CF_IP_GUVEN;
  try {
    delete process.env.CF_IP_GUVEN;
    assert.strictEqual(istemciIp.anahtar(istek), '198.51.100.7', 'varsayılan kapalı: istemcinin yazdığı başlık sayacı bölemez');
    process.env.CF_IP_GUVEN = 'false';
    assert.strictEqual(istemciIp.anahtar(istek), '198.51.100.7');
    process.env.CF_IP_GUVEN = '1';
    assert.strictEqual(istemciIp.anahtar(istek), '198.51.100.7', "yalnız tam 'true' açar");
    process.env.CF_IP_GUVEN = 'true';
    assert.strictEqual(istemciIp.anahtar(istek), '203.0.113.9');
    // render.yaml canlıda "true": 2026-12-02 IP_TESHIS ölçümünde Cloudflare'in sahte CF-Connecting-IP/XFF başlıklarını ezdiği doğrulandı
    assert.match(require('fs').readFileSync(require('path').join(__dirname, '..', 'render.yaml'), 'utf8'), /key: CF_IP_GUVEN\s+value: "true"/);
  } finally { if (once === undefined) delete process.env.CF_IP_GUVEN; else process.env.CF_IP_GUVEN = once; }
});

// ---------- D1: genel hata yakalayıcı ----------

const yiginYok = (metin) => assert.doesNotMatch(metin, /node_modules|SyntaxError|PayloadTooLarge|\n\s+at |<pre>/);

test('D1 gövde ayrıştırıcı hataları: 400 / 413 korunur; sayfaya Türkçe hata sayfası, betiğe JSON', async () => {
  const j = await request(app).post('/planla/kaydet').set('CF-Connecting-IP', yeniIp()).set('Content-Type', 'application/json').send('{bozuk');
  assert.strictEqual(j.status, 400);
  assert.ok(j.body.hata);
  yiginYok(j.text);
  const b = await request(app).post('/teklif').type('form').send('mesaj=' + 'a'.repeat(120000));
  assert.strictEqual(b.status, 413);
  assert.match(b.text, /<html lang="tr">/);
  assert.match(b.text, /Gönderi çok büyük/);
  yiginYok(b.text);
});

test('D1 yönetim ve planlayıcı hataları da hata.ejs ile döner (yığın izi yok)', async (t) => {
  const asilOku = vitrin.oku, asilGosteri = vitrin.hakkimizda, asilBenzer = P.benzerCalismalar, asilHata = console.error;
  console.error = () => {};
  t.after(() => { vitrin.oku = asilOku; vitrin.hakkimizda = asilGosteri; P.benzerCalismalar = asilBenzer; console.error = asilHata; });
  const patla = async () => { throw new Error('deneme hatası /gizli/yol'); };
  vitrin.oku = patla; vitrin.hakkimizda = patla; P.benzerCalismalar = patla;
  for (const r of [await oturum.ajan.get('/yonetim/vitrin'), await request(app).get('/planla'), await request(app).get('/hakkimizda')]) {
    assert.strictEqual(r.status, 500);
    assert.match(r.text, /Bir sorun oluştu\./);
    assert.doesNotMatch(r.text, /deneme hatası|gizli\/yol/);
    yiginYok(r.text);
  }
});

test('D1 ortak değişkenler atanmadan gelen hata (oturum deposu) da hata sayfasını çizer', async (t) => {
  const asil = pool.query, asilHata = console.error;
  console.error = () => {};
  t.after(() => { pool.query = asil; console.error = asilHata; });
  pool.query = function (q, ...a) {
    if (/oturumlar/.test(typeof q === 'string' ? q : q.text)) {
      const cb = a.find((x) => typeof x === 'function');
      const hata = new Error('oturum deposu yok');
      return cb ? process.nextTick(cb, hata) : Promise.reject(hata);
    }
    return asil.call(this, q, ...a);
  };
  const s = await oturum.ajan.get('/iletisim'); // imzalı oturum çerezi: depo okunur ve hata verir
  assert.strictEqual(s.status, 500);
  assert.match(s.text, /Bir sorun oluştu\./);
  yiginYok(s.text);
});

// ---------- D2: 10.000 ve üzeri değerler ----------

test('D2 stok, metretül fiyatı ve kurulum ücreti 10.000 ve üzerini kabul eder; üst sınır durur', () => {
  assert.strictEqual(H.sayiOku('15000'), 15000);
  const ok = P.ayarDogrula({ acik: 'on', boylar: '3; 2', stok: '12000', metretul_fiyat: '10000', kurulum_ucreti: '15.000' });
  assert.deepStrictEqual(ok.hatalar, {});
  assert.deepStrictEqual([ok.deger.stok, ok.deger.metretulFiyat, ok.deger.kurulumUcreti], [12000, 10000, 15000]);
  const uc = P.ayarDogrula({ stok: '1.000.000', metretul_fiyat: '1000000', kurulum_ucreti: '10.000.000' });
  assert.deepStrictEqual(uc.hatalar, {});
  const asan = P.ayarDogrula({ stok: '1000001', metretul_fiyat: '1000001', kurulum_ucreti: '10000001' });
  assert.deepStrictEqual(Object.keys(asan.hatalar).sort(), ['kurulum_ucreti', 'metretul_fiyat', 'stok']);
  // ölçüler yine kalıbın sınırında kalır
  assert.strictEqual(H.olculeriDuzenle('duz', { en: '15000' }).en, 30);
  assert.deepStrictEqual(H.boylariDuzenle(['15000', 3]), [3]);
});

test('D2 yönetim: 5 basamaklı değerler kaydedilir; ayar değişikliği işlem günlüğüne yazılır', async () => {
  const r = await oturum.ajan.post('/yonetim/planlayici').type('form').send({
    _csrf: oturum.jeton, acik: 'on', boylar: '3; 2', stok: '12000', metretul_fiyat: '10.000', kurulum_ucreti: '15.000', profil_ad: ['30x30'], profil_kesit: ['30'],
  });
  assert.strictEqual(r.status, 302);
  const a = await P.ayarlar({ taze: true });
  assert.deepStrictEqual([a.stok, a.metretulFiyat, a.kurulumUcreti], [12000, 10000, 15000]);
  const k = await pool.query(`SELECT mesaj FROM islem_kayitlari WHERE id > $1 AND tur = 'planlayici_ayari' ORDER BY id DESC LIMIT 1`, [ilkIslem]);
  assert.match(k.rows[0].mesaj, /Sitede açık; metretül fiyatı 10\.000, kurulum 15\.000/);
});

// ---------- D3: takvim günü ----------

test('D3 takvim günü: olmayan gün, eksik ya da saatli değer geçersiz; "bugün" İstanbul takvimi', () => {
  for (const s of ['2027-02-30', '2027-13-01', '2027-05', '2027-05-10T23:59:59Z', '20270510', '0000-01-01', '', null, 5]) assert.strictEqual(gecerliIsoGun(s), false, String(s));
  assert.strictEqual(gecerliIsoGun('2028-02-29'), true);
  assert.strictEqual(bugunIstanbul(new Date('2026-11-25T22:30:00Z')), '2026-11-26');
});

test('D3 teklif formu: geçersiz tarih 500 değil 422; dün reddedilir, bugün kabul edilir', async () => {
  const form = (tarih, ad = ' tarih') => ({ ad_soyad: ETIKET + ad, telefon: '05321234567', eposta: 'a@b.com', etkinlik_turu: 'Diğer', sehir: 'İzmir', tarih, kvkk: 'on' });
  for (const t of ['2027-02-30', '2027-05', '2027-05-10T23:59:59Z', gunEkle(-1)]) {
    const r = await request(app).post('/teklif').set('CF-Connecting-IP', yeniIp()).type('form').send(form(t));
    assert.strictEqual(r.status, 422, t);
  }
  const r = await request(app).post('/teklif').set('CF-Connecting-IP', yeniIp()).type('form').send(form(bugunIstanbul(), ' bugün'));
  assert.strictEqual(r.status, 302);
  assert.match((await request(app).get('/teklif')).text, new RegExp(`name="tarih"[^>]*min="${bugunIstanbul()}"`));
});

test('D3 hareketler süzgeci: olmayan gün 500 vermez, süzgeç sayılmaz', async () => {
  for (const yol of ['/yonetim/gunluk?bas=2026-02-31', '/yonetim/gunluk?bit=0000-01-01', '/yonetim/gunluk.csv?bas=2026-02-31&bit=2026-04-31', '/yonetim/gunluk?bit=9999-12-31']) {
    assert.strictEqual((await oturum.ajan.get(yol)).status, 200, yol);
  }
  assert.strictEqual(olay.suzgec({ bas: '2026-02-31' }).where, '');
  const csv = await oturum.ajan.get('/yonetim/gunluk.csv');
  assert.match(csv.headers['content-disposition'], new RegExp(`olay-gunlugu-${bugunIstanbul()}\\.csv`));
});

// ---------- D4: prototip anahtarları ----------

test('D4 "toString" / "constructor" anahtarları geçerli sayılmaz (500 yok)', async () => {
  const { ajan, jeton } = oturum;
  for (const ad of ['toString', 'constructor', '__proto__', 'valueOf']) {
    assert.strictEqual((await ajan.get('/yonetim/vitrin?liste=' + ad)).status, 200, ad);
    assert.strictEqual((await ajan.post('/yonetim/vitrin/' + ad).type('form').send({ _csrf: jeton })).status, 404, ad);
    assert.strictEqual((await ajan.post('/yonetim/onizleme/vitrin').type('form').send({ _csrf: jeton, liste: ad })).status, 404, ad);
    assert.strictEqual(vitrin.temizle('serit', { mod: ad }).mod, vitrin.LISTELER.serit.varsayilan.mod);
    for (const yol of [`/yonetim/gunluk?tur=${ad}`, `/yonetim/islemler?tur=${ad}`, `/yonetim/teklifler?durum=${ad}`, `/yonetim/projeler?tur=${ad}`, `/yonetim/teklifler.csv?durum=${ad}`]) {
      assert.strictEqual((await ajan.get(yol)).status, 200, yol);
    }
    assert.strictEqual(olay.suzgec({ tur: ad }).where, '');
  }
  assert.strictEqual((await ajan.post('/yonetim/vitrin/serit').type('form').send({ _csrf: jeton, mod: 'constructor', sinir: '6' })).status, 302);
  assert.strictEqual((await vitrin.oku()).serit.mod, vitrin.LISTELER.serit.varsayilan.mod);
});

// ---------- D5: süreç dayanıklılığı ----------

const altSurec = (kod) => spawnSync(process.execPath, ['-e', kod], { cwd: KOK, env: process.env, encoding: 'utf8', timeout: 30000 });

test('D5 boştaki veritabanı bağlantısı koparsa süreç çökmez, sonraki sorgu çalışır', () => {
  const s = altSurec(`
    require('dotenv').config();
    const pool = require('./db/pool'); const { Client } = require('pg');
    (async () => {
      const pid = (await pool.query('SELECT pg_backend_pid() AS p')).rows[0].p;
      const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
      await c.query('SELECT pg_terminate_backend($1)', [pid]); await c.end();
      await new Promise((r) => setTimeout(r, 500));
      await pool.query('SELECT 1'); console.log('ayakta'); await pool.end();
    })();`);
  assert.strictEqual(s.status, 0, s.stderr);
  assert.match(s.stdout, /ayakta/);
  assert.match(s.stderr, /Veritabanı havuz hatası/);
});

test('D5 yakalanmamış söz reddi yalnız kaydedilir; SIGTERM sunucuyu ve havuzu sırayla kapatır', () => {
  const s = altSurec(`
    require('./lib/surec').hazirla(
      { close: (cb) => { console.log('sunucu kapandı'); cb(); } },
      { end: async () => { console.log('havuz kapandı'); } });
    Promise.reject(new Error('deneme reddi'));
    setTimeout(() => { console.log('ayakta'); process.emit('SIGTERM'); }, 100);
    setTimeout(() => process.exit(3), 5000);`);
  assert.strictEqual(s.status, 0, s.stdout + s.stderr);
  assert.match(s.stderr, /Yakalanmamış söz[\s\S]*deneme reddi/);
  assert.match(s.stdout, /ayakta[\s\S]*sunucu kapandı[\s\S]*havuz kapandı/);
  assert.match(oku('server.js'), /surec\.hazirla\(sunucu, pool\)/);
});

// ---------- D6 – D12 ----------

test('D6 panodaki "tümü" bağlantısı sayılan bekleyenlerin hepsini içeren listeye gider', async () => {
  await teklifEkle(' pano yeni');
  const okunmadi = await teklifEkle(' pano arandı', { durum: 'arandi', okundu: false });
  const pano = (await oturum.ajan.get('/yonetim')).text;
  const adres = pano.match(/href="([^"]+)">tümü<\/a>/)[1];
  assert.strictEqual(adres, '/yonetim/teklifler');
  assert.match((await oturum.ajan.get(adres)).text, new RegExp(`/yonetim/teklifler/${okunmadi}\\b`));
});

test('D7 ortak ayarı değiştiren testler sırayla koşar', () => {
  const desen = new RegExp(oku('scripts', 'test.js').match(/const SERI = \/(.+)\/;/)[1]);
  for (const d of fs.readdirSync(__dirname).filter((x) => x.endsWith('.test.js'))) {
    if (/ayarKaydet\(|vitrin\.kaydet\(|SINIRLAR\.|TAVAN\./.test(oku('test', d))) assert.ok(desen.test('test/' + d), d + ' seri listede değil');
  }
});

test('D8 hata sonrası (422) sayfalar [Sitedeki] için kayıtlı değerleri verir', async () => {
  const kacisCoz = (s) => s.replace(/&#34;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const veri = (html) => JSON.parse(kacisCoz(html.match(/data-kayitli="([^"]*)"/)[1]));
  const p = (await pool.query('SELECT id, musteri, tur FROM projeler ORDER BY id LIMIT 1')).rows[0];
  const r = await oturum.ajan.post('/yonetim/projeler/' + p.id).field('_csrf', oturum.jeton).field('musteri', 'x').field('tur', p.tur);
  assert.strictEqual(r.status, 422);
  assert.strictEqual(veri(r.text).musteri, p.musteri);
  const kayitli = await P.ayarlar({ taze: true });
  const h = await oturum.ajan.post('/yonetim/planlayici').type('form').send({ _csrf: oturum.jeton, acik: 'on', boylar: 'abc', stok: '-1' });
  assert.strictEqual(h.status, 422);
  assert.deepStrictEqual(veri(h.text).ayar.boylar, kayitli.boylar);
  assert.strictEqual(veri(h.text).ayar.stok, kayitli.stok);
});

test('D9 çalışmalar: taşan sayfa son sayfaya çekilir; % ve _ joker sayılmaz', async () => {
  const r = await request(app).get('/calismalar?sayfa=999');
  // Sayfalama ← 01 02 … 04 →: geçerli sayfa aria-current="page", son numara son sayfa
  const m = r.text.match(/aria-current="page" aria-label="Sayfa (\d+)"/);
  const sonNo = [...r.text.matchAll(/aria-label="Sayfa (\d+)"/g)].pop();
  assert.ok(m && sonNo && m[1] === sonNo[1], m && m[0]);
  assert.doesNotMatch(r.text, /Bu filtreyle çalışma bulunamadı/);
  for (const q of ['_', '%', '\\']) {
    const beklenen = (await pool.query('SELECT count(*)::int AS n FROM projeler WHERE strpos(musteri, $1) > 0 OR strpos(etkinlik, $1) > 0', [q])).rows[0].n;
    const s = await request(app).get('/calismalar?q=' + encodeURIComponent(q));
    assert.strictEqual(Number(s.text.match(/class="sonuc-sayisi">(\d+) /)[1]), beklenen, q);
  }
});

test('D10 küçük boy: yalnız küçük üretilir; üretim "kayıt yok" derse 500 değil yer tutucu', async (t) => {
  const p = (await pool.query('SELECT id, gorsel, gorsel_kucuk FROM projeler WHERE gorsel IS NOT NULL ORDER BY id DESC LIMIT 1')).rows[0];
  t.after(async () => {
    uretNullDonsun = false;
    await pool.query('UPDATE projeler SET gorsel_kucuk = $2 WHERE id = $1', [p.id, p.gorsel_kucuk]);
    onbellek.sil(p.id);
  });
  await pool.query('UPDATE projeler SET gorsel_kucuk = NULL WHERE id = $1', [p.id]);
  onbellek.sil(p.id);
  uretNullDonsun = true;
  const r = await request(app).get(`/gorsel/${p.id}?boy=kucuk`);
  assert.strictEqual(r.status, 302);
  assert.strictEqual(r.headers.location, '/img/gorsel-yok.svg');
  uretNullDonsun = false;
  const uretilen = await asilKucukUret(p.id);
  const m = await sharp(uretilen).metadata();
  assert.ok(m.format === 'webp' && m.width <= 600);
  assert.doesNotMatch(oku('lib', 'gorsel-uret.js'), /hazirla\(tam\)\)\.kucuk/);
});

test('D11 bildirim araya giren arama / görsel / önizleme isteğiyle kaybolmaz, bir kez gösterilir', async () => {
  const { ajan, jeton } = oturum;
  await ajan.get('/yonetim'); // önceki testlerden kalan bildirim tüketilsin
  assert.strictEqual((await ajan.post('/yonetim/vitrin/serit').type('form').send({ _csrf: jeton, mod: 'yeni', sinir: '6' })).status, 302);
  await ajan.get('/yonetim/vitrin/ara?q=a');
  await ajan.get('/yonetim/onizleme/kabuk/hero');
  await ajan.get('/gorsel/1');
  await ajan.post('/olay').type('form').send({ tur: 'sayfa', yol: '/' });
  assert.match((await ajan.get('/yonetim/vitrin')).text, /<div class="y-bildirim" role="status"><p>Son kurulumlar kaydedildi/);
  assert.doesNotMatch((await ajan.get('/yonetim/vitrin')).text, /class="y-bildirim"/);
});

test('D12 yinelenen sorgular kaldırıldı; menü sayımı yalnız menü çizilen yanıtlarda', async () => {
  const id = await teklifEkle(' sorgu', { okundu: true });
  let s = await sorgulariTopla(() => oturum.ajan.get('/yonetim/teklifler/' + id).expect(200));
  assert.strictEqual(s.filter((q) => /FROM planlayici_planlar WHERE teklif_id = \$1/.test(q)).length, 1);
  const p = (await pool.query('SELECT id, musteri FROM projeler ORDER BY id LIMIT 1')).rows[0];
  let r;
  s = await sorgulariTopla(async () => { r = await request(app).get('/teklif?ref=' + p.id).expect(200); });
  assert.strictEqual(s.filter((q) => /FROM projeler WHERE id = \$1/.test(q)).length, 1);
  assert.match(r.text, /Örnek gösterdiğim iş: /);
  const sayim = /count\(\*\)::int AS n FROM teklifler WHERE NOT okundu/;
  for (const yol of ['/yonetim/vitrin/ara?q=a', '/yonetim/onizleme/kabuk/hero', '/yonetim/teklifler.csv', '/yonetim/gunluk.csv']) {
    s = await sorgulariTopla(() => oturum.ajan.get(yol).expect(200));
    assert.ok(!s.some((q) => sayim.test(q)), yol);
  }
  s = await sorgulariTopla(() => oturum.ajan.get('/yonetim/onizleme/kabuk/yok').expect(404)); // menülü 404 yine çizilir
  assert.ok(s.some((q) => sayim.test(q)));
  assert.strictEqual((await oturum.ajan.get('/yonetim/onizleme/yok')).status, 404);
});

test('D12 plan kaydı kaydettiği planı yeniden okumaz', async () => {
  const s = await sorgulariTopla(async () => { assert.strictEqual((await planGonder({})).status, 201); });
  assert.ok(!s.some((q) => /^SELECT id, veri, gorsel IS NOT NULL/.test(q)));
});

// ---------- D13, D14 ----------

test('D13 kullanılmayan hesaplayıcı ve simge artıkları kaldırıldı', () => {
  assert.ok(!fs.existsSync(path.join(KOK, 'views', 'parca', 'hesaplayici.ejs')));
  assert.doesNotMatch(oku('public', 'js', 'site.js') + oku('public', 'css', 'site.css'), /hesap-js|\.bicimler|sonuc-birim|dev-rakam/);
  assert.doesNotMatch(oku('lib', 'kayit.js') + oku('lib', 'olay.js') + oku('public', 'css', 'yonetim.css'), /simge:|_simge|_olay-akis/);
});

test('D14 planlayıcı sekmeleri ve duyuru alanı; yeni sekmede açılan her bağlantı bunu söyler', async () => {
  const s = (await request(app).get('/planla')).text;
  assert.match(s, /id="pl-tab-kalip" aria-selected="true" aria-controls="pl-panel-kalip"/);
  for (const ad of ['olcu', 'liste']) assert.match(s, new RegExp(`id="pl-tab-${ad}" aria-selected="false" tabindex="-1"`));
  assert.deepStrictEqual(s.match(/<[a-z]+[^>]*aria-live="polite"[^>]*>/g).map((e) => e.match(/class="([^"]+)"/)[1]), ['pl-toplam']);
  assert.match(oku('public', 'js', 'planla.js'), /setAttribute\('role', 'tabpanel'\)/);
  const gez = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? gez(path.join(d, e.name)) : [path.join(d, e.name)]));
  let n = 0;
  for (const dosya of gez(path.join(KOK, 'views'))) {
    // Önce şablon blokları atılır: kalan düz HTML'de bağlantılar basit bir desenle bulunur
    const duz = fs.readFileSync(dosya, 'utf8').split('<%').map((p, i) => (i === 0 ? p : p.slice(p.indexOf('%>') + 2))).join('');
    for (const m of duz.matchAll(/<a\s[^<>]*target="_blank"[\s\S]*?<\/a>/g)) {
      n++;
      assert.match(m[0], /yeni sekmede açılır/, path.basename(dosya) + ': ' + m[0].slice(0, 120));
    }
  }
  assert.ok(n >= 8, 'taranan bağlantı: ' + n);
});

// ---------- Küçük (Düşük) düzeltmeler ----------

test('Düşük: piksel sınırı, şifre bayt sınırı, kişisel veri logu, boş tarih, olmayan teklif, site haritası', async () => {
  const { hazirla } = require('../lib/gorsel');
  const dev = await sharp({ create: { width: 9000, height: 9000, channels: 3, background: '#000' } }).png().toBuffer(); // 81 MP
  await assert.rejects(() => hazirla(dev), /pixel limit/);
  const uzun = 'ş'.repeat(40); // 40 karakter, 80 bayt
  const r = await oturum.ajan.post('/yonetim/hesap/sifre').type('form').send({ _csrf: oturum.jeton, mevcut: yonetici.sifre, yeni: uzun, yeni_tekrar: uzun });
  assert.strictEqual(r.status, 422);
  assert.match(r.text, /Yeni şifre çok uzun/);
  const satirlar = [], asil = console.log;
  console.log = (...a) => satirlar.push(a.join(' '));
  const smtp = process.env.SMTP_HOST;
  process.env.SMTP_HOST = '';
  try { await bildirim.yeniTeklif({ id: 7, ad_soyad: 'Gizli Kişi', etkinlik_turu: 'Diğer', sehir: 'İzmir', tarih: new Date() }); }
  finally { console.log = asil; if (smtp === undefined) delete process.env.SMTP_HOST; else process.env.SMTP_HOST = smtp; }
  assert.match(satirlar.join('\n'), /Teklif No\. 7/);
  assert.doesNotMatch(satirlar.join('\n'), /Gizli Kişi|İzmir/);
  assert.strictEqual(yt.tam(null), '');
  await oturum.ajan.post('/yonetim/teklifler/999999999/okunmadi').type('form').send({ _csrf: oturum.jeton }).expect(302);
  assert.match((await oturum.ajan.get('/yonetim/teklifler')).text, /Teklif bulunamadı/);
  assert.match((await request(app).get('/sitemap.xml')).text, /\/planla<\/loc>/);
});
