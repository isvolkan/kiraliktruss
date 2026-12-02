// Olay günlüğü testleri: POST /olay (kayıt, bot / yönetici / başka site / bilinmeyen tür ve yol elemesi, hız sınırı, tekrar),
// sayfa sayacı, teklif geldi olayı, yönetim günlük sayfası (süzgeç, sayfalama, CSV, saklama süresi), pano sağ sütunu, yetkisiz erişim.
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
const olay = require('../lib/olay');

const ETIKET = 'TEST-gunluk2-' + Date.now();
const EPOSTA = `${ETIKET.toLowerCase()}@olay-test.invalid`;
const SIFRE = 'gecici-sifre-2468';
const MOBIL = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';
const MASAUSTU = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
let yonId, ilkOlay, ilkIslem, ilkSaklama, ipNo = 0;
// Sayaç testleri gerçek bir çalışmanın yoluna yazar (sayaç yalnız var olan çalışmayı sayar); bugünkü değer saklanır, sonda geri yazılır [inceleme]
let TEST_YOL = null, testYolOnce = 0;
const BUGUN_SQL = "(now() AT TIME ZONE 'Europe/Istanbul')::date";
const bugunSayac = async () => (await pool.query(`SELECT coalesce(sum(sayi), 0)::int AS n, count(*)::int AS satir FROM gunluk_sayac WHERE yol = $1 AND gun = ${BUGUN_SQL}`, [TEST_YOL])).rows[0];

// Her çağrı ayrı sahte istemci adresi: hız sınırı ve tekrar denetimi testleri birbirini etkilemesin
const yeniIp = () => `10.77.${Math.floor(++ipNo / 250)}.${ipNo % 250 + 1}`;
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
// POST /olay yanıtı kayıttan önce döner: kaydın oluşmasını (ya da oluşmadığını) kısa süre bekler
async function olayGonder({ tur, yol = '/iletisim', ua = MOBIL, ip = yeniIp(), cikis = false, ek = {}, ajan } = {}) {
  // Tarayıcının gönderdiği gibi: istek kendi sayfamızdan (sunucu bunu belirtmeyen isteği saymaz)
  let istek = (ajan || request(app)).post('/olay').set('CF-Connecting-IP', ip).set('Sec-Fetch-Site', 'same-origin');
  if (ua !== null) istek = istek.set('User-Agent', ua);
  for (const [k, v] of Object.entries(ek)) istek = istek.set(k, v);
  return istek.type('form').send({ tur, yol });
}
const satirlar = async (tur, yol) => (await pool.query(
  'SELECT * FROM olay_kayitlari WHERE id > $1 AND tur = $2 AND yol = $3 ORDER BY id', [ilkOlay, tur, yol])).rows;
async function kayitBekle(tur, yol, beklenen = 1) {
  for (let i = 0; i < 40; i++) { const r = await satirlar(tur, yol); if (r.length >= beklenen) return r; await bekle(25); }
  return satirlar(tur, yol);
}
async function yokBekle(tur, yol) { await bekle(150); return satirlar(tur, yol); }

before(async () => {
  ilkOlay = (await pool.query('SELECT coalesce(max(id), 0)::int AS n FROM olay_kayitlari')).rows[0].n;
  ilkIslem = (await pool.query('SELECT coalesce(max(id), 0)::int AS n FROM islem_kayitlari')).rows[0].n;
  ilkSaklama = await olay.saklamaGun();
  TEST_YOL = '/calismalar/' + (await pool.query('SELECT id FROM projeler ORDER BY id ASC LIMIT 1')).rows[0].id;
  testYolOnce = (await bugunSayac()).n;
  yonId = (await pool.query('INSERT INTO kullanicilar (eposta, sifre_hash) VALUES ($1, $2) RETURNING id', [EPOSTA, await bcrypt.hash(SIFRE, 4)])).rows[0].id;
});

