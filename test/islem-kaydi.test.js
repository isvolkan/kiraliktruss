// İşlem günlüğü testleri: kayıt üretimi (giriş, şifre, çıkış), kişisel veri, kaydet'in hata vermemesi, pano / liste sayfaları.
// Teklif ve çalışma kayıt testleri P0'da test/yonetim-teklif.test.js ve test/yonetim-calisma.test.js'e taşındı.
// Çalıştırma: npm test   (yerel veritabanı çalışıyor ve göçler uygulanmış olmalı)
require('dotenv').config();
// Testler istemciyi CF-Connecting-IP ile ayırır; başlığa güven varsayılan kapalı (lib/istemci-ip.js), bu dosyada açılır
process.env.CF_IP_GUVEN = 'true';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const bcrypt = require('bcryptjs');
const request = require('supertest');
const app = require('../app');
const pool = require('../db/pool');
const kayit = require('../lib/kayit');
const izle = require('./kayit-temizle');

const ETIKET = 'TEST-gunluk-' + Date.now();
const EPOSTA = `${ETIKET.toLowerCase()}@gunluk-test.invalid`; // testin geçici yöneticisi
const SIFRE = 'gecici-sifre-4321';
let temizle;
let yonId;
let ilkKayit = 0; // bu dosya başlamadan önceki en büyük günlük numarası: sayımlar yalnız bu çalışmanın satırlarına bakar

before(async () => {
  ilkKayit = (await pool.query('SELECT coalesce(max(id), 0)::int AS n FROM islem_kayitlari')).rows[0].n;
  temizle = await izle(pool);
  const ozet = await bcrypt.hash(SIFRE, 4);
  yonId = (await pool.query('INSERT INTO kullanicilar (eposta, sifre_hash) VALUES ($1, $2) RETURNING id', [EPOSTA, ozet])).rows[0].id;
});

after(async () => {
  await temizle();
  await pool.query('DELETE FROM teklifler WHERE ad_soyad LIKE $1', [ETIKET + '%']);
  await pool.query('DELETE FROM projeler WHERE musteri LIKE $1', [ETIKET + '%']);
  await pool.query('DELETE FROM kullanicilar WHERE id = $1', [yonId]);
  await pool.query(`DELETE FROM oturumlar WHERE sess->'kullanici'->>'eposta' = $1`, [EPOSTA]);
  await pool.end();
});

const jetonu = (html) => html.match(/name="_csrf" value="([0-9a-f]{64})"/)[1];
// Günlükten kayıt okur: kosul içinde $1 değer parametresidir. Yalnız bu dosya çalışırken yazılanlar (önceki koşulardan ya da başka
// dosyalardan kalan aynı desenli satırlar sayımı bozmasın)
const kayitlar = async (kosul, deger) => (await pool.query(`SELECT * FROM islem_kayitlari WHERE id > ${ilkKayit} AND (${kosul}) ORDER BY id`, [deger])).rows;

// Geçici yönetici ile giriş (giriş hız sınırı 15 dakikada 10 deneme: bu dosyada birkaç giriş var)
let oturum;
async function yonetici() {
  if (oturum) return oturum;
  const ajan = request.agent(app);
  const sayfa = await ajan.get('/yonetim/giris');
  const r = await ajan.post('/yonetim/giris').type('form').send({ _csrf: jetonu(sayfa.text), eposta: EPOSTA, sifre: SIFRE });
  assert.strictEqual(r.status, 302);
  const pano = await ajan.get('/yonetim');
  oturum = { ajan, jeton: jetonu(pano.text), pano };
  return oturum;
}

test('kayıt: giriş kaydı yazılır (kullanıcı bağlı), başarısız girişte e-posta maskelenir, şifre yazılmaz', async () => {
  await yonetici();
  const g = await kayitlar('tur = $1 AND kullanici_id = ' + yonId, 'giris');
  assert.strictEqual(g.length, 1);

  const ajan = request.agent(app);
  const sayfa = await ajan.get('/yonetim/giris');
  const yanlis = 'yanlis-parola-GIZLI-77';
  const r = await ajan.post('/yonetim/giris').type('form')
    .send({ _csrf: jetonu(sayfa.text), eposta: 'kemal.' + ETIKET + '@gunluk-test.invalid', sifre: yanlis });
  assert.strictEqual(r.status, 401);
  const b = await kayitlar(`tur = $1 AND mesaj LIKE '%gunluk-test.invalid%'`, 'giris_basarisiz');
  assert.strictEqual(b.length, 1);
  assert.match(b[0].mesaj, /^k\*\*\*@gunluk-test\.invalid/);
  assert.ok(!b[0].mesaj.includes('emal'), 'e-postanın tamamı yazılmamalı');
  assert.ok(!b[0].mesaj.includes(yanlis) && !b[0].mesaj.includes('GIZLI'), 'şifre günlüğe girmemeli');
  assert.strictEqual(b[0].kullanici_id, null);
});

