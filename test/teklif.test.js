// Teklif iste sayfası (üç adımlı form): alan altındaki tam cümleler, korunan değerler, açılacak adım,
// etkinlik döşemeleri, canlı özet ve tarayıcıdaki doğrulamanın sunucuyla aynı cümleleri / kuralları kullanması.
// Tarayıcı davranışı (odak, kaydırma, adımlar) burada sınanmaz; sınanan: sunucunun verdiği HTML ve statik dosyalar.
require('dotenv').config();
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const request = require('supertest');
const app = require('../app');
const pool = require('../db/pool');
const { ETKINLIK_TURLERI, TELEFON_DESENI } = require('../validators');

const ETIKET = 'TEST-teklif-' + Date.now();
const oku = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
// Her gönderim ayrı istemci adresinden: hız sınırı sayacı testler arasında taşmasın
let ip = 0;
const gonder = (form, adres) => request(app).post('/teklif').set('X-Forwarded-For', adres || `198.18.7.${++ip}`).type('form').send(form);
const yarin = () => new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
const gecerli = (ek = {}) => ({
  ad_soyad: ETIKET + ' Kişi', telefon: '0555 000 00 00', eposta: 'ornek@example.com', etkinlik_turu: 'Fuar standı',
  sehir: 'Ankara', tarih: yarin(), gun_sayisi: '2', kvkk: 'on', ...ek,
});

after(async () => {
  await pool.query('DELETE FROM teklifler WHERE ad_soyad LIKE $1', [ETIKET + '%']);
  await pool.end();
});

// Altında hata cümlesi olan alanlar, form sırasıyla
const hataliAdlar = (html) => [...html.matchAll(/<p class="alan-hata" id="([a-z_]+)-hata" aria-live="polite">/g)].map((m) => m[1]);
// Üstte özet kutusu yok (kutu, sayı cümlesi ve alanlara bağlantılar)
const OZET_IZI = /hata-ozet|data-hata-|alan düzeltilmeli|href="#alan-/;
// Alanın kabı: data-alan'dan başlayıp sonraki alana / adıma / düğme çubuğuna kadar
const kap = (html, ad) => {
  const m = html.match(new RegExp(`id="alan-${ad}" data-alan="${ad}"[\\s\\S]*?(?=data-alan="|</fieldset>)`));
  assert.ok(m, ad + ' alan kabı');
  return m[0];
};
const nitelik = (html, ad, n) => {
  const m = html.match(new RegExp(`data-alan="${ad}"[^>]*? ${n}="([^"]*)"`));
  assert.ok(m, `${ad} ${n}`);
  return m[1];
};

