// Alt bilgi imzası fotoğrafları: yönetimden seçilen yuvalar (12 harf + tek), boş yuvanın config/footer-fotolar.js varsayılanına düşmesi,
// /footer-foto.json'un seçilenleri sunması, doğrulama (hiçbir şey yarım kaydedilmez), CSRF / giriş, işlem günlüğü.
// Testler altbilgi_fotolar satırlarını değiştirir; bitince eski hâline döndürür. Çalıştırma: node --test test/altbilgi-foto.test.js
require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const pool = require('../db/pool');
const imza = require('../lib/vitrin-imza');
const varsayilan = require('../config/footer-fotolar');
const izle = require('./kayit-temizle');
const { app, jetonu, girisYap, geciciYonetici } = require('./yardimci/yonetim');

const ETIKET = 'TEST-altbilgi-' + Date.now();
const PIKSEL = Buffer.from('89504e470d0a1a0a', 'hex'); // geçerli görsel değil; yalnız "fotoğraf var" için
let temizle, yonetici, oturum, ilkSatirlar, p = {};

async function proje(ad, { foto = true } = {}) {
  const { rows } = await pool.query(
    `INSERT INTO projeler (musteri, etkinlik, sehir, yil, tur, gorsel, gorsel_kucuk, gorsel_tip)
     VALUES ($1, 'Deneme', 'İzmir', 2050, 'fuar', $2, $2, 'image/jpeg') RETURNING id`, [`${ETIKET} ${ad}`, foto ? PIKSEL : null]);
  return rows[0].id;
}
const bos = () => pool.query('DELETE FROM altbilgi_fotolar');
const satir = async (yuva) => (await pool.query('SELECT proje_id, odak::float8 AS odak FROM altbilgi_fotolar WHERE yuva = $1', [yuva])).rows[0];
const kaydet = (govde, jeton) => oturum.ajan.post('/yonetim/vitrin/altbilgi').type('form').send({ _csrf: jeton || oturum.jeton, ...govde });
const json = async () => (await request(app).get('/footer-foto.json')).body;

before(async () => {
  temizle = await izle(pool);
  ilkSatirlar = (await pool.query('SELECT yuva, proje_id, odak, guncelleme FROM altbilgi_fotolar')).rows;
  yonetici = await geciciYonetici(pool, ETIKET);
  oturum = await girisYap(yonetici.eposta, yonetici.sifre);
  p.A = await proje('A'); p.B = await proje('B'); p.F = await proje('Fotoğrafsız', { foto: false });
});

after(async () => {
  await bos();
  for (const r of ilkSatirlar) {
    await pool.query('INSERT INTO altbilgi_fotolar (yuva, proje_id, odak, guncelleme) VALUES ($1, $2, $3, $4)', [r.yuva, r.proje_id, r.odak, r.guncelleme]);
  }
  await temizle();
  await pool.query('DELETE FROM projeler WHERE musteri LIKE $1', [ETIKET + '%']);
  await yonetici.sil();
  await pool.end();
});

test('varsayılan: yuva satırı yokken seçki config/footer-fotolar.js ile aynı, /footer-foto.json bugünkü biçimde', async () => {
  await bos();
  const s = await imza.secki();
  assert.deepStrictEqual(s.harfler.map((h) => h.id), varsayilan.harfler);
  assert.ok(s.harfler.every((h) => h.odak === 0.5));
  assert.deepStrictEqual(s.tek, { id: varsayilan.tek.id, odak: varsayilan.tek.odak });
  const j = await json();
  assert.ok(Array.isArray(j.harfler) && Array.isArray(j.odaklar) && j.harfler.length === j.odaklar.length);
  assert.ok(j.harfler.every((a) => /^\/gorsel\/\d+\?boy=kucuk/.test(a)), 'harfler: küçük boy sürümlü adresler');
  assert.ok(j.odaklar.every((o) => o === 0.5));
});

test('yönetim sayfası 12 harf + tek yuva alanını, odak aralıklarını ve kayıt formunu çizer', async () => {
  const r = await oturum.ajan.get('/yonetim/vitrin?liste=imza');
  assert.strictEqual(r.status, 200);
  assert.match(r.text, /action="\/yonetim\/vitrin\/imza"/, 'yuvalar mod formunun içinde: tek Kaydet');
  for (const y of imza.YUVALAR) {
    assert.match(r.text, new RegExp(`name="foto_${y}" value=""`), `${y}: çalışma alanı`);
    assert.match(r.text, new RegExp(`name="odak_${y}" min="0" max="1"`), `${y}: odak aralığı`);
  }
  assert.match(r.text, /y-altbilgi\.js/);
  assert.match(r.text, /name="imza_mod" value="harf"/, 'mod formu yerinde');
  assert.strictEqual((await oturum.ajan.get('/yonetim/vitrin')).status, 200, 'liste sayfaları etkilenmedi');
});