test('kayıt: e-posta maskeleme ve göreli zaman yazımı', () => {
  assert.strictEqual(kayit.epostaMaskele('kemal@admin.com'), 'k***@admin.com');
  assert.strictEqual(kayit.epostaMaskele(''), '(boş)');
  const simdi = Date.now();
  assert.strictEqual(kayit.goreli(simdi - 5 * 1000, simdi), 'az önce');
  assert.strictEqual(kayit.goreli(simdi - 3 * 60 * 1000, simdi), '3 dk önce');
  assert.strictEqual(kayit.goreli(simdi - 2 * 3600 * 1000, simdi), '2 sa önce');
  assert.strictEqual(kayit.goreli(simdi - 30 * 3600 * 1000, simdi), 'dün');
  assert.strictEqual(kayit.goreli(simdi - 5 * 86400 * 1000, simdi), '5 gün önce');
});

test('kayıt: kaydet hata fırlatmaz (veritabanı hatası, bilinmeyen tür, boş çağrı)', async () => {
  const eskiLog = console.error;
  console.error = () => {}; // beklenen hata mesajı test çıktısını kirletmesin
  try {
    assert.strictEqual(await kayit.kaydet({ tur: 'giris', mesaj: 'x', teklif_id: 2147483000 }), false, 'var olmayan teklife bağlı kayıt (FK hatası)');
    assert.strictEqual(await kayit.kaydet({ tur: 'uydurma', mesaj: 'x' }), false);
    assert.strictEqual(await kayit.kaydet(), false);
  } finally { console.error = eskiLog; }
  assert.strictEqual(await kayit.kaydet({ tur: 'giris', mesaj: ETIKET + ' deneme' }), true);
  assert.strictEqual((await kayitlar('mesaj = $1', ETIKET + ' deneme')).length, 1);
});

test('günlük sayfaları: pano akışı ve /yonetim/islemler 200, girişsiz yönlenir, tür süzgeci çalışır, menüde aria-current', async () => {
  for (const yol of ['/yonetim/islemler', '/yonetim/islemler?tur=giris']) {
    const r = await request(app).get(yol);
    assert.strictEqual(r.status, 302, yol);
    assert.strictEqual(r.headers.location, '/yonetim/giris');
  }
  const { ajan, pano } = await yonetici();
  assert.match(pano.text, /id="islem-baslik"/);
  assert.match(pano.text, /Son işlemler/); // A yönü: panoda son işlemler akışı
  assert.match(pano.text, /id="takipte-baslik"/);
  assert.match(pano.text, /id="sitede-baslik"/);

  const tum = await ajan.get('/yonetim/islemler');
  assert.strictEqual(tum.status, 200);
  assert.strictEqual((tum.text.match(/<h1[\s>]/g) || []).length, 1);
  assert.match(tum.text, /<a href="\/yonetim\/islemler" aria-current="page">/);
  assert.match(tum.text, /Başarısız giriş/);
  assert.doesNotMatch(tum.text, /class="y-akis-kim"/, 'tek yönetici: e-posta satırı yok');
  // Varsayılan görünümde rutin giriş satırları gizli; ?hepsi=1 ile açılır
  assert.doesNotMatch(tum.text.replace(/<form[\s\S]*?<\/form>/, ''), /<b>Giriş<\/b>/);
  const hepsi = await ajan.get('/yonetim/islemler?hepsi=1');
  assert.match(hepsi.text.replace(/<form[\s\S]*?<\/form>/, ''), /<b>Giriş<\/b>/);

  // Süzgeç: yalnız seçilen türde satır (açılır listedeki <option> etiketleri hariç tutulur)
  const suz = await ajan.get('/yonetim/islemler?tur=giris_basarisiz');
  const govde = suz.text.replace(/<form[\s\S]*?<\/form>/, '');
  assert.match(govde, /<b>Başarısız giriş<\/b>/);
  assert.doesNotMatch(govde, /<b>Giriş<\/b>|<b>Teklif silindi<\/b>/);
  const sonuc = await kayit.liste({ tur: 'giris_basarisiz' });
  assert.ok(sonuc.satirlar.length > 0 && sonuc.satirlar.every((k) => k.tur === 'giris_basarisiz'));
  assert.strictEqual(sonuc.toplam, (await pool.query(`SELECT count(*)::int AS n FROM islem_kayitlari WHERE tur = 'giris_basarisiz'`)).rows[0].n);

  // Geçersiz tür yok sayılır, taşan sayfa ve dizi parametre 500 vermez
  await ajan.get('/yonetim/islemler?tur=uydurma&sayfa=999').expect(200);
  await ajan.get('/yonetim/islemler?tur=a&tur=b&sayfa=x').expect(200);
});

