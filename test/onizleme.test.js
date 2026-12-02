// Yönetim canlı önizlemesi (routes/yonetim-onizleme.js): yetki, CSRF, veritabanına yazmama, kesitin vitrin.sec / açılış yuvalarıyla aynı
// çalışmaları göstermesi, betiksiz kabuk, yer tutucu fotoğraf. Mimari: docs/yonetim-elestiri/tasarim-yonu-son.md §3. Sahibi P1.
// Çalıştırma: npm test   (yerel veritabanı çalışıyor ve göçler uygulanmış olmalı)
require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const pool = require('../db/pool');
const vitrin = require('../lib/vitrin');
const { app, girisYap, geciciYonetici } = require('./yardimci/yonetim');

let yonetici, ajan, jeton;

before(async () => {
  yonetici = await geciciYonetici(pool, 'TEST-onizleme-' + Date.now());
  ({ ajan, jeton } = await girisYap(yonetici.eposta, yonetici.sifre));
});

after(async () => {
  await yonetici.sil();
  await pool.end();
});

const gonder = (yol, alanlar, { csrf = true } = {}) => {
  const govde = new URLSearchParams(csrf ? { _csrf: jeton } : {});
  for (const [k, v] of Object.entries(alanlar)) for (const x of [].concat(v)) govde.append(k, String(x));
  return ajan.post(yol).type('form').set('Accept', 'application/json').send(govde.toString());
};

test('önizleme: oturumsuz istek girişe yönlenir; CSRF jetonsuz POST 403', async () => {
  for (const yol of ['/yonetim/onizleme/kabuk/hero', '/yonetim/onizleme/kabuk/calisma?id=1', '/yonetim/onizleme/kabuk/plan']) {
    const r = await request(app).get(yol);
    assert.strictEqual(r.status, 302, yol);
    assert.strictEqual(r.headers.location, '/yonetim/giris', yol);
  }
  const oturumsuz = await request(app).post('/yonetim/onizleme/vitrin').type('form').send('liste=hero&mod=yeni');
  assert.ok([302, 403].includes(oturumsuz.status), 'oturumsuz POST reddedilir');
  assert.strictEqual((await gonder('/yonetim/onizleme/vitrin', { liste: 'hero', mod: 'yeni' }, { csrf: false })).status, 403);
  assert.strictEqual((await gonder('/yonetim/onizleme/calisma', { musteri: 'Örnek', tur: 'fuar' }, { csrf: false })).status, 403);
});

test('önizleme: dönen idler vitrin.sec sonucuyla aynı; kaydedilmemiş ayar kesite yansır', async () => {
  const beklenen = (await vitrin.sec(vitrin.temizle('serit', { mod: 'yeni', sinir: '4' }))).map((x) => x.id);
  assert.ok(beklenen.length > 1, 'yerel veritabanında fotoğraflı çalışma var');
  const ters = [...beklenen].reverse();

  // Açılış: formdaki yuvalar kesite yansır (boş yuva hazır fotoğraf); film şeridinde her zaman 5 sahne
  const odaklar = Object.fromEntries(vitrin.YUVALAR.map((y) => ['odak_' + y.k, y.x]));
  const r = await gonder('/yonetim/onizleme/vitrin', { liste: 'hero', ...odaklar, yuva_etkinlik: ters[0], yuva_fuar: ters[1] });
  assert.strictEqual(r.status, 200);
  assert.match(r.headers['content-type'], /json/);
  assert.deepStrictEqual(r.body.idler, [ters[1], ters[0]], 'dolu yuvalar, yuva sırasıyla');
  assert.match(r.body.html, /class="hero z-murekkep"/, 'sitenin gerçek açılış parçası');
  assert.match(r.body.html, new RegExp(`class="aktif" src="/gorsel/${ters[0]}\\?v=\\d+"`));
  assert.ok(r.body.html.includes('data-src="/img/hero/akmina.webp"'), 'boş yuva hazır fotoğrafla');
  assert.deepStrictEqual(r.body.kareler.map((k) => [k.sahne, k.id]),
    [['fuar', ters[1]], ['stand', ''], ['toplanti', ''], ['tanitim', ''], ['etkinlik', ters[0]]]);
  assert.doesNotMatch(r.body.html, /<script/i);

  // "Kendim seçerim": gönderilen sıra aynen gelir
  const elle = await gonder('/yonetim/onizleme/vitrin', { liste: 'serit', mod: 'elle', sinir: '6', secili: ters });
  assert.deepStrictEqual(elle.body.idler, ters);
  assert.deepStrictEqual(elle.body.kareler.map((k) => k.id), ters, 'film şeridi kareleri aynı sırada');

  // Hakkımızda ve şerit
  const hk = { liste: 'hakkimizda', mod: 'yeni', sinir: '3' };
  const h = await gonder('/yonetim/onizleme/vitrin', hk);
  assert.deepStrictEqual(h.body.idler, (await vitrin.sec(vitrin.temizle('hakkimizda', hk))).map((x) => x.id));
  assert.match(h.body.html, /data-gosteri/);
  assert.doesNotMatch(h.body.html, /<script/i, 'gösteri parçası önizlemede betiksiz');
  const s = await gonder('/yonetim/onizleme/vitrin', { liste: 'serit', mod: 'elle', sinir: '12', secili: ters.slice(0, 2) });
  assert.deepStrictEqual(s.body.idler, ters.slice(0, 2));
  assert.match(s.body.html, /id="son-baslik"/);
  // Boş liste: bölüm sitede basılmaz → kesit boş
  const bos = await gonder('/yonetim/onizleme/vitrin', { liste: 'musteriler', mod: 'elle', sinir: '8' });
  assert.deepStrictEqual(bos.body.idler, []);
  assert.strictEqual(bos.body.html.trim(), '');
  // Bilinmeyen liste: 404
  assert.strictEqual((await gonder('/yonetim/onizleme/vitrin', { liste: 'uydurma', mod: 'yeni' })).status, 404);
});