after(async () => {
  await olay.saklamaGunYaz(ilkSaklama);
  await pool.query('DELETE FROM olay_kayitlari WHERE id > $1', [ilkOlay]);
  if (process.env.TEST_TOPLU !== '1') await pool.query('DELETE FROM islem_kayitlari WHERE id > $1', [ilkIslem]); // toplu çalıştırmada süit sonunda silinir (O3)
  await pool.query(`UPDATE gunluk_sayac SET sayi = $2 WHERE yol = $1 AND gun = ${BUGUN_SQL}`, [TEST_YOL, testYolOnce]);
  await pool.query(`DELETE FROM gunluk_sayac WHERE yol = $1 AND gun = ${BUGUN_SQL} AND sayi <= 0`, [TEST_YOL]);
  await pool.query('DELETE FROM teklifler WHERE ad_soyad LIKE $1', [ETIKET + '%']);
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

test('olay: arama / WhatsApp / e-posta / harita / planlayıcıdan geçiş kaydolur; cihaz türü ve sayfa yolu yazılır, başka veri yazılmaz', async () => {
  const yollar = { arama: '/iletisim', whatsapp: '/', eposta: '/hakkimizda', harita: '/iletisim', plan_teklif: '/teklif' };
  for (const [tur, yol] of Object.entries(yollar)) {
    const r = await olayGonder({ tur, yol: yol + '?utm=x#ust' });
    assert.strictEqual(r.status, 204, tur);
    assert.strictEqual(r.text, '', 'yanıt boş');
    const k = await kayitBekle(tur, yol);
    assert.strictEqual(k.length, 1, tur + ' kaydı oluştu (sorgu dizesi atıldı)');
    assert.strictEqual(k[0].cihaz, 'mobil');
  }
  await olayGonder({ tur: 'arama', yol: '/teklif', ua: MASAUSTU });
  assert.strictEqual((await kayitBekle('arama', '/teklif'))[0].cihaz, 'masaustu');
  // KVKK: tabloda IP / kullanıcı ajanı / kimlik sütunu yok
  const sutunlar = (await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'olay_kayitlari' ORDER BY 1`)).rows.map((r) => r.column_name);
  assert.deepStrictEqual(sutunlar, ['cihaz', 'id', 'olusturuldu', 'teklif_id', 'tur', 'yol']);
  const ham = JSON.stringify((await pool.query("SELECT * FROM olay_kayitlari WHERE id > $1 AND tur <> 'teklif_geldi'", [ilkOlay])).rows);
  assert.ok(!ham.includes('10.77.') && !ham.includes('Mozilla'), 'IP ve kullanıcı ajanı saklanmadı');
});

test('olay: elenenler — bot ve boş kullanıcı ajanı, başka site, bilinmeyen tür, bilinmeyen / yönetim yolu, teklif_geldi istemciden', async () => {
  const sayilar = async () => (await pool.query("SELECT count(*)::int AS n FROM olay_kayitlari WHERE id > $1 AND tur <> 'teklif_geldi'", [ilkOlay])).rows[0].n;
  await bekle(100);
  const once = await sayilar();
  const denemeler = [
    { ua: 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
    { ua: 'curl/8.4.0' },
    { ua: 'HeadlessChrome/126.0 Safari/537.36 Mozilla/5.0' },
    { ua: null },
    { ua: MOBIL, ek: { Origin: 'https://baska-site.example' } },
    { ua: MOBIL, tur: 'uydurma' },
    { ua: MOBIL, tur: 'teklif_geldi', yol: '/teklif' },
    { ua: MOBIL, yol: '/yonetim/teklifler' },
    { ua: MOBIL, yol: '/herhangi-bir-yer' },
    { ua: MOBIL, yol: '/calismalar/99999999999' },
    { ua: MOBIL, yol: '//baska-site.example' },
    { ua: MOBIL, yol: 'x'.repeat(5000) },
  ];
  for (const d of denemeler) {
    const r = await olayGonder({ tur: 'arama', yol: '/iletisim', ...d });
    assert.strictEqual(r.status, 204, 'elenen istek de boş 204 alır: ' + JSON.stringify(d).slice(0, 60));
  }
  await bekle(250);
  assert.strictEqual(await sayilar(), once, 'hiçbiri kaydedilmedi');
  // Aynı site Origin'i kabul edilir
  await olayGonder({ tur: 'eposta', yol: '/kvkk', ek: { Origin: 'http://127.0.0.1', Host: '127.0.0.1' } });
  assert.strictEqual((await kayitBekle('eposta', '/kvkk')).length, 1);
  // Gövdesiz / bozuk istek 500 vermez
  assert.strictEqual((await request(app).post('/olay').set('User-Agent', MOBIL).set('Content-Type', 'text/plain').send('merhaba')).status, 204);
  assert.strictEqual((await request(app).post('/olay').set('User-Agent', MOBIL)).status, 204);
});

test('olay: yönetici oturumundaki gezinti sayılmaz', async () => {
  const { ajan } = await yonetici();
  const r = await olayGonder({ tur: 'harita', yol: '/hakkimizda', ajan });
  assert.strictEqual(r.status, 204);
  await olayGonder({ tur: 'sayfa', yol: TEST_YOL, ajan });
  assert.strictEqual((await yokBekle('harita', '/hakkimizda')).length, 0, 'yönetici olayı yazılmadı');
  assert.strictEqual((await bugunSayac()).n, testYolOnce, 'yönetici sayfa ziyareti sayılmadı');
  // Aynı olay çıkış yapmış ziyaretçiden sayılır (yukarıdaki testler zaten bunu kanıtlıyor); yönetici teklif göndermesi de sayılmaz
});

test('olay: hız sınırı — aynı istemciden dakikada 40 istekten sonra 429; başka istemci etkilenmez', async () => {
  const ip = yeniIp();
  const durumlar = [];
  for (let i = 0; i < 44; i++) durumlar.push((await olayGonder({ tur: 'arama', yol: '/iletisim', ip })).status);
  assert.ok(durumlar.slice(0, 40).every((s) => s === 204), 'ilk 40 istek kabul');
  assert.ok(durumlar.slice(40).every((s) => s === 429), 'sonrası 429: ' + durumlar.slice(38).join(','));
  assert.strictEqual((await olayGonder({ tur: 'arama', yol: '/iletisim' })).status, 204, 'başka istemci serbest');
});

test('olay: aynı istemcinin aynı olayı kısa sürede yinelemesi (çift tık) tek kayıt olur', async () => {
  const ip = yeniIp();
  for (let i = 0; i < 4; i++) await olayGonder({ tur: 'whatsapp', yol: '/calismalar', ip });
  assert.strictEqual((await kayitBekle('whatsapp', '/calismalar')).length, 1);
  await bekle(150);
  assert.strictEqual((await satirlar('whatsapp', '/calismalar')).length, 1);
});

test('olay: sayfa ziyareti günlük sayaçtır (tek tek kayıt yok); en çok bakılan çalışmalar sayaçtan', async () => {
  const ilk = (await bugunSayac()).n;
  const gunluk = async () => { const r = await bugunSayac(); return { n: r.n - ilk, satir: r.satir }; };
  const once = (await pool.query("SELECT count(*)::int AS n FROM olay_kayitlari WHERE id > $1 AND tur <> 'teklif_geldi'", [ilkOlay])).rows[0].n;
  for (let i = 0; i < 3; i++) await olayGonder({ tur: 'sayfa', yol: TEST_YOL });
  for (let i = 0; i < 20 && (await gunluk()).n < 3; i++) await bekle(25);
  assert.deepStrictEqual(await gunluk(), { n: 3, satir: 1 }, 'üç ziyaret tek günlük satırda toplandı');
  assert.strictEqual((await pool.query("SELECT count(*)::int AS n FROM olay_kayitlari WHERE id > $1 AND tur <> 'teklif_geldi'", [ilkOlay])).rows[0].n, once, 'olay tablosuna yazılmadı');
  // Gerçek bir çalışmaya sayaç yazılırsa panoda en çok bakılanlarda görünür
  const { rows } = await pool.query('SELECT id FROM projeler ORDER BY id DESC LIMIT 1');
  const yol = '/calismalar/' + rows[0].id;
  const onceki = (await pool.query('SELECT coalesce(sum(sayi), 0)::int AS n FROM gunluk_sayac WHERE yol = $1', [yol])).rows[0].n;
  await olay.sayfaSay(yol); await olay.sayfaSay(yol);
  try {
    const ilk = (await olay.enCokBakilan(5))[0];
    assert.ok(ilk && ilk.toplam >= onceki + 2, 'sayaç sıralamaya girdi');
    assert.ok((await olay.enCokBakilan(5)).length <= 5);
  } finally {
    await pool.query(`UPDATE gunluk_sayac SET sayi = sayi - 2 WHERE yol = $1 AND gun = (now() AT TIME ZONE 'Europe/Istanbul')::date`, [yol]);
    await pool.query('DELETE FROM gunluk_sayac WHERE yol = $1 AND sayi <= 0', [yol]);
  }
});

test('olay: teklif formu gönderimi "Teklif geldi" olayı yazar, teklif kaydına bağlanır; yönetici gönderimi yazmaz', async () => {
  const yarin = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const form = (ad) => ({ ad_soyad: ETIKET + ad, telefon: '05321234567', eposta: 'test@ornek.com', etkinlik_turu: 'Fuar standı', sehir: 'Konya', tarih: yarin, gun_sayisi: '2', kvkk: 'on' });
  const r = await request(app).post('/teklif').set('CF-Connecting-IP', yeniIp()).set('User-Agent', MASAUSTU).type('form').send(form(' Ziyaretçi'));
  assert.strictEqual(r.status, 302);
  const { rows: [t] } = await pool.query('SELECT id FROM teklifler WHERE ad_soyad = $1', [ETIKET + ' Ziyaretçi']);
  // Başka test dosyaları da paralel teklif gönderir: yalnız kendi teklif numaramıza bakılır
  const teklifOlaylari = async (id) => (await pool.query('SELECT * FROM olay_kayitlari WHERE teklif_id = $1', [id])).rows;
  for (let i = 0; i < 40 && !(await teklifOlaylari(t.id)).length; i++) await bekle(25);
  const k = await teklifOlaylari(t.id);
  assert.strictEqual(k.length, 1);
  assert.strictEqual(k[0].tur, 'teklif_geldi');
  assert.strictEqual(k[0].yol, '/teklif');
  assert.strictEqual(k[0].cihaz, 'masaustu');
  // yönetici (oturumlu) gönderimi sayılmaz
  const { ajan } = await yonetici();
  const y = await ajan.post('/teklif').set('CF-Connecting-IP', yeniIp()).type('form').send(form(' Yönetici'));
  assert.strictEqual(y.status, 302);
  const { rows: [ty] } = await pool.query('SELECT id FROM teklifler WHERE ad_soyad = $1', [ETIKET + ' Yönetici']);
  await bekle(200);
  assert.strictEqual((await teklifOlaylari(ty.id)).length, 0, 'yönetici gönderimi olay yazmadı');
  // teklif silinince olay kalır, bağlantı boşalır (kişisel veri günlükte kalmaz)
  await pool.query('DELETE FROM teklifler WHERE id = $1', [t.id]);
  assert.strictEqual((await pool.query('SELECT count(*)::int AS n FROM olay_kayitlari WHERE id = $1 AND teklif_id IS NULL', [k[0].id])).rows[0].n, 1);
});

test('günlük sayfası: zaman çizelgesi en yeni üstte, Türkçe göreli + tam tarih, teklif bağlantısı, türe / tarihe / yola göre süzgeç', async () => {
  const { ajan } = await yonetici();
  const { rows: [t] } = await pool.query(
    `INSERT INTO teklifler (ad_soyad, telefon, eposta, etkinlik_turu, sehir, tarih, kvkk_onay) VALUES ($1, '05320000000', 'a@b.com', 'Fuar standı', 'İzmir', now() + interval '3 days', true) RETURNING id`, [ETIKET + ' Liste']);
  const ekle = (tur, yol, ek = '0 seconds', teklif = null) => pool.query(
    `INSERT INTO olay_kayitlari (tur, yol, cihaz, teklif_id, olusturuldu) VALUES ($1, $2, 'mobil', $3, now() - $4::interval)`, [tur, yol, teklif, ek]);
  // Şimdi tarihli: toplu koşuda önceki dosyaların son dakikada yazdığı "teklif geldi" olayları (temizlik koşu sonunda)
  // 40'lık ilk sayfayı doldurur; geriye tarihli kayıt 2. sayfaya düşüp bağlantı denetimini bozuyordu
  await ekle('teklif_geldi', '/teklif', '0 seconds', t.id);
  await ekle('arama', '/iletisim-liste-testi', '2 hours');
  await ekle('whatsapp', '/iletisim-liste-testi', '3 days');
  await ekle('arama', '/iletisim-liste-testi', '40 days');

  const r = await ajan.get('/yonetim/gunluk?yol=' + encodeURIComponent('iletisim-liste'));
  assert.strictEqual(r.status, 200);
  assert.strictEqual((r.text.match(/<h1[\s>]/g) || []).length, 1);
  assert.match(r.text, /<b>2 sa önce<\/b>/, 'Türkçe göreli zaman');
  assert.match(r.text, /<b>3 gün önce<\/b>/);
  assert.match(r.text, /\d{1,2} \w+ 20\d\d \d{2}:\d{2}:\d{2}/, 'tam tarih ve saat');
  assert.ok(r.text.indexOf('Telefona dokundu') < r.text.indexOf('WhatsApp'), 'en yeni üstte');
  assert.match(r.text, /href="\/yonetim\/gunluk" aria-current="page"/, 'menüde etkin');
  assert.match(r.text, /href="\/yonetim\/islemler">İşlemlerim/, 'işlemlerim sekmesi korunur');
  assert.doesNotMatch(r.text, /class="y-nokta"/, 'simgesiz olay listesi');

  const tum = await ajan.get('/yonetim/gunluk?tur=teklif_geldi');
  assert.match(tum.text, new RegExp(`<a href="/yonetim/teklifler/${t.id}">Teklif geldi · No\\. ${t.id}</a>`), 'teklif detayına bağlantı');
  // Süzgeç bağlantıları (tür / sayfa) ve tarih formu çıkarılır: yalnız tablo denetlenir
  const yalnizArama = (await ajan.get('/yonetim/gunluk?tur=arama&yol=iletisim-liste')).text
    .replace(/<form[\s\S]*?<\/form>/g, '').replace(/<nav class="y-cipler"[\s\S]*?<\/nav>/g, '');
  assert.match(yalnizArama, /Telefona dokundu/); assert.doesNotMatch(yalnizArama, /WhatsApp/);
  // tarih aralığı: yalnız son 7 gün → 40 günlük kayıt dışarıda
  const gun = (d) => d.toISOString().slice(0, 10);
  const hafta = (await ajan.get(`/yonetim/gunluk?yol=iletisim-liste&bas=${gun(new Date(Date.now() - 7 * 864e5))}&bit=${gun(new Date(Date.now() + 864e5))}`)).text;
  assert.match(hafta, /<b>2<\/b> olay bulundu/);
  const eski = (await ajan.get(`/yonetim/gunluk?yol=iletisim-liste&bit=${gun(new Date(Date.now() - 30 * 864e5))}`)).text;
  assert.match(eski, /<b>1<\/b> olay bulundu/);
  // sayısal sonuçlar süzgeçle tutarlı (lib)
  assert.strictEqual((await olay.liste({ yol: 'iletisim-liste' })).toplam, 3);
  // geçersiz girdiler 500 vermez
  for (const q of ['tur=a&tur=b', 'bas=2026-13-45&bit=x', 'sayfa=999999', 'yol=%25_%5C', 'sayfa=x']) assert.strictEqual((await ajan.get('/yonetim/gunluk?' + q)).status, 200, q);
  await pool.query('DELETE FROM teklifler WHERE id = $1', [t.id]);
});

test('günlük sayfası: sayfalama (40 satır) süzgeci korur', async () => {
  const { ajan } = await yonetici();
  await pool.query(`INSERT INTO olay_kayitlari (tur, yol, cihaz, olusturuldu) SELECT 'eposta', '/sayfalama-testi', 'masaustu', now() - (g || ' seconds')::interval FROM generate_series(1, 45) g`);
  const s1 = await ajan.get('/yonetim/gunluk?yol=sayfalama-testi');
  assert.match(s1.text, /Sayfa 1 \/ 2/);
  assert.match(s1.text, /href="[^"]*sayfa=2[^"]*"/);
  assert.match(s1.text, /yol=sayfalama-testi/, 'süzgeç sayfa bağlantısında korunur');
  assert.strictEqual((s1.text.match(/<tr>\s*<th scope="row"/g) || []).length, 40);
  const s2 = await ajan.get('/yonetim/gunluk?yol=sayfalama-testi&sayfa=2');
  assert.strictEqual((s2.text.match(/<tr>\s*<th scope="row"/g) || []).length, 5);
});

test('günlük: CSV dışa aktarma (BOM, ; ayırıcı, süzgeç) yalnız yöneticiye', async () => {
  const anon = await request(app).get('/yonetim/gunluk.csv');
  assert.strictEqual(anon.status, 302);
  assert.strictEqual(anon.headers.location, '/yonetim/giris');
  const { ajan } = await yonetici();
  const r = await ajan.get('/yonetim/gunluk.csv?yol=sayfalama-testi').buffer(true).parse((res, cb) => { const p = []; res.on('data', (c) => p.push(c)); res.on('end', () => cb(null, Buffer.concat(p))); });
  assert.strictEqual(r.status, 200);
  assert.match(r.headers['content-type'], /text\/csv/);
  assert.match(r.headers['content-disposition'], /attachment; filename="olay-gunlugu-\d{4}-\d{2}-\d{2}\.csv"/);
  const csv = r.body.toString('utf8');
  assert.strictEqual(csv.charCodeAt(0), 0xFEFF, 'BOM');
  const satir = csv.trim().split('\r\n');
  assert.strictEqual(satir[0].replace(/^﻿/, ''), 'Zaman;Olay;Sayfa;Cihaz;Teklif No');
  assert.strictEqual(satir.length, 1 + 45);
  assert.match(satir[1], /^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}:\d{2};E-postaya dokundu;\/sayfalama-testi;Masaüstü;$/);
});

test('P2 saklama süresi: Hesap sayfasına taşındı; onaysız istekte kayıt silinmez, onaylı istekte silinir', async () => {
  const { ajan, jeton } = await yonetici();
  await pool.query(`INSERT INTO olay_kayitlari (tur, yol, cihaz, olusturuldu) VALUES ('arama', '/saklama-testi', 'mobil', now() - interval '100 days'), ('arama', '/saklama-testi', 'mobil', now() - interval '10 days'), ('arama', '/saklama-testi', 'mobil', now())`);
  // Günlük sayfasında artık saklama formu yok; Hesap sayfasında var
  const gunlukSayfa = await ajan.get('/yonetim/gunluk');
  assert.doesNotMatch(gunlukSayfa.text, /name="saklama_gun"/);
  const hesapSayfa = await ajan.get('/yonetim/hesap');
  assert.match(hesapSayfa.text, /action="\/yonetim\/hesap\/saklama"/);
  assert.match(hesapSayfa.text, /name="saklama_gun" value="\d+"/);
  // Hesap'ta e-posta normal harfle (etiket sınıfı olmadan) yazılır ve şifre göster düğmesi var
  assert.doesNotMatch(hesapSayfa.text, new RegExp(`class="etiket">${EPOSTA.replace('.', '\\.')}`));
  assert.match(hesapSayfa.text, new RegExp(`class="y-bas-ek">${EPOSTA.replace('.', '\\.')}`)); // komuta şeridinde
  assert.match(hesapSayfa.text, /data-sifre-goster="mevcut"/);

  // 1. adım (onaysız): silinecek kayıt sayısını gösterir, hiçbir kaydı silmez
  const onaysiz = await ajan.post('/yonetim/hesap/saklama').type('form').send({ _csrf: jeton, saklama_gun: '90' });
  assert.strictEqual(onaysiz.status, 200);
  assert.match(onaysiz.text, /\d+ kayıt silinecek/);
  assert.match(onaysiz.text, /name="onay" value="evet"/);
  assert.deepStrictEqual((await pool.query(`SELECT count(*)::int AS n FROM olay_kayitlari WHERE yol = '/saklama-testi'`)).rows[0], { n: 3 }, 'onaysız istekte kayıt silinmez');

  // 2. adım (onaylı): süreyi kaydeder ve eski kayıtları siler
  const onayli = await ajan.post('/yonetim/hesap/saklama').type('form').send({ _csrf: jeton, saklama_gun: '90', onay: 'evet' });
  assert.strictEqual(onayli.status, 302);
  assert.strictEqual(onayli.headers.location, '/yonetim/hesap');
  assert.strictEqual(await olay.saklamaGun(), 90);
  assert.deepStrictEqual((await pool.query(`SELECT count(*)::int AS n FROM olay_kayitlari WHERE yol = '/saklama-testi'`)).rows[0], { n: 2 }, '100 günlük silindi');

  // 7 güne indirirken de önce onay ister, onaylınca 10 günlüğü siler
  const onaysiz7 = await ajan.post('/yonetim/hesap/saklama').type('form').send({ _csrf: jeton, saklama_gun: '7' });
  assert.strictEqual(onaysiz7.status, 200);
  assert.deepStrictEqual((await pool.query(`SELECT count(*)::int AS n FROM olay_kayitlari WHERE yol = '/saklama-testi'`)).rows[0], { n: 2 });
  await ajan.post('/yonetim/hesap/saklama').type('form').send({ _csrf: jeton, saklama_gun: '7', onay: 'evet' }).expect(302);
  assert.strictEqual(await olay.saklamaGun(), 7);
  assert.deepStrictEqual((await pool.query(`SELECT count(*)::int AS n FROM olay_kayitlari WHERE yol = '/saklama-testi'`)).rows[0], { n: 1 }, '10 günlük de silindi');

  // Sınır değerler
  await ajan.post('/yonetim/hesap/saklama').type('form').send({ _csrf: jeton, saklama_gun: '1', onay: 'evet' }).expect(302);
  assert.strictEqual(await olay.saklamaGun(), 7, 'alt sınır 7');
  await ajan.post('/yonetim/hesap/saklama').type('form').send({ _csrf: jeton, saklama_gun: '99999', onay: 'evet' }).expect(302);
  assert.strictEqual(await olay.saklamaGun(), 730, 'üst sınır 730');
  await ajan.post('/yonetim/hesap/saklama').type('form').send({ _csrf: jeton, saklama_gun: 'abc', onay: 'evet' }).expect(302);
  assert.strictEqual(await olay.saklamaGun(), 90, 'geçersiz değer varsayılana');
  assert.ok((await pool.query(`SELECT 1 FROM islem_kayitlari WHERE tur = 'olay_ayari' AND id > $1`, [ilkIslem])).rowCount >= 1, 'ayar değişimi yönetici işlem günlüğüne yazıldı');
});

test('A pano ve hareketler: panoda levha, takipte, sitede şu an, son işlemler, planlayıcı, 7 gün çubukları (WhatsApp, role=img, one_cikan yok); hareketlerde 7 günlük çubuklar ve sekmeler', async () => {
  const { ajan } = await yonetici();
  const r = await ajan.get('/yonetim');
  assert.strictEqual(r.status, 200);
  for (const parca of ['+ Çalışma ekle', 'id="bekleyen-baslik"', 'id="takipte-baslik"', 'id="sitede-baslik"', 'id="islem-baslik"', 'id="plan-baslik"', 'id="ziyaret-baslik"', 'Vitrini düzenle', '>Ayarla</a>']) {
    assert.ok(r.text.includes(parca), parca);
  }
  assert.doesNotMatch(r.text, /role="img"/, 'role=img kalktı');
  assert.doesNotMatch(r.text, /WhatsApp/, 'WhatsApp satırı kalktı');
  assert.doesNotMatch(r.text, /tanesi ana sayfada|one_cikan/, 'one_cikan sayımı kalktı');
  // A yönü §3.2: ZİYARET · 7 GÜN çubukları panoda (7 çubuk, bugün en sağda); eski özet tablosu yok
  assert.strictEqual((r.text.match(/class="y-cubuk"/g) || []).length, 7);
  assert.doesNotMatch(r.text, /class="y-ozet"/, 'eski özet tablosu yok');
  assert.match(r.text, /href="\/yonetim\/planlayici"/);
  for (const yol of ['/yonetim/vitrin', '/yonetim/gunluk', '/yonetim/planlayici', '/yonetim/islemler']) assert.ok(r.text.includes(`href="${yol}"`), 'bağlantı: ' + yol);

  // Hareketler: 7 günlük sayı satırı ve sekmeler
  const hrk = await ajan.get('/yonetim/gunluk');
  assert.match(hrk.text, /class="y-cubuklar y-yedi-gun"/);
  assert.strictEqual((hrk.text.match(/class="y-cubuk-sayi"/g) || []).length, 7);
  assert.doesNotMatch(hrk.text, /role="img"/);
  const ozet = await olay.ozet();
  assert.ok(ozet.arama.hafta >= ozet.arama.bugun && ozet.arama.bugun >= 0);
  assert.ok(ozet.sayfa.hafta >= ozet.sayfa.bugun);
  assert.strictEqual((await olay.yediGun()).length, 7);
  // /yonetim/islemler (İşlemlerim) ayrı sekme olarak durur
  const isl = await ajan.get('/yonetim/islemler');
  assert.match(isl.text, /aria-current="page">İşlemlerim<\/a>/);
  assert.match(isl.text, /href="\/yonetim\/gunluk">Ziyaretçiler/);
  // planlayıcı sayfası yokken bile menü bağlantısı yönetim 404'üne düşer (kırılmaz)
  assert.ok([200, 404].includes((await ajan.get('/yonetim/planlayici')).status));
});

test('P2 olay etiketleri: "Telefona dokundu", "E-postaya dokundu", "Haritayı açtı"', () => {
  assert.strictEqual(olay.TURLER.arama.etiket, 'Telefona dokundu');
  assert.strictEqual(olay.TURLER.eposta.etiket, 'E-postaya dokundu');
  assert.strictEqual(olay.TURLER.harita.etiket, 'Haritayı açtı');
});

test('günlük: yetkisiz erişim — girişsiz sayfa, CSV ve saklama ayarı reddedilir; CSRF jetonsuz ayar 403', async () => {
  for (const yol of ['/yonetim/gunluk', '/yonetim/gunluk?tur=arama', '/yonetim/gunluk.csv']) {
    const r = await request(app).get(yol);
    assert.strictEqual(r.status, 302, yol);
    assert.strictEqual(r.headers.location, '/yonetim/giris', yol);
  }
  const once = await olay.saklamaGun();
  const post = await request(app).post('/yonetim/hesap/saklama').type('form').send({ saklama_gun: '30', onay: 'evet' });
  assert.ok([302, 403].includes(post.status));
  assert.strictEqual(await olay.saklamaGun(), once);
  const { ajan } = await yonetici();
  assert.strictEqual((await ajan.post('/yonetim/hesap/saklama').type('form').send({ saklama_gun: '30', onay: 'evet' })).status, 403);
  assert.strictEqual(await olay.saklamaGun(), once);
  // POST /olay herkese açıktır ama okuma yolu değildir: günlük sayfasını döndürmez
  assert.notStrictEqual((await request(app).get('/olay')).status, 200);
});

test('olay yardımcıları: cihaz türü, bot ayrımı, yol temizliği', () => {
  assert.strictEqual(olay.cihazTuru(MOBIL), 'mobil');
  assert.strictEqual(olay.cihazTuru('Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari'), 'mobil');
  assert.strictEqual(olay.cihazTuru(MASAUSTU), 'masaustu');
  assert.strictEqual(olay.cihazTuru(undefined), 'masaustu');
  assert.ok(olay.botMu('Googlebot/2.1') && olay.botMu('') && olay.botMu('Lighthouse') && olay.botMu('python-requests/2.31'));
  assert.ok(!olay.botMu(MOBIL) && !olay.botMu(MASAUSTU));
  assert.strictEqual(olay.yolTemizle('/iletisim?a=1#x'), '/iletisim');
  assert.strictEqual(olay.yolTemizle('/calismalar/12/'), '/calismalar/12');
  assert.strictEqual(olay.yolTemizle('/'), '/');
  assert.strictEqual(olay.yolTemizle('/planla'), '/planla');
  for (const k of ['/yonetim', '/x', '/calismalar/abc', '', null, undefined, 5, '//a.b', 'iletisim']) assert.strictEqual(olay.yolTemizle(k), null, String(k));
});

test('[inceleme] sayaç: var olmayan çalışma yolu (/calismalar/<rastgele no>) sayılmaz, tablo şişirilemez', async () => {
  const yol = '/calismalar/987654321';
  await pool.query('DELETE FROM gunluk_sayac WHERE yol = $1', [yol]);
  assert.strictEqual(await olay.sayfaSay(yol), false);
  await olayGonder({ tur: 'sayfa', yol });
  await bekle(150);
  assert.strictEqual((await pool.query('SELECT count(*)::int AS n FROM gunluk_sayac WHERE yol = $1', [yol])).rows[0].n, 0);
  assert.strictEqual(await olay.sayfaSay('/iletisim'), true, 'sabit yollar sayılmaya devam eder');
  await pool.query(`UPDATE gunluk_sayac SET sayi = sayi - 1 WHERE yol = '/iletisim' AND gun = ${BUGUN_SQL}`);
  await pool.query(`DELETE FROM gunluk_sayac WHERE yol = '/iletisim' AND sayi <= 0`);
});