test('günlük: liste en yeniyi başa koyar, sayfalama çalışır', async () => {
  await kayit.kaydet({ tur: 'cikis', mesaj: ETIKET + ' ilk' });
  await kayit.kaydet({ tur: 'cikis', mesaj: ETIKET + ' ikinci' });
  const s = (await kayit.liste({ tur: 'cikis', sayfa: 1, sayfaBoyu: 1 })).satirlar;
  assert.strictEqual(s[0].mesaj, ETIKET + ' ikinci');
  const l = await kayit.liste({ tur: 'cikis', sayfa: 2, sayfaBoyu: 1 });
  assert.strictEqual(l.sayfa, 2);
  assert.strictEqual(l.satirlar.length, 1);
  assert.ok(l.sayfaSayisi >= 2);
});

test('günlük: şifre değişikliği ve çıkış kaydedilir (şifre yazılmaz)', async () => {
  const ajan = request.agent(app);
  const sayfa = await ajan.get('/yonetim/giris');
  await ajan.post('/yonetim/giris').type('form').send({ _csrf: jetonu(sayfa.text), eposta: EPOSTA, sifre: SIFRE }).expect(302);
  const yeni = 'baska-yeni-sifre-9876';
  const jeton = jetonu((await ajan.get('/yonetim/hesap')).text);
  await ajan.post('/yonetim/hesap/sifre').type('form').send({ _csrf: jeton, mevcut: SIFRE, yeni, yeni_tekrar: yeni }).expect(302);
  const s = await kayitlar('tur = $1 AND kullanici_id = ' + yonId, 'sifre_degisti');
  assert.strictEqual(s.length, 1);
  assert.ok(!s[0].mesaj.includes(yeni) && !s[0].mesaj.includes(SIFRE));

  // Şifre değişince oturum kimliği yenilenir; çıkış jetonu yeni sayfadan alınır
  const jeton2 = jetonu((await ajan.get('/yonetim/hesap')).text);
  await ajan.post('/yonetim/cikis').type('form').send({ _csrf: jeton2 }).expect(302);
  assert.strictEqual((await kayitlar('tur = $1 AND kullanici_id = ' + yonId, 'cikis')).length, 1);
});

// ---------- Güvenlik: T2 (giriş günlüğü tavanı, saklama, e-posta maskesi, hesap sınırı) ----------

test('T2 maskele: geçersiz biçim "(geçersiz e-posta)", alan adı [a-z0-9.-] ile sınırlı ve kısaltılır', () => {
  assert.strictEqual(kayit.epostaMaskele('x'), '(geçersiz e-posta)');
  assert.strictEqual(kayit.epostaMaskele('x@ Şifreniz sıfırlandı, hemen 0850 arayın'), '(geçersiz e-posta)');
  assert.strictEqual(kayit.epostaMaskele('a@b c'), '(geçersiz e-posta)');
  assert.strictEqual(kayit.epostaMaskele('a@b<script>.com'), '(geçersiz e-posta)');
  assert.strictEqual(kayit.epostaMaskele('@admin.com'), '(geçersiz e-posta)');
  assert.strictEqual(kayit.epostaMaskele('kemal@Admin.COM'), 'k***@admin.com');
  assert.strictEqual(kayit.epostaMaskele('a@' + 'd'.repeat(60) + '.com'), 'a***@' + 'd'.repeat(30) + '…');
});