test('sayfa: üç adım, altı etkinlik döşemesi (radyo), adım bağlantıları; JS yokken tek form', async () => {
  const r = await request(app).get('/teklif').expect(200);
  assert.deepStrictEqual([...r.text.matchAll(/<fieldset class="tkf-adim" id="([a-z-]+)" data-adim="(\d)"/g)].map((m) => m[1] + m[2]),
    ['adim-etkinlik0', 'adim-olcu1', 'adim-iletisim2']);
  assert.deepStrictEqual([...r.text.matchAll(/<input type="radio" id="etkinlik_turu[-\d]*" name="etkinlik_turu" value="([^"]+)"/g)].map((m) => m[1]), ETKINLIK_TURLERI);
  assert.doesNotMatch(r.text, /<select/);
  for (const id of ['adim-etkinlik', 'adim-olcu', 'adim-iletisim']) assert.match(r.text, new RegExp(`href="#${id}" data-adim-git`), id);
  // Sunucu HTML'i JS'siz çalışır: tek form, tek gönderme düğmesi, adım düğmeleri gizli, tarayıcı doğrulaması açık
  assert.strictEqual((r.text.match(/<form[^>]*action="\/teklif"/g) || []).length, 1);
  assert.strictEqual((r.text.match(/type="submit"/g) || []).length, 1);
  assert.match(r.text, /class="btn btn-2 tkf-geri" hidden/);
  assert.match(r.text, /class="btn btn-1 tkf-ileri" hidden/);
  assert.doesNotMatch(r.text, /novalidate/);
  // İlk açılışta hata yok; ilk adım açık
  assert.doesNotMatch(r.text, OZET_IZI);
  assert.deepStrictEqual(hataliAdlar(r.text), []);
  assert.match(r.text, /data-teklif data-ilk-adim="0">/);
  // Stil ve betik dosyadan (CSP); satır içi betik yok
  assert.match(r.text, /<link rel="stylesheet" href="\/css\/teklif\.css\?v=[0-9a-f]{10}">/);
  assert.match(r.text, /<script src="\/js\/teklif\.js\?v=[0-9a-f]{10}"><\/script>/);
  assert.doesNotMatch(r.text, /<script(?![^>]*src=)(?![^>]*ld\+json)[^>]*>/);
});

test('döşeme fotoğrafları gerçek işlerden: kayıt varsa küçük görsel ve künye, yoksa yazılı döşeme', async () => {
  const r = await request(app).get('/teklif');
  const dosemeler = [...r.text.matchAll(/<label class="tkf-tur( tkf-tur-yazili)?"([^>]*)>\s*<input[^>]*value="([^"]+)"/g)];
  assert.strictEqual(dosemeler.length, ETKINLIK_TURLERI.length);
  for (const [, yazili, nit, tur] of dosemeler) {
    if (yazili) { assert.doesNotMatch(nit, /data-foto/, tur); continue; }
    const id = nit.match(/data-foto="\/gorsel\/(\d+)\?boy=kucuk/)[1];
    const p = (await pool.query('SELECT musteri, etkinlik FROM projeler WHERE id = $1 AND gorsel IS NOT NULL', [id])).rows[0];
    assert.ok(p, tur + ' fotoğrafı veritabanında');
    assert.ok(nit.includes(`data-kunye="${[p.musteri, p.etkinlik].filter(Boolean).join(', ')}"`), tur + ' künye işin kendi adı');
  }
  // Uyan işi olmayan türlere fotoğraf konmaz
  for (const tur of ['Düğün / özel gün', 'Diğer']) assert.ok(dosemeler.find((d) => d[3] === tur)[1], tur + ' yazılı döşeme');
  // Fotoğrafsız döşemede düz renk üstüne iri yazı yerine truss çizimi
  assert.strictEqual((r.text.match(/<span class="tkf-tur-gorsel tk-cizim" aria-hidden="true"><svg /g) || []).length, 2);
  assert.doesNotMatch(r.text, /tkf-tur-iri/);
});

test('ön doldurma: döşeme seçili gelir, canlı özet sunucuda dolu', async () => {
  const r = await request(app).get('/teklif?etkinlik_turu=' + encodeURIComponent('Konser / sahne') + '&sehir=Mersin&tarih=2030-05-01&metretul=120');
  assert.match(r.text, /value="Konser \/ sahne" checked required/);
  assert.strictEqual((r.text.match(/name="etkinlik_turu" value="[^"]+" checked/g) || []).length, 1);
  const ozet = Object.fromEntries([...r.text.matchAll(/<dd data-ozet="([a-z]+)"[^>]*>([^<]*)<\/dd>/g)].map((m) => [m[1], m[2]]));
  assert.deepStrictEqual(ozet, { etkinlik: 'Konser / sahne', sehir: 'Mersin', tarih: '1 Mayıs 2030', sure: '1 gün', metretul: '120 metretül', kurulum: 'İstiyorum', iletisim: '—' });
  // Özet kutunun gerçek durumunu gösterir: ilk açılışta işaretli → "İstiyorum"; hata sonrası gönderilen seçim yazılır
  assert.match(r.text, /name="kurulum" value="on" checked/);
  const hatali = await gonder({ sehir: 'İzmir', kurulum: 'on' });
  assert.match(hatali.text, /<dd data-ozet="kurulum">İstiyorum<\/dd>/);
  const istemiyor = await gonder({ sehir: 'İzmir' });
  assert.match(istemiyor.text, /<dd data-ozet="kurulum">İstemiyorum<\/dd>/);
});

test('422: üstte özet kutusu yok; her hatalı alanın altında alana bağlı tam cümle', async () => {
  const r = await gonder({ sehir: 'İzmir', telefon: '123' });
  assert.strictEqual(r.status, 422);
  const adlar = hataliAdlar(r.text);
  assert.deepStrictEqual(adlar, ['etkinlik_turu', 'tarih', 'ad_soyad', 'telefon', 'eposta', 'kvkk']);
  assert.doesNotMatch(r.text, OZET_IZI);
  for (const ad of adlar) {
    const k = kap(r.text, ad);
    assert.match(k, new RegExp(`<p class="alan-hata" id="${ad}-hata" aria-live="polite">[^<]+\\.</p>`), ad + ' tam cümle');
    assert.match(k, new RegExp(`aria-invalid="true"[^>]*aria-describedby="${ad}-hata"`), ad);
    assert.ok(k.indexOf(`id="${ad}"`) < k.indexOf(`id="${ad}-hata"`), ad + ' cümle alanın altında');
  }
  assert.doesNotMatch(r.text, /id="sehir-hata"/);
  assert.match(r.text, /name="sehir" value="İzmir"/);
  assert.match(r.text, /name="telefon" value="123"/);
  assert.match(r.text, /data-ilk-adim="0" data-hatali-gonderim/);
});

test('422: girilen değerlerin hepsi korunur; açılacak adım ilk hatalı alanın adımı', async () => {
  const form = gecerli({ etkinlik_turu: 'Lansman / tanıtım', metretul: '64', kurulum: 'on', mesaj: 'İki satır\nikinci', firma: 'Örnek AŞ', eposta: 'yanlis' });
  const r = await gonder(form);
  assert.strictEqual(r.status, 422);
  assert.match(r.text, /data-ilk-adim="2"/);
  assert.deepStrictEqual(hataliAdlar(r.text), ['eposta']);
  assert.match(r.text, /value="Lansman \/ tanıtım" checked/);
  for (const ad of ['sehir', 'tarih', 'gun_sayisi', 'metretul', 'firma', 'telefon', 'eposta']) assert.match(r.text, new RegExp(`name="${ad}"[^>]*value="${form[ad]}"`), ad);
  assert.match(r.text, /name="ad_soyad" value="/);
  assert.match(r.text, />İki satır\nikinci<\/textarea>/);
  assert.match(r.text, /name="kurulum" value="on" checked/);
  assert.match(r.text, /name="kvkk" value="on" required checked/);

  const olcu = await gonder(gecerli({ metretul: '99999' }));
  assert.match(olcu.text, /data-ilk-adim="1"/);
  assert.deepStrictEqual(hataliAdlar(olcu.text), ['metretul']);
});

test('tarayıcıdaki doğrulama cümleleri sunucununkiyle aynı; telefon kuralı sunucudan gelir', async () => {
  const sayfa = (await request(app).get('/teklif')).text;
  const bozuk = {
    etkinlik_turu: 'Yok', sehir: 'A', tarih: 'dün', gun_sayisi: '99', metretul: '0', mesaj: 'a'.repeat(2001),
    ad_soyad: 'A', firma: 'f'.repeat(101), telefon: '123', eposta: 'x', kvkk: '',
  };
  const r = await gonder(bozuk);
  assert.strictEqual(r.status, 422);
  for (const ad of Object.keys(bozuk)) {
    const sunucu = r.text.match(new RegExp(`id="${ad}-hata" aria-live="polite">([^<]+)</p>`));
    assert.ok(sunucu, ad + ' sunucu hatası');
    assert.strictEqual(nitelik(sayfa, ad, 'data-mesaj'), sunucu[1], ad);
  }
  const gecmis = await gonder(gecerli({ tarih: '2000-01-01' }));
  assert.strictEqual(nitelik(sayfa, 'tarih', 'data-mesaj-gecmis'), gecmis.text.match(/id="tarih-hata" aria-live="polite">([^<]+)</)[1]);
  assert.strictEqual(sayfa.match(/data-kural="([^"]+)"/)[1].replace(/&#34;/g, '"'), TELEFON_DESENI.source);
});

test('429: uyarı cümlesi tam, telefon bağlantılı; son adım açılır, değerler durur', async () => {
  const adres = '198.18.9.9';
  for (let i = 0; i < 5; i++) assert.strictEqual((await gonder(gecerli(), adres)).status, 302);
  const r = await gonder(gecerli({ sehir: 'Konya' }), adres);
  assert.strictEqual(r.status, 429);
  assert.match(r.text, /data-ilk-adim="2" data-hatali-gonderim/);
  assert.match(r.text, /<p class="alan-hata genel-hata" id="genel-hata" role="alert" tabindex="-1"><span>Çok fazla teklif gönderildi\. Yaklaşık \d+ dakika sonra[^<]+<a class="satir-tel" href="tel:[+\d]+">/);
  assert.match(r.text, /name="sehir" value="Konya"/);
  assert.match(r.text, /value="Fuar standı" checked/);
});

test('örnek iş kartı hata sonrası da durur (gizli ref_id)', async () => {
  const p = (await pool.query('SELECT id, musteri FROM projeler WHERE gorsel IS NOT NULL ORDER BY id LIMIT 1')).rows[0];
  const ilk = await request(app).get('/teklif?ref=' + p.id);
  assert.match(ilk.text, new RegExp(`name="ref_id" value="${p.id}"`));
  const r = await gonder(gecerli({ eposta: 'x', ref_id: String(p.id) }));
  assert.strictEqual(r.status, 422);
  assert.match(r.text, /class="beyaz-kart tk-kart tk-ust tk-is"/);
  assert.match(r.text, new RegExp(`href="/calismalar/${p.id}"`));
  // geçersiz kimlik sessizce yok sayılır
  const bos = await gonder(gecerli({ eposta: 'x', ref_id: "1' OR 1=1" }));
  assert.strictEqual(bos.status, 422);
  assert.doesNotMatch(bos.text, /tk-is/);
});

test('hata cümleleri kırpılmaz; tarayıcı balonu JS ile kapatılır; teklif stilleri teklif.css\'te', () => {
  const css = oku('public', 'css', 'teklif.css');
  const site = oku('public', 'css', 'site.css');
  const kurallar = (site + css).match(/[^{}]*(?:alan-hata|genel-hata)[^{}]*\{[^}]*\}/g).filter((k) => !k.includes('::before')); // ::before uyarı simgesi
  assert.ok(kurallar.length >= 5);
  for (const kural of kurallar) assert.doesNotMatch(kural, /text-overflow|line-clamp|white-space:\s*nowrap|(?<![-\w])(?:max-)?height:\s*\d|overflow:\s*hidden/, kural.trim());
  assert.match(oku('public', 'js', 'teklif.js'), /form\.noValidate = true/);
  assert.doesNotMatch(site, /\.teklif-|\.fs-no|\.yan-tel|\.tesekkur-ozet|\.genel-hata/);
});

// Yönlendirme başlıkları gelir gelmez (gövde beklenmeden) istenen teşekkür sayfasında özet hazır olmalı: tarayıcı böyle davranır
test('gönderim: yönlendirme geldiğinde özet oturuma yazılmıştır', async () => {
  const sunucu = app.listen(0);
  try {
    const taban = `http://127.0.0.1:${sunucu.address().port}`;
    for (let i = 0; i < 4; i++) {
      const r = await fetch(taban + '/teklif', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': `198.18.11.${i + 1}` }, body: new URLSearchParams(gecerli()) });
      assert.strictEqual(r.status, 302);
      const t = await fetch(taban + r.headers.get('location'), { headers: { cookie: r.headers.get('set-cookie').split(';')[0] } });
      assert.match(await t.text(), /<dt>Şehir<\/dt><dd>Ankara<\/dd>/, 'deneme ' + i);
      await r.arrayBuffer();
    }
  } finally {
    sunucu.closeAllConnections();
    sunucu.close();
  }
});

test('teşekkür sayfası: özet, seçilen türden gerçek bir iş, taslağı silen betik; özet bir kez', async () => {
  const ajan = request.agent(app);
  await ajan.post('/teklif').set('X-Forwarded-For', '198.18.9.10').type('form').send(gecerli()).expect(302);
  const t = await ajan.get('/teklif/tesekkurler').expect(200);
  assert.match(t.text, /data-tesekkur/);
  assert.match(t.text, /<script src="\/js\/teklif\.js\?v=[0-9a-f]{10}" defer><\/script>/);
  assert.match(t.text, /<dt>Etkinlik<\/dt><dd>Fuar standı<\/dd>/);
  assert.match(t.text, /<figcaption>İşlerimizden: [^<]+<\/figcaption>/);
  assert.ok(!t.text.includes(ETIKET) && !t.text.includes('ornek@example.com'), 'kişisel veri yok');
  const yine = await ajan.get('/teklif/tesekkurler').expect(200);
  assert.doesNotMatch(yine.text, /tesekkur-ozet|figcaption/);
});