test('harf ve tek yuvasına çalışma + odak seçip kaydedince /footer-foto.json seçilenleri sunar; işlem günlüğüne yazılır', async () => {
  await bos();
  const once = (await pool.query(`SELECT count(*)::int AS n FROM islem_kayitlari WHERE tur = 'vitrin_guncellendi' AND mesaj LIKE 'Alt bilgi imzası fotoğrafları%'`)).rows[0].n;
  const r = await kaydet({ foto_h3: String(p.A), odak_h3: '0.25', foto_tek: String(p.B), odak_tek: '0.8', foto_h1: '', odak_h1: '0.5' });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(r.headers.location, '/yonetim/vitrin?liste=imza');
  assert.deepStrictEqual(await satir('h3'), { proje_id: p.A, odak: 0.25 });
  assert.deepStrictEqual(await satir('tek'), { proje_id: p.B, odak: 0.8 });
  assert.strictEqual(await satir('h1'), undefined, 'boş yuva varsayılan odakla satır tutmaz');
  const s = await imza.secki();
  assert.deepStrictEqual(s.harfler[2], { id: p.A, odak: 0.25 });
  assert.strictEqual(s.harfler[0].id, varsayilan.harfler[0], 'dokunulmayan yuva varsayılan');
  const j = await json();
  const i = j.harfler.findIndex((a) => a.startsWith(`/gorsel/${p.A}?`));
  assert.ok(i >= 0, 'seçilen çalışma harf listesinde');
  assert.strictEqual(j.odaklar[i], 0.25);
  assert.match(j.tek.adres, new RegExp(`^/gorsel/${p.B}\\?`));
  assert.strictEqual(j.tek.odak, 0.8);
  const sayfa = (await oturum.ajan.get('/yonetim/vitrin?liste=imza')).text;
  assert.match(sayfa, new RegExp(`name="foto_h3" value="${p.A}"`));
  assert.match(sayfa, new RegExp(`name="foto_tek" value="${p.B}"`));
  assert.match(sayfa, /name="odak_h3" min="0" max="1" step="0.05" value="0.25"/);
  const sonra = (await pool.query(`SELECT count(*)::int AS n FROM islem_kayitlari WHERE tur = 'vitrin_guncellendi' AND mesaj LIKE 'Alt bilgi imzası fotoğrafları%'`)).rows[0].n;
  assert.strictEqual(sonra, once + 1, 'işlem günlüğüne bir kayıt');
});

test('yuvayı boşaltınca varsayılana döner; yalnız odak değişince varsayılan fotoğraf kalır', async () => {
  await bos();
  await kaydet({ foto_h2: String(p.A), odak_h2: '0.4' });
  assert.strictEqual((await imza.secki()).harfler[1].id, p.A);
  await kaydet({ foto_h2: '', odak_h2: '0.5' });
  assert.strictEqual(await satir('h2'), undefined);
  assert.deepStrictEqual((await imza.secki()).harfler[1], { id: varsayilan.harfler[1], odak: 0.5 });
  await kaydet({ foto_h2: '', odak_h2: '0.9' });
  assert.deepStrictEqual(await satir('h2'), { proje_id: null, odak: 0.9 });
  assert.deepStrictEqual((await imza.secki()).harfler[1], { id: varsayilan.harfler[1], odak: 0.9 }, 'foto varsayılan, odak seçilen');
  await kaydet({ foto_tek: '', odak_tek: '' }); // boş odak = varsayılan
  assert.deepStrictEqual((await imza.secki()).tek, { id: varsayilan.tek.id, odak: varsayilan.tek.odak });
});

test('geçersiz giriş: var olmayan / fotoğrafsız çalışma, aralık dışı ya da bozuk odak, bozuk alan → 400 ve HİÇBİR yuva kaydedilmez', async () => {
  await bos();
  const kotuler = [
    { foto_h2: '999999999' },
    { foto_h2: String(p.F) },
    { foto_h2: '12abc' },
    { foto_h2: '-3' },
    { foto_h2: '99999999999' },
    { odak_h2: '1.5' },
    { odak_h2: '-0.1' },
    { odak_h2: 'abc' },
    { odak_h2: '0.5.5' },
    { foto_h2: [String(p.A), String(p.B)] },
    { odak_h2: ['0.5', '0.6'] },
    {}, // hiç yuva alanı yok
  ];
  for (const kotu of kotuler) {
    // her istekte geçerli bir h1 yuvası da gider: kötü yuva yüzünden o da kaydedilmemeli
    const govde = Object.keys(kotu).length ? { foto_h1: String(p.A), odak_h1: '0.3', ...kotu } : {};
    const r = await kaydet(govde);
    assert.strictEqual(r.status, 400, JSON.stringify(kotu));
    assert.strictEqual((await pool.query('SELECT count(*)::int AS n FROM altbilgi_fotolar')).rows[0].n, 0, 'yarım kayıt yok: ' + JSON.stringify(kotu));
  }
  assert.strictEqual(await satir('h1'), undefined);
});