test('T2 tavan: başarısız giriş yazımı saatlik tavana bağlı; aşan atlanır, yeni pencerede tek özet satırı yazılır', async () => {
  const eskiTavan = process.env.GIRIS_KAYIT_SAATLIK_TAVAN;
  process.env.GIRIS_KAYIT_SAATLIK_TAVAN = '3';
  kayit.basarisizGirisSifirla();
  const imza = 'tavan-' + ETIKET;
  try {
    const sonuc = [];
    for (let i = 0; i < 5; i++) sonuc.push(await kayit.kaydet({ tur: 'giris_basarisiz', mesaj: `${imza} ${i}` }));
    assert.deepStrictEqual(sonuc, [true, true, true, false, false]);
    assert.strictEqual((await kayitlar(`tur = $1 AND mesaj LIKE '${imza}%'`, 'giris_basarisiz')).length, 3);
    // Başka türler tavandan etkilenmez
    assert.strictEqual(await kayit.kaydet({ tur: 'giris', mesaj: imza + ' giris' }), true);
    // 1 saat sonra: önceki pencerede atlanan 2 deneme tek özet satırı olur, yeni deneme yine yazılır
    const gercek = Date.now;
    Date.now = () => gercek() + 61 * 60 * 1000;
    try { assert.strictEqual(await kayit.kaydet({ tur: 'giris_basarisiz', mesaj: imza + ' yeni' }), true); } finally { Date.now = gercek; }
    const ozet = await kayitlar(`tur = $1 AND mesaj LIKE 'Son 1 saatte 2 başarısız giriş denemesi daha%'`, 'giris_basarisiz');
    assert.strictEqual(ozet.length, 1);
  } finally {
    if (eskiTavan === undefined) delete process.env.GIRIS_KAYIT_SAATLIK_TAVAN; else process.env.GIRIS_KAYIT_SAATLIK_TAVAN = eskiTavan;
    kayit.basarisizGirisSifirla();
  }
});

test('T2 saklama: 90 günden eski giriş kayıtları temizlik işiyle silinir, yenisi ve başka türler kalır', async () => {
  const temizlik = require('../lib/temizlik');
  const imza = 'saklama-' + ETIKET;
  const ekle = (tur, yas) => pool.query(
    `INSERT INTO islem_kayitlari (tur, mesaj, olusturuldu) VALUES ($1, $2, now() - $3::interval)`, [tur, `${imza} ${tur} ${yas}`, yas]);
  await ekle('giris_basarisiz', '91 days'); await ekle('giris', '91 days'); await ekle('cikis', '91 days');
  await ekle('giris_basarisiz', '89 days'); await ekle('proje_eklendi', '91 days');
  assert.ok(await temizlik.eskiGirisKayitlariniSil() >= 3);
  const kalan = (await pool.query(`SELECT mesaj FROM islem_kayitlari WHERE mesaj LIKE $1`, [imza + '%'])).rows.map((r) => r.mesaj).sort();
  assert.deepStrictEqual(kalan, [`${imza} giris_basarisiz 89 days`, `${imza} proje_eklendi 91 days`]);
});

// Giriş denemesi: her deneme kendi CSRF jetonunu alır; adres CF-Connecting-IP ile verilir (hız sınırı anahtarı)
const girisDene = async (eposta, ip, sifre = 'yanlis') => {
  const ajan = request.agent(app);
  const sayfa = await ajan.get('/yonetim/giris');
  return ajan.post('/yonetim/giris').set('CF-Connecting-IP', ip).type('form').send({ _csrf: jetonu(sayfa.text), eposta, sifre });
};
const sinirIcinEnv = (ad, deger) => {
  const eski = process.env[ad];
  process.env[ad] = deger;
  return () => { if (eski === undefined) delete process.env[ad]; else process.env[ad] = eski; };
};

// Y1 testleri kendi geçici yöneticisini kullanır (yukarıdaki testlerden biri ortak yöneticinin şifresini değiştirir)
async function geciciKullanici(ad) {
  const eposta = `${ETIKET.toLowerCase()}-${ad}@gunluk-test.invalid`;
  const id = (await pool.query('INSERT INTO kullanicilar (eposta, sifre_hash) VALUES ($1, $2) RETURNING id', [eposta, await bcrypt.hash(SIFRE, 4)])).rows[0].id;
  return { eposta, sil: async () => {
    await pool.query('DELETE FROM islem_kayitlari WHERE kullanici_id = $1', [id]); // giriş kayıtları kullanıcıyı bağlar
    await pool.query('DELETE FROM kullanicilar WHERE id = $1', [id]);
    await pool.query(`DELETE FROM oturumlar WHERE sess->'kullanici'->>'eposta' = $1`, [eposta]);
  } };
}