test('önizleme: POST veritabanına yazmaz (vitrin_listeleri, projeler, olay_kayitlari) ve ziyaret saymaz', async () => {
  const vitrinOnce = (await pool.query('SELECT * FROM vitrin_listeleri ORDER BY ad')).rows;
  const ilkOlay = (await pool.query('SELECT coalesce(max(id), 0)::int AS n FROM olay_kayitlari')).rows[0].n;
  const ornek = (await vitrin.sec(vitrin.temizle('serit', { mod: 'yeni', sinir: 6 }))).map((x) => x.id);
  const yuvaAlanlari = { yuva_fuar: ornek[0], odak_fuar: 20 };
  const yuvaOnce = (await pool.query('SELECT * FROM vitrin_ayarlari WHERE anahtar = $1', [vitrin.YUVA_ANAHTARI])).rows;
  const projeDurumu = async () => (await pool.query('SELECT id, musteri, guncelleme FROM projeler WHERE id = ANY($1) ORDER BY id', [ornek])).rows;
  const projeOnce = await projeDurumu();
  const sayacOnce = (await pool.query(`SELECT coalesce(sum(sayi), 0)::int AS n FROM gunluk_sayac WHERE yol LIKE '/yonetim%'`)).rows[0].n;

  for (const liste of vitrin.ADLAR) await gonder('/yonetim/onizleme/vitrin', { liste, mod: 'elle', sinir: '6', secili: ornek, ...yuvaAlanlari });
  await gonder('/yonetim/onizleme/calisma', { id: ornek[0], musteri: 'Örnek Kişi', etkinlik: 'Deneme', sehir: 'İzmir', yil: '2024', tur: 'fuar' });
  await ajan.get('/yonetim/onizleme/kabuk/hero');

  assert.deepStrictEqual((await pool.query('SELECT * FROM vitrin_listeleri ORDER BY ad')).rows, vitrinOnce, 'vitrin_listeleri değişmedi');
  assert.deepStrictEqual((await pool.query('SELECT * FROM vitrin_ayarlari WHERE anahtar = $1', [vitrin.YUVA_ANAHTARI])).rows, yuvaOnce, 'açılış yuvaları değişmedi');
  assert.deepStrictEqual(await projeDurumu(), projeOnce, 'projeler değişmedi');
  const yeniOlay = (await pool.query(`SELECT count(*)::int AS n FROM olay_kayitlari WHERE id > $1 AND yol LIKE '/yonetim%'`, [ilkOlay])).rows[0].n;
  assert.strictEqual(yeniOlay, 0, 'olay_kayitlari\'na önizleme kaydı düşmedi');
  assert.strictEqual((await pool.query(`SELECT coalesce(sum(sayi), 0)::int AS n FROM gunluk_sayac WHERE yol LIKE '/yonetim%'`)).rows[0].n, sayacOnce, 'ziyaret sayılmadı');
});