test('girişsiz ve CSRF jetonsuz kayıt reddedilir; ayar değişmez', async () => {
  await bos();
  const girissiz = await request(app).post('/yonetim/vitrin/altbilgi').type('form').send({ foto_h1: String(p.A) });
  assert.ok([302, 403].includes(girissiz.status));
  const jetonsuz = await oturum.ajan.post('/yonetim/vitrin/altbilgi').type('form').send({ foto_h1: String(p.A) });
  assert.strictEqual(jetonsuz.status, 403);
  const yanlis = await kaydet({ foto_h1: String(p.A) }, 'a'.repeat(64));
  assert.strictEqual(yanlis.status, 403);
  assert.strictEqual(await satir('h1'), undefined);
  const sayfa = await request(app).get('/yonetim/vitrin?liste=imza');
  assert.strictEqual(sayfa.status, 302);
  assert.strictEqual(sayfa.headers.location, '/yonetim/giris');
});

test('seçilen çalışma silinir ya da fotoğrafını yitirirse yuva varsayılana döner (site boş harf göstermez)', async () => {
  await bos();
  const silinecek = await proje('Silinecek');
  const fotosuzOlacak = await proje('Fotosuzolacak');
  await kaydet({ foto_h4: String(silinecek), odak_h4: '0.1', foto_h5: String(fotosuzOlacak), odak_h5: '0.2' });
  const s1 = await imza.secki();
  assert.strictEqual(s1.harfler[3].id, silinecek);
  assert.strictEqual(s1.harfler[4].id, fotosuzOlacak);
  await pool.query('DELETE FROM projeler WHERE id = $1', [silinecek]);
  await pool.query('UPDATE projeler SET gorsel = NULL, gorsel_kucuk = NULL WHERE id = $1', [fotosuzOlacak]);
  const s2 = await imza.secki();
  assert.strictEqual(s2.harfler[3].id, varsayilan.harfler[3]);
  assert.strictEqual(s2.harfler[4].id, varsayilan.harfler[4]);
  assert.ok(!(await json()).harfler.some((a) => a.startsWith(`/gorsel/${fotosuzOlacak}?`)));
  assert.strictEqual(await satir('h4'), undefined, 'silinen çalışmanın yuva satırı da düştü');
});

test('mod ayarı (harf / tek) ve imza modu kaydı altbilgi fotoğraflarından bağımsız çalışmaya devam eder', async () => {
  const once = await imza.oku();
  try {
    await bos();
    await kaydet({ foto_h1: String(p.A), odak_h1: '0.5' });
    for (const mod of ['tek', 'harf']) {
      const r = await oturum.ajan.post('/yonetim/vitrin/imza').type('form').send({ _csrf: oturum.jeton, imza_mod: mod });
      assert.strictEqual(r.status, 302);
      assert.strictEqual(await imza.oku(), mod);
      assert.strictEqual((await satir('h1')).proje_id, p.A, 'mod değişimi yuvaları silmez');
    }
  } finally { await imza.kaydet(once); }
});

test('sekmenin tek formu: POST /vitrin/imza mod + yuvaları birlikte kaydeder; geçersiz yuva varsa mod da değişmez', async () => {
  const once = await imza.oku();
  try {
    await bos();
    await imza.kaydet('harf');
    const sayfa = (await oturum.ajan.get('/yonetim/vitrin?liste=imza')).text;
    assert.match(sayfa, /<form[^>]*action="\/yonetim\/vitrin\/imza"[\s\S]*name="foto_h6"[\s\S]*<\/form>/, 'yuva alanları mod formunun içinde');
    const r = await oturum.ajan.post('/yonetim/vitrin/imza').type('form').send({ _csrf: oturum.jeton, imza_mod: 'tek', foto_h6: String(p.B), odak_h6: '0.7' });
    assert.strictEqual(r.status, 302);
    assert.strictEqual(await imza.oku(), 'tek');
    assert.deepStrictEqual(await satir('h6'), { proje_id: p.B, odak: 0.7 });
    const kotu = await oturum.ajan.post('/yonetim/vitrin/imza').type('form').send({ _csrf: oturum.jeton, imza_mod: 'harf', foto_h6: '999999999', odak_h7: '0.1' });
    assert.strictEqual(kotu.status, 400);
    assert.strictEqual(await imza.oku(), 'tek', 'mod değişmedi');
    assert.deepStrictEqual(await satir('h6'), { proje_id: p.B, odak: 0.7 }, 'yuva değişmedi');
    assert.strictEqual(await satir('h7'), undefined, 'yarım kayıt yok');
    // yalnız mod gönderilince yuvalar olduğu gibi kalır
    await oturum.ajan.post('/yonetim/vitrin/imza').type('form').send({ _csrf: oturum.jeton, imza_mod: 'harf' });
    assert.strictEqual(await imza.oku(), 'harf');
    assert.deepStrictEqual(await satir('h6'), { proje_id: p.B, odak: 0.7 });
    // mod alanı yoksa yuvalar da kaydedilmez
    const modsuz = await oturum.ajan.post('/yonetim/vitrin/imza').type('form').send({ _csrf: oturum.jeton, foto_h8: String(p.A) });
    assert.strictEqual(modsuz.status, 400);
    assert.strictEqual(await satir('h8'), undefined);
  } finally { await imza.kaydet(once); }
});