test('Y1 hesap sınırı: anahtar e-posta + adres; saldırgan adres kilitlenir, yönetici başka adresten doğru şifreyle girer', async () => {
  const k = await geciciKullanici('y1' + Math.random().toString(36).slice(2, 7));
  const geri = sinirIcinEnv('HESAP_GIRIS_SINIRI', '3');
  try {
    for (let i = 0; i < 3; i++) assert.strictEqual((await girisDene(k.eposta, '203.0.113.100')).status, 401, 'deneme ' + i);
    // Saldırgan adres: büyük/küçük harf aynı hesap; doğru şifre bile 429 (kilit yalnız bu adrese)
    const r = await girisDene(k.eposta.toUpperCase(), '203.0.113.100', SIFRE);
    assert.strictEqual(r.status, 429);
    assert.match(r.text, /çok fazla deneme/);
    // Aynı hesap, başka adres: doğru şifre girer (yönetici kilitlenmez); yanlış şifre normal 401
    assert.strictEqual((await girisDene(k.eposta, '203.0.113.151', SIFRE)).status, 302);
    assert.strictEqual((await girisDene(k.eposta, '203.0.113.152')).status, 401);
    // Başka hesap, saldırgan adres: ayrı anahtar
    assert.strictEqual((await girisDene('baska-' + k.eposta, '203.0.113.100')).status, 401);
    // IPv6: /56 içindeki adresler aynı anahtar
    for (let i = 0; i < 3; i++) assert.strictEqual((await girisDene(k.eposta, `2001:db8:abcd:12${i}0::1`)).status, 401, 'v6 deneme ' + i);
    assert.strictEqual((await girisDene(k.eposta, '2001:db8:abcd:1200::99')).status, 429, 'v6: aynı /56 dolu');
    assert.strictEqual((await girisDene(k.eposta, '2001:db8:abcd:1300::1')).status, 401, 'v6: komşu /56 ayrı anahtar');
  } finally { geri(); await k.sil(); }
});

test('Y1 başarılı giriş o e-posta + adres sayacını sıfırlar', async () => {
  const k = await geciciKullanici('y1' + Math.random().toString(36).slice(2, 7));
  const geri = sinirIcinEnv('HESAP_GIRIS_SINIRI', '3');
  const ip = '203.0.113.120';
  try {
    for (let i = 0; i < 2; i++) assert.strictEqual((await girisDene(k.eposta, ip)).status, 401);
    assert.strictEqual((await girisDene(k.eposta, ip, SIFRE)).status, 302, 'doğru şifre');
    // Sıfırlandı: yeniden 3 başarısız deneme hakkı var (sıfırlanmasaydı 2. denemede 429 olurdu)
    for (let i = 0; i < 3; i++) assert.strictEqual((await girisDene(k.eposta, ip)).status, 401, 'sıfırlama sonrası ' + i);
    assert.strictEqual((await girisDene(k.eposta, ip)).status, 429);
  } finally { geri(); await k.sil(); }
});

test('Y1 bcrypt eşzamanlılık tavanı: fazla eşzamanlı giriş 503 + "birazdan tekrar deneyin"; kimse kilitlenmez, sonra yine girilir', async () => {
  // Her istek farklı e-posta ve adres: hesap / adres sınırı devreye girmez, yalnız CPU tavanı sınanır
  const k = await geciciKullanici('y1c');
  const geri = sinirIcinEnv('BCRYPT_ESZAMANLI', '2');
  try {
    const ajanlar = [];
    for (let i = 0; i < 6; i++) {
      const ajan = request.agent(app);
      ajanlar.push({ ajan, jeton: jetonu((await ajan.get('/yonetim/giris')).text) });
    }
    const yanitlar = await Promise.all(ajanlar.map(({ ajan, jeton }, i) => ajan.post('/yonetim/giris').set('CF-Connecting-IP', `203.0.113.${170 + i}`)
      .type('form').send({ _csrf: jeton, eposta: `yok-${i}-${ETIKET}@gunluk-test.invalid`, sifre: 'yanlis' })));
    const durumlar = yanitlar.map((r) => r.status);
    assert.ok(durumlar.includes(503), 'en az biri reddedildi: ' + durumlar);
    assert.ok(durumlar.filter((d) => d === 401).length >= 2, 'tavan kadarı işlendi: ' + durumlar);
    assert.ok(durumlar.every((d) => d === 401 || d === 503), durumlar.join(','));
    const red = yanitlar.find((r) => r.status === 503);
    assert.match(red.text, /Birazdan tekrar deneyin/);
    assert.strictEqual(red.headers['retry-after'], '2');
    // Sel bitince kapı açılır: doğru şifre girer
    assert.strictEqual((await girisDene(k.eposta, '203.0.113.190', SIFRE)).status, 302);
  } finally { geri(); await k.sil(); }
});