test('önizleme kabuğu: betik yok, class="js", tema panelden, no-store; bilinmeyen kesit 404', async () => {
  const r = await ajan.get('/yonetim/onizleme/kabuk/hero?genislik=390&tema=koyu');
  assert.strictEqual(r.status, 200);
  assert.doesNotMatch(r.text, /<script/i, 'kabukta betik yok');
  assert.match(r.text, /<html lang="tr" class="js" data-tema="koyu">/);
  assert.match(r.text, /<div class="y-kesit" data-kesit="hero" inert>/);
  assert.match(r.text, /\/css\/y-onizleme\.css/);
  assert.match(r.headers['cache-control'], /no-store/);
  assert.match(r.headers['x-frame-options'] || '', /SAMEORIGIN/i, 'yalnız aynı kaynaktan çerçevelenir');
  assert.match(r.headers['content-security-policy'], /frame-src 'self'/, 'panel aynı kaynaklı iframe açabilir');
  // Tema değeri doğrulanır
  assert.match((await ajan.get('/yonetim/onizleme/kabuk/hero?tema=<x>')).text, /data-tema="acik"/);
  for (const kesit of ['serit', 'musteriler', 'hakkimizda', 'calisma', 'plan']) {
    const k = await ajan.get('/yonetim/onizleme/kabuk/' + kesit);
    assert.strictEqual(k.status, 200, kesit);
    assert.doesNotMatch(k.text, /<script/i, kesit + ': betik yok');
  }
  // Planlayıcı kesiti: 2B çizim ve plan özeti alanları (tarayıcı PlanlaHesap.ozetYaz ile günceller)
  const plan = (await ajan.get('/yonetim/onizleme/kabuk/plan')).text;
  assert.match(plan, /data-cizim><svg class="pl-cizim"/);
  assert.match(plan, /data-h="ozet"/);
  assert.match(plan, /data-h="stok-kutu"[^>]*data-gizlenebilir/, 'stok kutusu önizlemede hep basılır (kaydedilmemiş stok görünsün)');
  assert.match(plan, /\/css\/planla\.css/);
  assert.strictEqual((await ajan.get('/yonetim/onizleme/kabuk/uydurma')).status, 404);
});

test('önizleme: yer tutucu SVG geçerli XML (yorumda çift tire yok; yoksa tarayıcı çizmez)', async () => {
  const r = await request(app).get('/img/onizleme-bos.svg').buffer(true);
  assert.strictEqual(r.status, 200);
  const svg = Buffer.from(r.body).toString('utf8');
  const yorumlar = [...svg.matchAll(/<!--([\s\S]*?)-->/g)];
  for (const [, ic] of yorumlar) assert.doesNotMatch(ic, /--|-$/);
});

test('önizleme: çalışma kesiti — fotoğrafsız çalışmada yer tutucu, kayıtlı çalışmada kendi fotoğrafı; künye kuralı sitedeki', async () => {
  const r = await gonder('/yonetim/onizleme/calisma', { musteri: 'Örnek Kişi', etkinlik: 'İzmir', sehir: 'İzmir', yil: '2024', tur: 'kurumsal', aciklama: 'Açıklama <b>kaçış</b>' });
  assert.strictEqual(r.status, 200);
  assert.ok(r.body.html.includes('/img/onizleme-bos.svg'), 'yer tutucu fotoğraf');
  assert.match(r.body.html, /class="kart"/, 'sitenin kartı');
  assert.match(r.body.html, /<h1>Örnek Kişi<\/h1>/, 'çalışma sayfasının üstü');
  assert.doesNotMatch(r.body.html, /<dt>Etkinlik<\/dt>/, 'etkinlik şehirle aynıysa künyede yinelenmez (sitedeki kural)');
  assert.match(r.body.html, /<dt>Tür<\/dt><dd>Kurumsal<\/dd>/);
  assert.match(r.body.html, /Açıklama &lt;b&gt;kaçış&lt;\/b&gt;/, 'kaçış');
  // Geçersiz alan (yıl) kayıtla aynı kurallarla düşer, kesit yine çizilir
  const gecersiz = await gonder('/yonetim/onizleme/calisma', { musteri: 'Ö', yil: '1800', tur: 'uydurma' });
  assert.strictEqual(gecersiz.status, 200);
  assert.match(gecersiz.body.html, /Müşteri adı/);
  assert.doesNotMatch(gecersiz.body.html, /1800/);
  // Kayıtlı çalışma: kendi fotoğrafı
  const { rows } = await pool.query('SELECT id FROM projeler WHERE gorsel IS NOT NULL ORDER BY id LIMIT 1');
  if (rows[0]) {
    const k = await gonder('/yonetim/onizleme/calisma', { id: rows[0].id, musteri: 'Örnek Kişi', tur: 'fuar' });
    assert.ok(k.body.html.includes(`/gorsel/${rows[0].id}?boy=kucuk`), 'kayıtlı fotoğraf');
    assert.ok(!k.body.html.includes('/img/onizleme-bos.svg'));
  }
  const kabuk = (await ajan.get('/yonetim/onizleme/kabuk/calisma')).text;
  assert.ok(kabuk.includes('/img/onizleme-bos.svg'), 'kabukta numarasız çalışma yer tutucuyla');
});
