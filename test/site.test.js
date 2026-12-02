// Ziyaretçi sitesi ("yön tabelası" tasarımı, v6 olarak geliştirildi) duman testleri:
// sayfalar, eski adres yönlendirmeleri, ön doldurma, form doğrulama ve gönderim.
require('dotenv').config();
// Testler istemciyi CF-Connecting-IP ile ayırır; başlığa güven varsayılan kapalı (lib/istemci-ip.js), bu dosyada açılır
process.env.CF_IP_GUVEN = 'true';
const { test, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const app = require('../app');
const pool = require('../db/pool');
const vitrin = require('../lib/vitrin');
const istemciIp = require('../lib/istemci-ip');

const ETIKET = 'TEST-site-' + Date.now();

// Vitrin ayarına bağlı testler yerel veritabanı durumundan bağımsız çalışır: kendi ayarını kurup sonunda eski hâlini geri yazar
async function vitrinle(adlar, kur, fn) {
  const yedek = (await pool.query('SELECT * FROM vitrin_listeleri WHERE ad = ANY($1)', [adlar])).rows;
  try {
    await kur();
    return await fn();
  } finally {
    await pool.query('DELETE FROM vitrin_listeleri WHERE ad = ANY($1)', [adlar]);
    for (const r of yedek) {
      await pool.query(
        'INSERT INTO vitrin_listeleri (ad, mod, sinir, secili, sabit, tekil, guncelleme) VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [r.ad, r.mod, r.sinir, r.secili, r.sabit, r.tekil, r.guncelleme]
      );
    }
  }
}

// Açılış yuvaları boşken (hazır fotoğraflar) çalıştırır; yönetimden yapılan seçim sonra geri yazılır
async function bosYuvalarla(fn) {
  const yedek = (await pool.query('DELETE FROM vitrin_ayarlari WHERE anahtar = $1 RETURNING *', [vitrin.YUVA_ANAHTARI])).rows[0];
  try { return await fn(); } finally {
    if (yedek) await pool.query('INSERT INTO vitrin_ayarlari (anahtar, deger, guncelleme) VALUES ($1, $2, $3)', [yedek.anahtar, yedek.deger, yedek.guncelleme]);
  }
}

after(async () => {
  await pool.query('DELETE FROM teklifler WHERE ad_soyad LIKE $1', [ETIKET + '%']);
  await pool.end();
});

function yarin() { return new Date(Date.now() + 86400000).toISOString().slice(0, 10); }
async function birProje() { return (await pool.query('SELECT id, musteri, etkinlik FROM projeler ORDER BY id LIMIT 1')).rows[0]; }

test('site: tüm sayfalar açılıyor, bilinmeyen sayfa 404', async () => {
  const p = await birProje();
  for (const yol of ['/', '/calismalar', '/calismalar?gorunum=liste', '/calismalar?tur=fuar&sayfa=2',
    '/calismalar/' + p.id, '/hakkimizda', '/iletisim', '/teklif', '/teklif/tesekkurler']) {
    const r = await request(app).get(yol);
    assert.strictEqual(r.status, 200, yol);
    assert.strictEqual((r.text.match(/<h1[\s>]/g) || []).length, 1, yol + ' tek h1');
  }
  const y = await request(app).get('/yok');
  assert.strictEqual(y.status, 404);
  assert.match(y.text, /Bu sayfayı bulamadık\./);
});

test('site: sayfalarda eski sürüm öneki (/v2 … /v6) yok', async () => {
  const p = await birProje();
  for (const yol of ['/', '/calismalar', '/calismalar/' + p.id, '/hakkimizda', '/iletisim', '/teklif', '/teklif/tesekkurler', '/yok']) {
    const r = await request(app).get(yol);
    assert.doesNotMatch(r.text, /\/v[2-6](?=[/"?#])/, yol);
  }
});

test('site: eski sürüm adresleri kalıcı olarak öneksiz adrese yönlenir', async () => {
  const beklenen = {
    '/v6/calismalar?x=1': '/calismalar?x=1',
    '/v6/teklif': '/teklif',
    '/v6': '/',
    '/v6?tur=fuar': '/?tur=fuar',
    '/v3': '/',
    '/v2/hakkimizda': '/hakkimizda',
    '/v6//baska-site.example': '/baska-site.example', // başka siteye açık yönlendirme olmasın
    '/ornek-calismalar': '/calismalar',
    '/ornek-calismalar/page/2/': '/calismalar',
    '/hakkimizda.html': '/hakkimizda', // eski sitenin .html adresleri
    '/iletisim.html': '/iletisim',
    '/index.html': '/',
  };
  for (const [eski, yeni] of Object.entries(beklenen)) {
    const r = await request(app).get(eski);
    assert.strictEqual(r.status, 301, eski);
    assert.strictEqual(r.headers.location, yeni, eski);
  }
  assert.strictEqual((await request(app).get('/v7')).status, 404); // yalnız v2–v6
  assert.strictEqual((await request(app).get('/v6x')).status, 404);
});

test('site: ana sayfada Teklif iste ve telefon açılışta, hero altında mini form bandı yok (form düğmenin içinde açılır), hesaplayıcı yok', async () => {
  const r = await request(app).get('/');
  const hero = r.text.match(/<section class="hero [\s\S]*?<\/section>/)[0];
  assert.match(hero, /<a class="btn btn-1 hero-teklif-ac" href="\/teklif" data-hero-teklif>Teklif iste<\/a>/);
  assert.match(hero, /<p class="hero-ara">ya da arayın: <a href="tel:\+902122229695">\+90 212 222 96 95<\/a><\/p>/);
  assert.doesNotMatch(r.text, /id="hesapla"|#hesapla/);
  assert.doesNotMatch(r.text, /mini-bant|mini-form|Teklife devam et/, 'hero altındaki mini form bandı kalktı');
  assert.match(r.text, /<section class="hero [\s\S]*?<\/section>\s*<section class="levha/, 'hero\'dan sonra doğrudan içerik');
  // /teklif sorgu parametrelerini yine ön doldurur (dış bağlantılar)
  const t = await request(app).get('/teklif').query({ etkinlik_turu: 'Fuar standı', tarih: '2031-05-15', sehir: 'Ankara' });
  assert.strictEqual(t.status, 200);
  assert.match(t.text, /value="Fuar standı"[^>]*checked|<option[^>]*selected[^>]*>Fuar standı/);
  assert.match(t.text, /value="2031-05-15"/);
  assert.match(t.text, /value="Ankara"/);
  assert.match(r.text, /class="tema-dugme"/);
  assert.match(r.text, /<button class="tema-dugme"[\s\S]*?<\/button>\s*<\/header>/, 'tema düğmesi header\'ın son öğesi');
  const ad = (r.text.match(/class="m-isim"/g) || []).length;
  assert.ok(ad > 0 && ad <= 12, 'işler ızgarasında 1–12 ad: ' + ad);
  assert.match(hero, /truss kiralıyoruz\./);
});

test('site: çalışmalar liste görünümü tablo çizer, süzgeç daraltır', async () => {
  const r = await request(app).get('/calismalar?tur=fuar&gorunum=liste');
  assert.strictEqual(r.status, 200);
  assert.match(r.text, /<table class="liste-tablo"/);
  const say = (html) => Number(html.match(/class="sonuc-sayisi">(\d+) /)[1]);
  const hepsi = await request(app).get('/calismalar');
  const etkinlik = await request(app).get('/calismalar?tur=etkinlik');
  assert.ok(say(etkinlik.text) < say(hepsi.text));
  const bos = await request(app).get('/calismalar?q=' + encodeURIComponent('olmayan-bir-ad-' + ETIKET));
  assert.match(bos.text, /Bu filtreyle çalışma bulunamadı\./);
});

test('site: teklif formu sorgu parametreleriyle dolu açılır', async () => {
  const r = await request(app).get('/teklif?metretul=120&etkinlik_turu=' + encodeURIComponent('Fuar standı') + '&tarih=2030-05-01&sehir=Ankara');
  assert.strictEqual(r.status, 200);
  assert.match(r.text, /name="metretul"[^>]*value="120"/);
  assert.match(r.text, /name="etkinlik_turu" value="Fuar standı" checked/);
  assert.match(r.text, /name="tarih"[^>]*value="2030-05-01"/);
  assert.match(r.text, /name="sehir" value="Ankara"/);
});

test('site: geçersiz ön doldurma yok sayılır, şehir kaçışlı basılır', async () => {
  const r = await request(app).get('/teklif?etkinlik_turu=Uydurma&tarih=yarin&metretul=99999&sehir=' + encodeURIComponent('<script>alert(1)</script>'));
  assert.strictEqual(r.status, 200);
  assert.doesNotMatch(r.text, /name="etkinlik_turu" value="[^"]+" checked/);
  assert.match(r.text, /name="tarih"[^>]*value=""/);
  assert.match(r.text, /name="metretul"[^>]*value=""/);
  assert.ok(!r.text.includes('<script>alert(1)</script>'));
  assert.ok(r.text.includes('&lt;script&gt;'));
});

test('site: ?ref ile örnek iş mesaja yazılır, olmayan ref sessizce yok sayılır', async () => {
  const p = await birProje();
  const r = await request(app).get('/teklif?ref=' + p.id);
  assert.strictEqual(r.status, 200);
  assert.ok(r.text.includes('Örnek gösterdiğiniz iş:'));
  assert.match(r.text, /<textarea[^>]*>Örnek gösterdiğim iş: /);
  const yok = await request(app).get('/teklif?ref=999999');
  assert.strictEqual(yok.status, 200);
  assert.ok(!yok.text.includes('Örnek gösterdiğiniz iş:'));
});

test('site: teklif formunda tüm alan adları var', async () => {
  const r = await request(app).get('/teklif');
  for (const ad of ['etkinlik_turu', 'sehir', 'tarih', 'gun_sayisi', 'metretul', 'kurulum', 'mesaj', 'ad_soyad', 'firma', 'telefon', 'eposta', 'kvkk', 'web_sitesi']) {
    assert.match(r.text, new RegExp(`name="${ad}"`), ad);
  }
  assert.match(r.text, /<form[^>]*method="post"[^>]*action="\/teklif"/);
  assert.doesNotMatch(r.text, /novalidate/);
  assert.doesNotMatch(r.text, /class="alt-cubuk"/); // teklif sayfasında alt çubuk yok
});

test('site: boş gönderim 422, üstte özet kutusu yok, hatalar alanların altında; değerler korunur', async () => {
  const r = await request(app).post('/teklif').type('form').send({ sehir: 'İzmir', kurulum: 'on' });
  assert.strictEqual(r.status, 422);
  assert.doesNotMatch(r.text, /hata-ozet|alan düzeltilmeli/);
  for (const ad of ['etkinlik_turu', 'tarih', 'ad_soyad', 'telefon', 'eposta', 'kvkk']) {
    // Alan, hata metnine bağlı; hata metni alanın kendi kabında, alandan sonra
    assert.match(r.text, new RegExp(`id="${ad}"[^>]*aria-invalid="true" aria-describedby="${ad}-hata"`), ad);
    const kap = r.text.match(new RegExp(`id="alan-${ad}" data-alan="${ad}"(?:(?!data-alan=")[^])*?id="${ad}-hata"`));
    assert.ok(kap, ad + ' hata metni kendi kabında');
    assert.ok(kap[0].indexOf(`id="${ad}"`) > 0, ad + ' hata alanın altında');
  }
  // KVKK hatası onay kutusunun hemen altında (etiketten sonra)
  assert.match(r.text, /id="kvkk"[\s\S]*?<\/label>\s*<p class="alan-hata" id="kvkk-hata" aria-live="polite">/);
  // Hatasız alanda hata metni yok
  assert.doesNotMatch(r.text, /id="sehir-hata"/);
  assert.match(r.text, /name="sehir" value="İzmir"/);
  assert.match(r.text, /name="kurulum" value="on" checked/);
});

test('site: geçerli gönderim kaydedilir ve teşekkür sayfasına yönlenir', async () => {
  const r = await request(app).post('/teklif').type('form').send({
    ad_soyad: ETIKET + ' Deneme', telefon: '0532 123 45 67', eposta: 'test@example.com',
    etkinlik_turu: 'Fuar standı', sehir: 'Ankara', tarih: yarin(), gun_sayisi: '2', metretul: '64', kurulum: 'on', kvkk: 'on',
  });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(r.headers.location, '/teklif/tesekkurler');
  const { rows } = await pool.query('SELECT metretul FROM teklifler WHERE ad_soyad = $1', [ETIKET + ' Deneme']);
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].metretul, 64);
});

test('site: gerçek logo ve hero fotoğrafları: beş sabit sahne, yalnız açılıştaki sayfayla iner', async () => {
  const r = await bosYuvalarla(() => request(app).get('/'));
  assert.match(r.text, /<img src="\/img\/logo\.png" alt="Kiralık Truss"/);
  const sahne = r.text.match(/<div class="hero-sahne"[\s\S]*?<\/div>/)[0];
  const fotolar = [...sahne.matchAll(/<img [^>]+>/g)].map((m) => m[0]);
  assert.strictEqual(fotolar.length, 5, 'her "Ne için?" seçeneğine bir fotoğraf');
  assert.strictEqual(fotolar.filter((f) => /\ssrc="/.test(f)).length, 1, 'yalnız açılıştaki fotoğrafın src\'si var');
  assert.strictEqual(fotolar.filter((f) => /\sdata-src="/.test(f)).length, 4);
  assert.match(sahne, /<img class="aktif" src="\/img\/hero\/fethi\.webp"/, 'açılış: Etkinlik');
  for (const f of fotolar) {
    assert.match(f, /alt="[^"]{20,}"/, 'fotoğraf açıklaması');
    const g = await request(app).get(f.match(/(?:\s|data-)src="([^"]+)"/)[1]);
    assert.strictEqual(g.status, 200, f);
    assert.match(g.headers['content-type'], /image\/webp/);
  }
  const logo = await request(app).get('/img/logo.png');
  assert.strictEqual(logo.status, 200);
});

test('site: ana sayfadaki sonsuz şerit aynı işi yinelemiyor; taslak kaldırıldı', async () => {
  await vitrinle(['serit'], () => vitrin.kaydet('serit', vitrin.LISTELER.serit.varsayilan), async () => {
    const r = await request(app).get('/');
    assert.match(r.text, /<div class="serit" id="serit" data-oto="\d+" tabindex="0" role="region" aria-label="[^"]+">\s*<ul class="serit-ray">/);
    const serit = r.text.match(/<ul class="serit-ray">[\s\S]*?<\/ul>/)[0];
    const seritIdler = [...serit.matchAll(/href="\/calismalar\/(\d+)"/g)].map(m => m[1]);
    assert.ok(seritIdler.length >= 2, 'şeritteki kart sayısı: ' + seritIdler.length);
    assert.strictEqual(new Set(seritIdler).size, seritIdler.length, 'şeritte aynı iş iki kez');
    assert.strictEqual((await request(app).get('/taslak/serit')).status, 404);
  });
});

test('site: sayfa başlıkları, çalışmalarda #suzgec çapası, iletişimde Google Maps', async () => {
  for (const yol of ['/calismalar', '/hakkimizda', '/iletisim']) {
    const r = await request(app).get(yol);
    assert.match(r.text, /<h1 class="sayfa-baslik" data-sayfa-baslik>/, yol + ' ortak başlık');
    assert.ok(!r.text.includes('#hesapla'), yol + ' hesaplayıcı bağlantısı yok');
  }
  const c = await request(app).get('/calismalar?tur=fuar&sayfa=1');
  assert.match(c.text, /<form class="suzgec kiris" id="suzgec"[^>]*action="[^"]*\/calismalar#suzgec"/);
  for (const m of c.text.matchAll(/<a class="tur-levha[^"]*" href="([^"]*)"/g)) assert.ok(m[1].endsWith('#suzgec'), 'tür levhası #suzgec: ' + m[1]);
  for (const m of c.text.matchAll(/<a class="ks-dugum" href="([^"]*)"/g)) assert.ok(m[1].endsWith('#suzgec'), 'yıl düğümü #suzgec: ' + m[1]);
  const i = await request(app).get('/iletisim');
  // Harita: eski sitedeki gömmenin aynısı (pin Beysan Sanayi Sitesi, 40.9936654 / 28.6865015); "yaklaşıktır" notu yok
  assert.match(i.text, /<iframe class="harita" src="https:\/\/www\.google\.com\/maps\/embed\?pb=[^"]*!2d28\.6865015!3d40\.9936654[^"]*Beysan/);
  assert.ok(!i.text.includes('yaklaşıktır'), 'yaklaşık konum notu kaldırıldı');
  assert.match(i.text, /query=40\.9936654,28\.6865015"/);
  assert.match(i.text, /https:\/\/www\.google\.com\/maps\/search\/\?api=1&amp;query=[\d.]+,[\d.]+" target="_blank" rel="noopener"/);
  assert.ok(!i.text.includes('openstreetmap'));
});

test('site: sayfalarda emoji ya da emojiye dönebilen ok karakteri yok (oklar SVG)', async () => {
  const p = await birProje();
  // Ok blokları (←→↗...), çeşitli semboller/dingbat ve emoji blokları, emoji seçici (U+FE0F)
  const yasak = /[←-⇿⌀-⏿☀-➿⬀-⯿️]|[\u{1F000}-\u{1FAFF}]/u;
  for (const yol of ['/', '/calismalar', '/calismalar?gorunum=liste', '/calismalar/' + p.id,
    '/hakkimizda', '/iletisim', '/teklif', '/teklif/tesekkurler', '/yok']) {
    const r = await request(app).get(yol);
    const m = r.text.match(yasak);
    assert.ok(!m, `${yol}: "${m && m[0]}" (U+${m && m[0].codePointAt(0).toString(16).toUpperCase()})`);
  }
});

test('site: çalışmalar filtresi hep açık (açılır düğme yok); süzülünce etkin sayısı ve temizle bağlantısı', async () => {
  const k = await request(app).get('/calismalar');
  assert.doesNotMatch(k.text, /<details class="suzgec-ac"|<summary class="suzgec-dugme"/);
  assert.match(k.text, /<p class="etiket ks-baslik" id="suzgec-baslik">Filtre<\/p>/);
  assert.doesNotMatch(k.text, /Filtreleri temizle/);
  const a = await request(app).get('/calismalar?tur=fuar');
  assert.match(a.text, /<span class="ks-etkin"> · 1 etkin<\/span>/);
  assert.match(a.text, /Filtreleri temizle/);
  assert.doesNotMatch(a.text, /Süzgeç|>Süz </);
});

test('site: Yönetim bağlantısı sitede yok, /yonetim rotası duruyor', async () => {
  for (const yol of ['/', '/calismalar', '/hakkimizda', '/iletisim', '/teklif']) {
    const r = await request(app).get(yol);
    assert.doesNotMatch(r.text, /href="\/yonetim/, yol);
  }
  const y = await request(app).get('/yonetim');
  assert.strictEqual(y.status, 302);
  assert.strictEqual(y.headers.location, '/yonetim/giris');
});

test('site: çalışma detayında tam boy bağlantısı ve dialog işaretlemesi var', async () => {
  const { rows } = await pool.query("SELECT id FROM projeler WHERE gorsel IS NOT NULL AND musteri <> '' LIMIT 1");
  if (!rows[0]) return;
  const id = rows[0].id;
  const r = await request(app).get('/calismalar/' + id);
  assert.strictEqual(r.status, 200);
  assert.match(r.text, new RegExp('<a class="foto-ac" href="/gorsel/' + id + '\\?v=\\d+"'));
  assert.match(r.text, /Fotoğrafı tam boy aç/);
  assert.match(r.text, /<dialog class="foto-kutu"/);
  assert.match(r.text, /class="foto-kapat"[^>]*aria-label="Fotoğrafı kapat"/);
  assert.doesNotMatch(r.text, /<a class="foto-ac"[^>]*>\s*<img[^>]*width=/);
});

test('site: Hakkımızda dönen fotoğrafı: 12 kare, Maschio Gaspardo aralarında, her karede bağlantı = fotoğraf, ok düğmesi yok, sayaç + Durdur', async () => {
  const r = await request(app).get('/hakkimizda');
  assert.strictEqual(r.status, 200);
  assert.match(r.text, /<figure class="hakkinda-foto gosteri" data-gosteri/);
  const kareler = [...r.text.matchAll(/<a class="gosteri-kare[^"]*" href="\/calismalar\/(\d+)" data-isim="([^"]*)"[^>]*><img (src|data-src)="\/gorsel\/(\d+)\?boy=kucuk&amp;v=\d+"/g)];
  assert.strictEqual(kareler.length, 12);
  for (const k of kareler) assert.strictEqual(k[1], k[4]);
  assert.deepStrictEqual(kareler.map(k => k[3]), ['src', 'src', ...Array(10).fill('data-src')]); // ilk ikisi hemen, kalanı sırası gelince
  assert.strictEqual(new Set(kareler.map(k => k[2])).size, 12); // müşteri başına bir fotoğraf
  assert.ok(kareler.some(k => k[2] === 'Maschio Gaspardo'));
  assert.strictEqual((r.text.match(/class="gosteri-kare aktif"/g) || []).length, 1);
  assert.doesNotMatch(r.text, /aria-label="Önceki fotoğraf"|aria-label="Sonraki fotoğraf"/, 'ileri / geri: fotoğrafın yarıları ve klavye, düğme yok');
  assert.match(r.text, /<span class="gosteri-sayac" aria-hidden="true">01 \/ 12<\/span>/);
  assert.match(r.text, /<button class="gosteri-durdur" type="button" data-duraklat aria-label="Gösteriyi durdur">Durdur<\/button>/);
  assert.match(r.text, /<script src="\/js\/gosteri\.js\?v=[0-9a-f]{10}" defer><\/script>/);
  const g = await request(app).get('/gorsel/' + kareler[0][4]);
  assert.strictEqual(g.status, 200);
});

test('site: Hakkımızda gösterisinin sırası açılıştan açılışa değişir', async () => {
  const sira = async () => [...(await request(app).get('/hakkimizda')).text.matchAll(/gosteri-kare[^"]*" href="\/calismalar\/(\d+)"/g)].map(m => m[1]).join(',');
  const ilk = await sira();
  let farkli = false;
  for (let i = 0; i < 5 && !farkli; i++) farkli = (await sira()) !== ilk;
  assert.ok(farkli, '6 açılışta da aynı sıra geldi');
});

test('site: telefonda sabit mobil eylem çubuğu var, teklif sayfasında yalnız Ara görünür', async () => {
  for (const yol of ['/', '/calismalar', '/hakkimizda', '/iletisim']) {
    const r = await request(app).get(yol);
    const cubuk = r.text.match(/<nav class="mobil-eylem"[\s\S]*?<\/nav>/);
    assert.ok(cubuk, yol + ' mobil eylem çubuğu');
    assert.match(cubuk[0], /href="tel:/, yol + ' Ara bağlantısı');
    assert.match(cubuk[0], /href="\/teklif"/, yol + ' Teklif iste bağlantısı');
    assert.doesNotMatch(r.text, /class="alt-cubuk"/);
  }
  const t = await request(app).get('/teklif');
  const tCubuk = t.text.match(/<nav class="mobil-eylem"[\s\S]*?<\/nav>/);
  assert.ok(tCubuk, '/teklif mobil eylem çubuğu');
  assert.match(tCubuk[0], /href="tel:/, '/teklif Ara bağlantısı');
  assert.doesNotMatch(tCubuk[0], /href="\/teklif"/, '/teklif sayfasında Teklif iste gizli');
});

test('site: hero fotoğrafı doğal renkte (renk katmanı ve perde yok), nötr gölge beyaz yazıya AA kontrast bırakır; "Ne için?" seçici', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'site.css'), 'utf8').replace(/\r\n/g, '\n'); // dosya CRLF olabilir
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'site.js'), 'utf8');
  const heroCss = css.slice(css.indexOf('/* ---------- Ana sayfa: hero'), css.indexOf('/* ---------- Bölüm başı')).replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/grayscale|mix-blend-mode|filter:|perde|--orto|var\(--mavi-koyu\)/.test(heroCss), 'filtre, tonlama, perde ve mavi örtü yok');
  assert.ok(!/globalCompositeOperation|createElement\('canvas'\)/.test(js), 'tuval boyama yok');
  // Gölge rengi renksiz: kırmızı = yeşil = mavi. Mavi yalnız seçili düğmede.
  const golge = heroCss.match(/--golge:\s*(\d+),\s*(\d+),\s*(\d+)/).slice(1).map(Number);
  assert.ok(golge[0] === golge[1] && golge[1] === golge[2], 'nötr gölge: ' + golge);
  assert.deepStrictEqual(heroCss.match(/[^\n{]*\{[^}]*var\(--mavi\)[^}]*\}/g).map((k) => k.split('{')[0].trim()), ['.hero-secici button[aria-pressed="true"]']);
  // Küçük yazı gölgenin koyu bölgesinde: en kötü durumda (beyaz piksel) bile ≥ 4,5:1
  const kanal = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const kontrast = (alfa) => 1.05 / (kanal(255 * (1 - alfa) + golge[0] * alfa) + 0.05);
  const alttan = [...heroCss.matchAll(/linear-gradient\(0deg, ([^\n]*?\)) (?:100%)\)/g)].map((m) => [...m[0].matchAll(/rgba\(var\(--golge\), (\.?\d+(?:\.\d+)?)\) (\d+)%/g)].map((d) => ({ alfa: Number(d[1]), konum: Number(d[2]) })));
  assert.strictEqual(alttan.length, 2, 'telefon ve geniş ekran gölgesi');
  assert.ok(alttan[0].filter((d) => d.konum <= 48).every((d) => kontrast(d.alfa) >= 4.5), 'telefon: alt yarı AA');
  const soldan = Number(heroCss.match(/linear-gradient\(90deg, rgba\(var\(--golge\), (\.\d+)\) 0%/)[1]);
  assert.ok(alttan[1].filter((d) => d.konum <= 38).every((d) => kontrast(1 - (1 - d.alfa) * (1 - soldan / 2)) >= 4.5), 'geniş ekran: sol alt AA');
  const r = await request(app).get('/');
  const hero = r.text.match(/<section class="hero [\s\S]*?<\/section>/)[0];
  assert.match(hero, /<span data-hero-kelime>Etkinlik<\/span> için<\/span>\s*<span class="hero-satir">truss kiralıyoruz\.<\/span>/);
  const dugmeler = [...hero.matchAll(/<button type="button" aria-pressed="(true|false)" data-hero-sec="[a-z]+" data-tur="([^"]+)"[^>]*>([^<]+)<\/button>/g)];
  assert.deepStrictEqual(dugmeler.map((m) => m[3]), ['Fuar', 'Stand', 'Toplantı', 'Tanıtım', 'Etkinlik']);
  assert.deepStrictEqual(dugmeler.filter((m) => m[1] === 'true').map((m) => m[3]), ['Etkinlik']);
  const { ETKINLIK_TURLERI } = require('../validators');
  for (const m of dugmeler) assert.ok(ETKINLIK_TURLERI.includes(m[2]), 'teklif formundaki tür: ' + m[2]);
  assert.match(hero, /aria-live="polite" data-hero-duyuru/);
  assert.match(css, /html:not\(\.js\) \.hero-secici \{ display: none; \}/, 'JS yokken işlevsiz düğme gösterilmez');
  assert.match(js, /function heroSecici\(\)/);
  assert.match(js, /'\/teklif\?etkinlik_turu=' \+ encodeURIComponent\(tur\)/);
  assert.doesNotMatch(r.text + js, /donen-k|donenKelime/);
  assert.match(js, /const turSecimi = bul\('\[data-htf-tur\]'\);\s*if \(turSecimi\) turSecimi\.value = d\.dataset\.tur;/, '"Ne için?" satır içi formdaki türü de seçer');
  assert.match(js, /cubuk-acik/, 'mobil çubuk hero çağrısı ekrandan çıkınca açılır');
});

// ---------- Kullanıcı testi düzeltmeleri (K1–K6) ----------

function gecerliForm(ad, uzat = {}) {
  return {
    ad_soyad: ETIKET + ' ' + ad, telefon: '0532 123 45 67', eposta: 'test@example.com', etkinlik_turu: 'Fuar standı',
    sehir: 'Ankara', tarih: yarin(), gun_sayisi: '2', kvkk: 'on', ...uzat,
  };
}
const gonder = (xff, form) => request(app).post('/teklif').set('X-Forwarded-For', xff).type('form').send(form);

test('K1 hız sınırı: doğrulama hataları (422) sayaca girmez; 6. başarılı gönderim 429 ve mesajda dakika + telefon var', async () => {
  const ip = '203.0.113.11';
  for (let i = 0; i < 5; i++) assert.strictEqual((await gonder(ip, { sehir: 'İzmir' })).status, 422, 'hatalı gönderim ' + i);
  for (let i = 0; i < 5; i++) assert.strictEqual((await gonder(ip, gecerliForm('K1-' + i))).status, 302, 'başarılı gönderim ' + i);
  const r = await gonder(ip, gecerliForm('K1-6', { telefon: '0500 000 00 05', sehir: 'Konya' }));
  assert.strictEqual(r.status, 429);
  assert.match(r.text, /Çok fazla teklif gönderildi\. Yaklaşık (\d+) dakika sonra tekrar deneyebilir ya da bizi hemen arayabilirsiniz:/);
  const dk = Number(r.text.match(/Yaklaşık (\d+) dakika/)[1]);
  assert.ok(dk >= 1 && dk <= 15, 'kalan süre 1–15 dk: ' + dk);
  assert.match(r.text, /<p class="alan-hata genel-hata" id="genel-hata" role="alert" tabindex="-1">[\s\S]*?<a class="satir-tel" href="tel:\+902122229695">/);
  assert.match(r.text, /name="sehir" value="Konya"/, 'girdiler korunur');
  assert.match(r.text, /name="telefon" value="0500 000 00 05"/);
  assert.ok(r.headers['ratelimit'] || r.headers['ratelimit-policy'], 'standart hız sınırı başlıkları var');
});

const gonderCf = (cf, xff, form) => {
  const r = request(app).post('/teklif').set('CF-Connecting-IP', cf);
  return (xff ? r.set('X-Forwarded-For', xff) : r).type('form').send(form);
};

test('R1 sayaç anahtarı: farklı CF-Connecting-IP ayrı sayaçta; aynı CF-Connecting-IP sahte X-Forwarded-For ile bölünmez', async () => {
  const a = '203.0.113.21', b = '203.0.113.22';
  // Zincir: istemci → Cloudflare (CF-Connecting-IP'yi yazar) → Render (xff'ye Cloudflare uç adresini ekler; her istekte değişir)
  for (let i = 0; i < 5; i++) assert.strictEqual((await gonderCf(a, `10.0.${i}.1, 172.69.${i}.9`, gecerliForm('R1a-' + i))).status, 302);
  assert.strictEqual((await gonderCf(a, '198.51.100.7, 104.16.77.3', gecerliForm('R1a-6'))).status, 429, 'aynı CF adresi, başka sahte xff: yine sınırda');
  assert.strictEqual((await gonderCf(a, null, gecerliForm('R1a-7'))).status, 429, 'xff hiç yok: yine aynı sayaç');
  // Başka bir CF adresi (başka istemci) etkilenmez
  assert.strictEqual((await gonderCf(b, '172.69.0.1', gecerliForm('R1b'))).status, 302);
  // Geçersiz CF başlığı yok sayılır (req.ip'ye düşer); 429 alan istemciyi etkilemez
  assert.strictEqual((await gonderCf('bu-bir-ip-degil', '203.0.113.23', gecerliForm('R1c'))).status, 302);
});

test('K3 doğrulama hatasında girdiler olduğu gibi geri basılır (telefon sadeleştirilmez)', async () => {
  const r = await gonder('203.0.113.31', gecerliForm('K3', { telefon: '0500 000 00 05', eposta: 'Büyük@Örnek', ad_soyad: '  Ali Veli  ' }));
  assert.strictEqual(r.status, 422);
  assert.match(r.text, /id="telefon" type="tel" name="telefon" value="0500 000 00 05"/);
  assert.match(r.text, /name="ad_soyad" value="Ali Veli"/);
  assert.match(r.text, /id="eposta-hata"/);
  // E-posta küçültülmeden yazıldığı gibi (geçerli ama başka alan hatalı)
  const r2 = await gonder('203.0.113.31', gecerliForm('K3b', { eposta: 'Test@EXAMPLE.com', sehir: '' }));
  assert.strictEqual(r2.status, 422);
  assert.match(r2.text, /name="eposta" value="Test@EXAMPLE.com"/);
  // Boşluktan ibaret telefon hata verir
  const r3 = await gonder('203.0.113.31', gecerliForm('K3c', { telefon: '   ' }));
  assert.strictEqual(r3.status, 422);
  assert.match(r3.text, /id="telefon-hata"/);
  // DB'ye yine sadeleşmiş değer yazılır
  const ok = await gonder('203.0.113.32', gecerliForm('K3d', { telefon: '0500 000 00 05' }));
  assert.strictEqual(ok.status, 302);
  const { rows } = await pool.query('SELECT telefon FROM teklifler WHERE ad_soyad = $1', [ETIKET + ' K3d']);
  assert.strictEqual(rows[0].telefon, '05000000005');
});

test('K4 telefon alanında pattern + title, sunucu kuralıyla aynı karar; Kaç gün? sayısal klavye; son alan "send"', async () => {
  const r = await request(app).get('/teklif');
  const tel = r.text.match(/<input id="telefon"[^>]*>/)[0];
  assert.match(tel, /pattern="[^"]+"/);
  assert.match(tel, /title="Geçerli bir telefon numarası girin/);
  assert.match(tel, /inputmode="tel"/);
  assert.match(r.text, /<input id="gun_sayisi"[^>]*inputmode="numeric"/);
  assert.match(r.text, /<input id="eposta"[^>]*enterkeyhint="send"/);
  assert.match(r.text, /<input id="ad_soyad"[^>]*enterkeyhint="next"/);
  // HTML pattern'i (v bayrağı, tüm değere uygulanır) sunucudaki kuralla aynı sonucu vermeli
  const { TELEFON_DESENI, TELEFON_HTML_DESENI } = require('../validators');
  const html = new RegExp('^(?:' + TELEFON_HTML_DESENI + ')$', 'v');
  const ayikla = (v) => v.trim().replace(/[\s()-]/g, '');
  for (const v of ['0532 123 45 67', '05321234567', '5321234567', '+90 532 123 45 67', '+905321234567', '0 (532) 123-45-67',
    '(0212) 222 96 95', '0212 222 96 95', '0500 000 00 05', '532-123-4567', ' 0532 123 45 67 ',
    '0632 123 45 67', '053212345', '053212345678', 'abc', '0532 123 45 6a', '+91 532 123 45 67', '90 532 123 45 67', '', '++905321234567']) {
    assert.strictEqual(html.test(v.trim()), TELEFON_DESENI.test(ayikla(v)), `"${v}"`);
  }
});

test('K5 ?ref ile etkinlik türü ve şehir projeden ön seçilir; adreste verilen değer önceliklidir', async () => {
  const p = (await pool.query(`SELECT id, sehir FROM projeler WHERE tur = 'fuar' AND sehir IS NOT NULL AND sehir <> '' ORDER BY id LIMIT 1`)).rows[0];
  assert.ok(p, 'şehri olan fuar projesi var');
  const r = await request(app).get('/teklif?ref=' + p.id);
  assert.match(r.text, /name="etkinlik_turu" value="Fuar standı" checked/);
  assert.ok(r.text.includes(`name="sehir" value="${p.sehir}"`), 'şehir projeden');
  assert.match(r.text, /<textarea[^>]*>Örnek gösterdiğim iş: /);
  const o = await request(app).get(`/teklif?ref=${p.id}&etkinlik_turu=${encodeURIComponent('Konser / sahne')}&sehir=Mersin`);
  assert.match(o.text, /name="etkinlik_turu" value="Konser \/ sahne" checked/);
  assert.match(o.text, /name="sehir" value="Mersin"/);
  // Eşleşmeyen tür boş bırakılır
  const e = (await pool.query(`SELECT id FROM projeler WHERE tur <> 'fuar' ORDER BY id LIMIT 1`)).rows[0];
  if (e) assert.doesNotMatch((await request(app).get('/teklif?ref=' + e.id)).text, /name="etkinlik_turu" value="[^"]+" checked/);
});

test('K6 teşekkür sayfası: dönüş süresi, talep özeti (oturumdan, bir kez), acil telefon; başlık görünür; adreste kişisel veri yok', async () => {
  const ajan = request.agent(app);
  const form = gecerliForm('K6', { sehir: 'Eskişehir' });
  const r = await ajan.post('/teklif').set('X-Forwarded-For', '203.0.113.61').type('form').send(form);
  assert.strictEqual(r.status, 302);
  assert.strictEqual(r.headers.location, '/teklif/tesekkurler', 'adreste hiçbir bilgi yok');
  const t = await ajan.get('/teklif/tesekkurler');
  assert.match(t.text, /<p class="giris">En kısa sürede sizinle iletişime geçeceğiz\.<\/p>/);
  assert.match(t.text, /<dt>Etkinlik<\/dt><dd>Fuar standı<\/dd>/);
  assert.match(t.text, /<dt>Şehir<\/dt><dd>Eskişehir<\/dd>/);
  const gun = new Date(form.tarih + 'T00:00:00Z').toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  assert.ok(t.text.includes(`<dd>${gun}</dd>`), 'tarih: ' + gun);
  assert.match(t.text, /Acil mi\? Hemen arayın: <a class="satir-tel" href="tel:\+902122229695">/);
  assert.ok(!t.text.includes(ETIKET) && !t.text.includes('0532') && !t.text.includes('test@example.com'), 'kişisel veri yok');
  assert.doesNotMatch(t.text, /<h1[^>]*class="[^"]*yukselen/, 'başlık maskeyle gizlenmez');
  assert.match(t.text, /<h1 class="tesekkur-baslik">İsteğiniz bize ulaştı\.<\/h1>/);
  // Özet bir kez gösterilir; doğrudan açılışta özet olmaz ama söz yine var
  const yine = await ajan.get('/teklif/tesekkurler');
  assert.doesNotMatch(yine.text, /tesekkur-ozet/);
  assert.match(yine.text, /<p class="giris">En kısa sürede sizinle iletişime geçeceğiz\.<\/p>/);
  // Animasyon yalnız hareket tercihi yokken
  const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'css', 'site.css'), 'utf8');
  assert.match(css, /prefers-reduced-motion: no-preference\) \{ \.tesekkur-baslik \{ animation/);
  assert.ok(!/\.tesekkur-baslik[^{]*\{[^}]*opacity: 0/.test(css), 'başlık opaklıkla gizlenmez');
});

// ---------- İnceleme sonrası düzeltmeleri ----------

// Tarayıcının sizes + srcset seçimini taklit eder (ölçüt: kaynak yoğunluğu >= ekran yoğunluğu olan en küçük kaynak; yoksa en büyüğü)
function kaynakSec(srcset, sizes, genislik, dpr) {
  const kosul = (k) => {
    const m = k.trim().match(/^\(\s*([\w-]+)\s*:\s*([\d.]+)(px)?\s*\)$/);
    assert.ok(m, 'tanınmayan medya koşulu: ' + k);
    if (m[1] === 'min-width') return genislik >= Number(m[2]);
    if (m[1] === 'max-width') return genislik <= Number(m[2]);
    if (m[1] === '-webkit-min-device-pixel-ratio') return dpr >= Number(m[2]);
    return assert.fail('tanınmayan özellik: ' + m[1]);
  };
  let px = null;
  for (const girdi of sizes.split(/,\s*(?![^()]*\))/)) {
    const m = girdi.trim().match(/^(.*?)\s*([\d.]+)(px|vw)$/);
    assert.ok(m, 'sizes girdisi: ' + girdi);
    const kosullar = m[1].trim() ? m[1].split(/\s+and\s+/) : [];
    if (kosullar.every(kosul)) { px = m[3] === 'vw' ? genislik * Number(m[2]) / 100 : Number(m[2]); break; }
  }
  assert.ok(px, 'sizes hiçbir koşulda eşleşmedi: ' + sizes);
  const adaylar = srcset.split(',').map(x => x.trim().split(/\s+/)).map(([url, w]) => ({ url, w: parseInt(w, 10) })).sort((x, y) => x.w - y.w);
  return (adaylar.find(a => a.w / px >= dpr) || adaylar[adaylar.length - 1]).w;
}
function resimler(html) { // [{ srcset, sizes, gosteri }]
  return [...html.matchAll(/<img\b[^>]*>/g)].map(m => m[0]).map(etiket => ({
    srcset: (etiket.match(/\b(?:data-)?srcset="([^"]*)"/) || [])[1],
    sizes: (etiket.match(/\bsizes="([^"]*)"/) || [])[1],
    gosteri: /width="520"/.test(etiket),
  })).filter(r => r.srcset && r.sizes);
}

test('görsel boyu: telefonda (DPR 2 ve 3) kartlar, şerit, benzerler ve gösteri 600w seçer; masaüstü değişmez', async () => {
  const ana = resimler((await request(app).get('/')).text);
  const izgara = resimler((await request(app).get('/calismalar')).text);
  const ilkId = (await pool.query('SELECT id FROM projeler ORDER BY id DESC LIMIT 1')).rows[0].id;
  const benzer = resimler((await request(app).get('/calismalar/' + ilkId)).text);
  const hakkimizda = resimler((await request(app).get('/hakkimizda')).text);
  const gosteri = hakkimizda.filter(r => r.gosteri);
  assert.ok(ana.length && izgara.length && benzer.length && gosteri.length, 'görseller bulundu');
  for (const dpr of [2, 3]) {
    for (const r of [...ana, ...izgara, ...benzer, ...gosteri]) {
      assert.strictEqual(kaynakSec(r.srcset, r.sizes, 390, dpr), 600, `390 px DPR ${dpr}: ${r.sizes}`);
    }
  }
  // Masaüstü (1440 px DPR 1): kartlar küçük boy; tablette (700 px DPR 2) gösteri geniş çizilir → tam boy
  for (const r of izgara) assert.strictEqual(kaynakSec(r.srcset, r.sizes, 1440, 1), 600);
  for (const r of benzer) assert.strictEqual(kaynakSec(r.srcset, r.sizes, 1440, 1), 600);
  for (const r of gosteri) assert.strictEqual(kaynakSec(r.srcset, r.sizes, 1440, 1), 600);
  for (const r of gosteri) assert.strictEqual(kaynakSec(r.srcset, r.sizes, 700, 2), 1600);
  assert.ok(gosteri.every(r => /\(max-width: 487px\) 300px/.test(r.sizes)), 'gösteri: dar telefonda 300px');
});

test('site.js performans: ekran dışı rAF durdurma, elementFromPoint ve offsetWidth reflow yok, passive scroll/wheel', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'site.js'), 'utf8');
  assert.doesNotMatch(js, /document\.elementFromPoint/, 'her karede elementFromPoint yok');
  assert.doesNotMatch(js, /void eski\.offsetWidth/, 'donenKelime zorunlu reflow yok');
  assert.match(js, /visibilitychange/, 'sekme gizlenince durur');
  assert.match(js, /cancelAnimationFrame\(rafId\)/, 'ekran dışında rAF iptal edilir');
  // Tek istisna: çalışmalar süzgeç şeridi (seritler) dikey tekeri yatay kaydırmaya çevirir; preventDefault gerektiği için passive:false.
  // Dinleyici yalnız şeridin kabında ve şerit kayabiliyor + o yönde uçta değilken engeller (yoksa sayfa kayar).
  const seritBlok = js.match(/\(function seritler\(\) \{[\s\S]*?\r?\n  \}\)\(\);/)[0];
  assert.doesNotMatch(js.replace(seritBlok, ''), /addEventListener\('wheel'[\s\S]*?passive:\s*false/, 'şerit dışında wheel dinleyicisi passive:false değil');
  assert.match(seritBlok, /kap\.addEventListener\('wheel', \(e\) => \{\s*if \(e\.ctrlKey \|\| Math\.abs\(e\.deltaX\) >= Math\.abs\(e\.deltaY\)\) return;[\s\S]*?if \(enCok <= 1 \|\| \(e\.deltaY < 0 \? sol <= 1 : sag <= 1\)\) return;\s*e\.preventDefault\(\);/, 'şerit tekeri yalnız gerekince engeller');
});

test('ana sayfa: mobil Ara/Teklif çubuğu CSS\'te baştan gizli (yalnız JS açıkken), JS yalnız gösterir; diğer sayfalarda gizleme yok', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'site.css'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'site.js'), 'utf8');
  assert.match((await request(app).get('/')).text, /<body class="hero-formlu ust-seffaf">/, 'sınıf sunucudan, HTML ile gelir');
  for (const yol of ['/calismalar', '/hakkimizda', '/iletisim', '/teklif']) {
    assert.doesNotMatch((await request(app).get(yol)).text, /<body class="hero-formlu/, yol);
  }
  assert.match(css, /html\.js body\.hero-formlu \.mobil-eylem \{[^}]*visibility: hidden/, 'JS açıkken baştan gizli');
  assert.match(css, /html\.js\.cubuk-acik body\.hero-formlu \.mobil-eylem \{[^}]*visibility: visible/, 'JS .cubuk-acik ile gösterir');
  assert.ok(!/\n\s*body\.hero-formlu \.mobil-eylem/.test(css), 'JS yokken (html.js yok) çubuk gizlenmez');
  assert.match(js, /classList\.contains\('hero-formlu'\)/);
  assert.match(js, /classList\.toggle\('cubuk-acik', !gorunen\.size\)/, 'hero çağrısı ekran dışındayken açık');
  assert.match(js, /gozcu\.observe\(cagri\)/);
});

test('müşteri listesi: eşleşme büyük/küçük harf, Türkçe karakter ve noktalamaya toleranslı; eşleşme yoksa bölüm basılmaz', async () => {
  const taninan = require('../lib/taninan-musteriler');
  assert.strictEqual(taninan.normallestir('KÜTAHYA Porselen'), 'kutahya porselen');
  assert.strictEqual(taninan.normallestir('Kutahya  PORSELEN '), 'kutahya porselen');
  assert.strictEqual(taninan.normallestir('Harley-Davidson'), 'harley davidson');
  assert.strictEqual(taninan.normallestir('İSTANBUL ışık'), 'istanbul isik');
  assert.strictEqual(taninan.normallestir(null), '');
  const satirlar = [{ ad: 'Harley-Davidson' }, { ad: 'KÜTAHYA PORSELEN' }, { ad: 'Enka İnşaat' }, { ad: 'Enkazlı Yapı' }, { ad: 'Baykar' }, { ad: '' }];
  assert.deepStrictEqual(taninan.sec(satirlar, ['harley davidson', 'Kütahya Porselen', 'Enka'], [], 8).map(m => m.ad),
    ['Harley-Davidson', 'KÜTAHYA PORSELEN', 'Enka İnşaat'], 'toleranslı eşleşme; kelime sınırı (Enkazlı eşleşmez)');
  assert.deepStrictEqual(taninan.sec(satirlar, ['Baykar', 'Enka'], ['BAYKAR'], 8).map(m => m.ad), ['Enka İnşaat'], 'hero/şeritte görünen elenir');
  assert.deepStrictEqual(taninan.sec(satirlar, ['Yok Böyle Biri'], [], 8), [], 'eşleşme yok → boş');
  assert.strictEqual(taninan.sec(satirlar, ['Harley Davidson', 'Kutahya Porselen', 'Enka'], [], 2).length, 2, 'sınır');

  // Uçtan uca (okuma): liste artık yönetimden (vitrin_listeleri) gelir; göçle ADLAR'daki müşteriler "Elle seçim" olarak taşınmıştır.
  // Ana sayfada basılan her ad, ADLAR'dan biriyle (normalleştirilmiş) eşleşmelidir. Boş liste / elle seçim senaryoları test/yonetim-vitrin.test.js'te.
  await vitrinle(['musteriler'], async () => {
    await pool.query("DELETE FROM vitrin_listeleri WHERE ad = 'musteriler'");
    await vitrin.tohumla();
  }, async () => {
    const ana = await request(app).get('/');
    const adlar = [...ana.text.matchAll(/<span class="m-isim">([^<]+)<\/span>/g)].map((m) => m[1]);
    assert.ok(adlar.length >= 1, 'varsayılan listede en az bir müşteri var (yerel veri)');
    const istenen = taninan.ADLAR.map(taninan.normallestir);
    for (const ad of adlar) {
      const n = taninan.normallestir(ad.replace(/&#39;/g, "'"));
      assert.ok(istenen.some((a) => n === a || n.startsWith(a + ' ')), 'listedeki ad elle seçilen müşterilerden biri: ' + ad);
    }
  });
});

test('Hakkımızda kapanışı: önce gövde boyunda kısa bilgi, sonra ayrı ve belirgin çağrı; ölü CSS silindi', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'site.css'), 'utf8');
  const sayfaCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'sayfa.css'), 'utf8');
  const h = (await request(app).get('/hakkimizda')).text;
  const bilgi = h.indexOf('class="hakkinda-bilgi"');
  const cagri = h.indexOf('<section class="levha z-mavi cagri"');
  assert.ok(bilgi > 0 && cagri > bilgi, 'bilgi çağrıdan önce');
  const bilgiBlok = h.slice(bilgi, cagri); // iki sütunlu künye (Kullanım / Belgeler) çağrıdan önce biter
  assert.match(bilgiBlok, /Fuar, stand, kongre, konser, tanıtım, düğün ve diğer etkinliklerde kullanılır\./);
  assert.match(bilgiBlok, /TÜV · TSE · CE belgeli\./);
  const cagriBlok = h.slice(cagri, h.indexOf('</section>', cagri));
  assert.match(cagriBlok, /Tarihiniz belli mi\?/);
  assert.match(cagriBlok, /Fiyatlandırmamız proje bazlıdır/);
  assert.doesNotMatch(cagriBlok, /kullanılır|belgeli\./, 'çağrı bloğunda bilgi satırı yok');
  assert.ok(!h.includes('cagri-bilgi') && !css.includes('cagri-bilgi'));
  // Hiyerarşi: fiyat cümlesi gövde yazısından büyük; bilgi satırı gövde boyunda (font-size tanımlanmamış → body)
  const govde = Number(css.match(/body \{[^}]*font: 400 (\d+)px/)[1]);
  const fiyat = Number(css.match(/\.cagri-metin \{[^}]*font-size: (\d+)px/)[1]);
  assert.ok(fiyat > govde, `fiyat cümlesi ${fiyat}px > gövde ${govde}px`);
  assert.doesNotMatch(sayfaCss.match(/\.hakkinda-bilgi p \{[^}]*\}/)[0], /font-size/);
  // Ölü CSS (başka yerde kullanılmıyordu)
  const tumu = css + sayfaCss + fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'site.js'), 'utf8');
  assert.ok(!/belgeler-acik|\.kullanim\b/.test(tumu), 'belgeler-acik / kullanim silindi');
  const gorunumler = fs.readdirSync(path.join(__dirname, '..', 'views'), { recursive: true }).filter(f => f.endsWith('.ejs'));
  for (const v of gorunumler) {
    assert.ok(!/belgeler-acik|class="kullanim"/.test(fs.readFileSync(path.join(__dirname, '..', 'views', v), 'utf8')), v);
  }
});

// ---------- Güvenlik: T1 (günlük toplam tavan, e-posta saatlik tavanı) ----------

test('O1 genel günlük tavan teklifi REDDETMEZ: kayıt alınır, yalnız yönetici e-postası durur (tavan altında e-posta gider)', async () => {
  const bildirim = require('../lib/bildirim');
  const eski = process.env.TEKLIF_GUNLUK_TAVAN, eskiBlok = process.env.TEKLIF_BLOK_TAVAN, asilYeni = bildirim.yeniTeklif;
  const say = async () => (await pool.query(`SELECT count(*)::int AS n FROM teklifler WHERE olusturma > now() - interval '24 hours'`)).rows[0].n;
  const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
  const gidenler = [];
  bildirim.yeniTeklif = async (t) => { gidenler.push(t.ad_soyad); return true; };
  istemciIp.blokPaylariniSifirla();
  process.env.TEKLIF_BLOK_TAVAN = '1000';
  process.env.TEKLIF_GUNLUK_TAVAN = String((await say()) + 1); // e-postaya bir teklif yeri var
  try {
    assert.strictEqual((await gonder('203.0.113.61', gecerliForm('T1-a'))).status, 302);
    for (let i = 0; i < 40 && !gidenler.length; i++) await bekle(25);
    assert.deepStrictEqual(gidenler, [ETIKET + ' T1-a'], 'tavan altında e-posta gider');
    // Tavan doldu: başka adresten gelen teklif yine KAYDEDİLİR (302), e-posta gönderilmez
    assert.strictEqual((await gonder('203.0.113.62', gecerliForm('T1-b', { sehir: 'Konya' }))).status, 302);
    assert.strictEqual((await pool.query('SELECT 1 FROM teklifler WHERE ad_soyad = $1', [ETIKET + ' T1-b'])).rowCount, 1, 'kayıt eklendi');
    await bekle(300);
    assert.deepStrictEqual(gidenler, [ETIKET + ' T1-a'], 'tavan üstü teklif için e-posta yok');
    // Eski (24 saati geçen) teklifler tavana sayılmaz: e-posta yeniden gider
    await pool.query(`UPDATE teklifler SET olusturma = now() - interval '25 hours' WHERE ad_soyad = ANY($1)`, [[ETIKET + ' T1-a', ETIKET + ' T1-b']]);
    assert.strictEqual((await gonder('203.0.113.63', gecerliForm('T1-c'))).status, 302);
    for (let i = 0; i < 40 && gidenler.length < 2; i++) await bekle(25);
    assert.deepStrictEqual(gidenler, [ETIKET + ' T1-a', ETIKET + ' T1-c']);
  } finally {
    bildirim.yeniTeklif = asilYeni;
    if (eski === undefined) delete process.env.TEKLIF_GUNLUK_TAVAN; else process.env.TEKLIF_GUNLUK_TAVAN = eski;
    if (eskiBlok === undefined) delete process.env.TEKLIF_BLOK_TAVAN; else process.env.TEKLIF_BLOK_TAVAN = eskiBlok;
    istemciIp.blokPaylariniSifirla();
  }
});

test('O1 IP bloğu payı: aynı /24 (IPv4) ve /56 (IPv6) bloğundan günde en çok N teklif; dolunca 429 + telefon, kayıt yok; başka blok etkilenmez', async () => {
  const eskiBlok = process.env.TEKLIF_BLOK_TAVAN;
  process.env.TEKLIF_BLOK_TAVAN = '2';
  istemciIp.blokPaylariniSifirla();
  try {
    assert.strictEqual((await gonder('198.51.100.5', gecerliForm('O1-a'))).status, 302);
    assert.strictEqual((await gonder('198.51.100.6', gecerliForm('O1-b'))).status, 302); // başka adres, aynı /24
    const r = await gonder('198.51.100.200', gecerliForm('O1-c', { sehir: 'Konya' }));
    assert.strictEqual(r.status, 429);
    assert.match(r.text, /Bu adresten kısa sürede çok fazla teklif geldi\./);
    assert.match(r.text, /<p class="alan-hata genel-hata" id="genel-hata" role="alert" tabindex="-1">[\s\S]*?<a class="satir-tel" href="tel:\+902122229695">/);
    assert.match(r.text, /name="sehir" value="Konya"/, 'girdiler korunur');
    assert.strictEqual((await pool.query('SELECT 1 FROM teklifler WHERE ad_soyad = $1', [ETIKET + ' O1-c'])).rowCount, 0);
    assert.strictEqual((await gonder('198.51.101.5', gecerliForm('O1-d'))).status, 302, 'komşu /24 ayrı blok');
    // IPv6: /56 içindeki farklı adresler aynı blok
    assert.strictEqual((await gonder('2001:db8:abcd:1200::1', gecerliForm('O1-e'))).status, 302);
    assert.strictEqual((await gonder('2001:db8:abcd:12ff::9', gecerliForm('O1-f'))).status, 302);
    assert.strictEqual((await gonder('2001:db8:abcd:1234::5', gecerliForm('O1-g'))).status, 429);
    assert.strictEqual((await gonder('2001:db8:abcd:1300::1', gecerliForm('O1-h'))).status, 302, 'sonraki /56 ayrı blok');
    // Pay 24 saat sonra yenilenir
    const gercek = Date.now;
    Date.now = () => gercek() + 25 * 60 * 60 * 1000;
    try { assert.strictEqual(istemciIp.blokPayiAl({ headers: {}, ip: '198.51.100.9' }, 2), true); } finally { Date.now = gercek; }
  } finally {
    if (eskiBlok === undefined) delete process.env.TEKLIF_BLOK_TAVAN; else process.env.TEKLIF_BLOK_TAVAN = eskiBlok;
    istemciIp.blokPaylariniSifirla();
  }
});

test('T1 e-posta tavanı: saatlik tavandan sonrası gönderilmez (false) ve günlüğe tek satır yazılır; süre dolunca yeniden gider', async () => {
  const bildirim = require('../lib/bildirim');
  const nodemailer = require('nodemailer');
  const kayitEnv = {};
  const ayar = { SMTP_HOST: 'smtp.invalid', SMTP_PORT: '587', SMTP_USER: 'u', SMTP_PASS: 'p', BILDIRIM_EPOSTA: 'y@example.invalid',
    SITE_URL: 'https://ornek.invalid', BILDIRIM_SAATLIK_TAVAN: '3' };
  for (const k of Object.keys(ayar)) { kayitEnv[k] = process.env[k]; process.env[k] = ayar[k]; }
  const asilTasiyici = nodemailer.createTransport, asilLog = console.log, asilSimdi = Date.now;
  let gonderilen = 0; const satirlar = [];
  nodemailer.createTransport = () => ({ sendMail: async () => { gonderilen++; } });
  console.log = (...a) => satirlar.push(a.join(' '));
  bildirim.tavaniSifirla();
  const t = { id: 1, ad_soyad: 'Ali', sehir: 'Ankara', tarih: new Date() };
  try {
    const sonuc = [];
    for (let i = 0; i < 6; i++) sonuc.push(await bildirim.yeniTeklif(t));
    assert.deepStrictEqual(sonuc, [true, true, true, false, false, false]);
    assert.strictEqual(gonderilen, 3);
    assert.strictEqual(satirlar.filter((s) => /Saatlik e-posta tavanı/.test(s)).length, 1, 'günlükte tek satır');
    Date.now = () => asilSimdi() + 61 * 60 * 1000;
    assert.strictEqual(await bildirim.yeniTeklif(t), true, '1 saat sonra yeniden gider');
  } finally {
    Date.now = asilSimdi; console.log = asilLog; nodemailer.createTransport = asilTasiyici;
    for (const [k, v] of Object.entries(kayitEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    bildirim.tavaniSifirla();
  }
});

test('şeffaf üst çubuk: yalnız tam ekran herolu ana sayfada (body.ust-seffaf), hero çubuğun altından başlar, kaydırınca dolu hâle döner', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'site.css'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'site.js'), 'utf8');
  // Sınıf sunucudan gelir; hero'su olmayan sayfalarda yok (bar dolu, içerik barın altında kalır)
  assert.match((await request(app).get('/')).text, /<body class="[^"]*\bust-seffaf\b/, 'ana sayfa şeffaf barlı');
  for (const yol of ['/calismalar', '/hakkimizda', '/iletisim', '/teklif', '/planla']) {
    assert.doesNotMatch((await request(app).get(yol)).text, /ust-seffaf/, yol + ': bar dolu kalır');
  }
  // Şeffaf hâl yalnız JS varken ve henüz kaymamışken (html.kaydi yok); JS yoksa bar dolu
  assert.match(css, /html\.js:not\(\.kaydi\) body\.ust-seffaf \.ust \{[^}]*background: transparent;/, 'başta zemin yok');
  assert.match(css, /html\.js body\.ust-seffaf \.ust \{[^}]*margin-bottom: calc\(-1 \* var\(--ust-h\) - 1px\);/, 'bar hero üstüne biner, yer kaplamaz');
  assert.match(css, /html\.js body\.ust-seffaf \.hero \{ min-height: 100vh; \}/, 'hero ekranın tamamı');
  assert.match(css, /@supports \(height: 100svh\) \{ html\.js body\.ust-seffaf \.hero \{ min-height: 100svh; \} \}/);
  assert.match(css, /html\.js body\.ust-seffaf \.hero-ic \{ padding-top: calc\(var\(--ust-h\) \+ 1px \+ 32px\); \}/, 'içerik barın altında başlar');
  // Okunaklılık: renksiz koyu gradyan (mavi katman yok), beyaz yazı, açık/koyu temada aynı; yumuşak geçiş
  assert.match(css, /\.ust::before \{[^}]*linear-gradient\(180deg, rgba\(12, 12, 12,[^}]*transition: opacity var\(--sure-hover\)/);
  assert.doesNotMatch(css.match(/html\.js body\.ust-seffaf \.ust::before \{[^}]*\}/)[0], /1238D6|var\(--mavi\)|18, 56, 214/i, 'mavi renk katmanı yok');
  assert.match(css, /html\.js\.kaydi body\.ust-seffaf \.ust::before \{ opacity: 0; \}/);
  assert.match(css, /html\.js:not\(\.kaydi\) body\.ust-seffaf \.ust \{[^}]*--yazi: var\(--beyaz\);[^}]*--b1-zemin: transparent; --b1-yazi: var\(--beyaz\);/, 'logo/menü/telefon/tema beyaz, Teklif iste zeminsiz');
  assert.match(css, /background-color var\(--sure-hover\) var\(--egri-arayuz\)/, 'dolu hâle .4 sn geçiş');
  // Eşik: şeffaf barlı sayfada 40 px (Taslak C), ötekilerde eski 8 px
  assert.match(js, /classList\.contains\('ust-seffaf'\) \? 40 : 8/);
  assert.match(js, /const v = scrollY > esik;/);
  // Footer ve diğer tam ekran düzenler --ust-h'ye bağlı kalır (bar yüksekliği değişirse birlikte)
  assert.match(css, /\.alt \{ min-height: calc\(100vh - var\(--ust-h\) - 1px\); \}/);
});

test('ana sayfa: og:image açılış yuvaları boşken sayfanın açıldığı hazır fotoğraf, büyük kart', async () => {
  const t = (await bosYuvalarla(() => request(app).get('/'))).text;
  assert.match(t, /<meta property="og:image" content="[^"]*\/img\/hero\/fethi\.webp">/);
  assert.match(t, /<meta name="twitter:card" content="summary_large_image">/);
  assert.ok(t.includes('src="/img/hero/fethi.webp"'), 'sayfadaki ilk hero görseli aynı dosya');
});

test('hero künyesi: telefonda aydınlık fotoğrafta okunsun diye koyu zemin ve gölge', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'site.css'), 'utf8');
  assert.match(css, /@media \(max-width: 767\.98px\) \{\s*\.hero-kunye \{[^}]*background: rgba\(var\(--golge\), \.72\);[^}]*text-shadow/);
  assert.match(css, /\.hero-kunye \{ order: -1;[^}]*color: rgba\(255, 255, 255, \.92\);/);
});

// ---------- Hero satır içi teklif formu ve üst bar düzeni ----------

const dosyaOku = (...p) => require('node:fs').readFileSync(require('node:path').join(__dirname, '..', ...p), 'utf8');
// Formdaki alan adları (sırayla, yinelenmeden)
const alanAdlari = (form) => [...new Set([...form.matchAll(/<(?:input|textarea|select)\b[^>]*?\sname="([^"]+)"/g)].map((m) => m[1]))];

test('hero satır içi form: GET /teklif, /teklif\'in beklediği alan adları, Ne için Etkinlik seçili; sağ panel yok', async () => {
  const { ETKINLIK_TURLERI } = require('../validators');
  const t = (await request(app).get('/')).text;
  const hero = t.match(/<section class="hero [\s\S]*?<\/section>/)[0];
  const kap = hero.match(/<div class="hero-teklif" data-hero-teklif-kap>[\s\S]*?<\/form>\s*<\/div>/)[0];
  assert.match(kap, /<a class="btn btn-1 hero-teklif-ac" href="\/teklif" data-hero-teklif>Teklif iste<\/a>/, 'JS yoksa düğme düz /teklif bağlantısı');
  const form = kap.match(/<form class="hero-teklif-form" id="hero-teklif-form" method="get" action="\/teklif"[^>]*>[\s\S]*?<\/form>/)[0];
  assert.deepStrictEqual(alanAdlari(form), ['etkinlik_turu', 'tarih', 'sehir'], 'alan adları /teklif GET sorgusuyla aynı');
  // Üç alanın da label'ı var (görsel olarak gizli), Devam bir gönder düğmesi, X ayrı düğme
  for (const [id, ad] of [['htf-tur', 'Ne için\\?'], ['htf-tarih', 'Ne zaman\\?'], ['htf-sehir', 'Hangi şehir\\?']]) {
    assert.match(form, new RegExp(`<label class="gizli" for="${id}">${ad}</label>`), id);
  }
  assert.match(form, /<button class="btn btn-1 htf-devam" type="submit"[^>]*>Devam<\/button>/);
  assert.match(form, /<button class="htf-kapat" type="button"[^>]*aria-label="Teklif formunu kapat" data-htf-kapat>/);
  // Ne için: teklif sayfasındaki türlerle aynı değerler; açılışta seçili düğme Etkinlik → 'Diğer' (hero'daki eşleme), görünen metin "Etkinlik"
  assert.deepStrictEqual([...form.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]), ETKINLIK_TURLERI);
  assert.match(form, /<option value="Diğer" selected>Etkinlik<\/option>/);
  assert.strictEqual((form.match(/ selected/g) || []).length, 1);
  assert.match(form, /<input id="htf-tarih" type="date" name="tarih" min="\d{4}-\d{2}-\d{2}">/);
  assert.match(form, /<input id="htf-sehir" name="sehir" maxlength="60"/);
  assert.doesNotMatch(form, /\srequired[\s>]/, 'tarih ve şehir zorunlu değil: teklif sayfası doğrular');
  // Telefon satırı formun hemen altında (aynı eylem kabında); sağ panel / dialog yok
  assert.match(hero, /<\/form>\s*<\/div>\s*<p class="hero-ara">ya da arayın: <a href="tel:\+902122229695">/);
  assert.doesNotMatch(t, /teklif-panel|data-teklif-panel|class="tp |tp-kutu/, 'sağdan açılan panel kalktı');
  assert.strictEqual((await request(app).get('/js/teklif-panel.js')).status, 404);
  assert.strictEqual((await request(app).get('/css/teklif-panel.css')).status, 404);
  // Her hero düğmesinin türü select'te var (basınca select o türe geçer: site.js heroSecici)
  for (const m of hero.matchAll(/data-hero-sec="[a-z]+" data-tur="([^"]+)"/g)) assert.ok(form.includes(`<option value="${m[1]}"`), m[1]);
});

test('hero formu → /teklif: Devam adresi üç alanı önceden doldurur; boş tarih / şehir sorun çıkarmaz', async () => {
  const q = { etkinlik_turu: 'Kongre / toplantı', tarih: '2031-05-15', sehir: 'Ankara' };
  assert.strictEqual('/teklif?' + new URLSearchParams(q).toString(), '/teklif?etkinlik_turu=Kongre+%2F+toplant%C4%B1&tarih=2031-05-15&sehir=Ankara');
  const t = await request(app).get('/teklif').query(q);
  assert.strictEqual(t.status, 200);
  assert.match(t.text, /<option[^>]*selected[^>]*>Kongre \/ toplantı|value="Kongre \/ toplantı"[^>]*checked/, 'etkinlik türü dolu');
  assert.match(t.text, /name="tarih"[^>]*value="2031-05-15"|value="2031-05-15"[^>]*name="tarih"/, 'tarih dolu');
  assert.match(t.text, /name="sehir"[^>]*value="Ankara"|value="Ankara"[^>]*name="sehir"/, 'şehir dolu');
  // Yalnız tür (tarih ve şehir boş bırakıldı): sayfa açılır, tür dolu
  const y = await request(app).get('/teklif').query({ etkinlik_turu: 'Diğer' });
  assert.strictEqual(y.status, 200);
  assert.match(y.text, /<option[^>]*selected[^>]*>Diğer|value="Diğer"[^>]*checked/);
  assert.strictEqual((await request(app).get('/teklif?etkinlik_turu=Diğer&tarih=&sehir=')).status, 200);
  // Geçersiz tarih sessizce yok sayılır
  const g = await request(app).get('/teklif').query({ etkinlik_turu: 'Uydurma', tarih: 'yarın', sehir: 'Bursa' });
  assert.strictEqual(g.status, 200);
  assert.doesNotMatch(g.text, /value="yarın"/);
});

test('hero satır içi form stili: genişleyen kap, sıralı belirme, telefonda aşağı açılma, hareket azaltma; üst barda menü solda, dolu barda mavi düğme', () => {
  const css = dosyaOku('public', 'css', 'site.css');
  assert.match(css, /html\.js \.hero-teklif \{[^}]*width: var\(--kw, auto\);[^}]*height: 56px;[^}]*overflow: hidden;/, 'kapalı: düğmenin genişliği');
  assert.match(css, /html\.js \.hero-teklif\.acik \{\s*width: var\(--fw, 920px\);/, 'açık: sağa uzar');
  assert.match(css, /html:not\(\.js\) \.hero-teklif-form \{ display: none; \}/, 'JS yokken form gizli, düğme düz bağlantı');
  assert.match(css, /calc\(\.2s \+ var\(--i, 0\) \* 45ms\)/, 'alanlar sırayla belirir');
  assert.match(css, /\.hero-eylem\.satir-acik \{ flex-direction: column;/, 'telefon satırı formun altına iner');
  assert.match(css, /@media \(max-width: 768px\) \{\s*\/\* Telefonda aşağı açılır[\s\S]*?height: var\(--fh, 292px\)/, 'telefonda yükseklik uzar');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*html\.js \.hero-teklif,[^}]*transition-duration: 1ms !important;/);
  const js = dosyaOku('public', 'js', 'site.js');
  assert.match(js, /function heroTeklif\(\)/);
  assert.match(js, /bul\('\[data-htf-tur\]'\)[\s\S]*?turSecimi\.value = d\.dataset\.tur/, 'hero düğmesi select\'i de değiştirir');
  assert.doesNotMatch(js + css, /data-teklif-panel|teklif-panel|\.tp-/, 'panel kalıntısı yok');
  assert.match(css, /\.ust \{[^}]*--b1-zemin: var\(--mavi\); --b1-yazi: var\(--beyaz\);/, 'dolu barda marka mavisi');
  assert.match(css, /html\.js:not\(\.kaydi\) body\.ust-seffaf \.ust \.ust-teklif \{ box-shadow: inset 0 0 0 1px rgba\(255, 255, 255/, 'şeffafta beyaz ince çerçeve');
  assert.match(css, /body\.ust-seffaf \.ust-zeplin \.zeplin-logo \{ opacity: 0; \}/);
  assert.match(css, /body\.ust-seffaf \.ust-zeplin \.zeplin-beyaz \{ opacity: 1; \}/);
  assert.match(css, /\.ust-menu \{ margin-left: clamp\(/, 'menü logonun yanında');
  assert.match(css, /\.ust-sag \{[^}]*margin-left: auto;/, 'sağ küme sağda');
  assert.ok(!/\.mini-(bant|form|alanlar|baslik)/.test(css), 'mini form stilleri silindi');
});

test('Teklif iste bağlantıları: üst bar, mobil çubuk, footer doğrudan /teklif; diğer sayfalarda panel ya da hero formu yok', async () => {
  const t = (await request(app).get('/')).text;
  assert.match(t, /<a class="btn btn-1 ust-teklif" href="\/teklif">Teklif iste<\/a>/);
  assert.match(t, /<a class="mobil-eylem-teklif" href="\/teklif">/);
  assert.match(t, /<li><a href="\/teklif">Teklif iste<\/a><\/li>/, 'footer');
  assert.match(t, /class="zeplin-beyaz" src="\/img\/ortak\/zeplin-logo-beyaz\.png"/);
  assert.strictEqual((await request(app).get('/img/ortak/zeplin-logo-beyaz.png')).status, 200);
  for (const yol of ['/calismalar', '/hakkimizda', '/iletisim', '/teklif', '/kvkk']) {
    const d = (await request(app).get(yol)).text;
    assert.doesNotMatch(d, /teklif-panel|data-teklif-panel|hero-teklif/, yol + ': panel / hero formu yok');
    assert.match(d, /<a class="btn btn-1 ust-teklif" href="\/teklif">Teklif iste<\/a>/, yol);
  }
});

test('POST /teklif JSON yanıtı kalktı: Accept: application/json olsa da olağan davranış (422 sayfa, bal küpü yönlendirme)', async () => {
  istemciIp.blokPaylariniSifirla();
  const bos = await request(app).post('/teklif').set('CF-Connecting-IP', '192.0.2.30').set('Sec-Fetch-Site', 'same-origin')
    .set('Accept', 'application/json').type('form').send({ ad_soyad: '', sehir: '', telefon: '', eposta: '', tarih: '', mesaj: '' });
  assert.strictEqual(bos.status, 422);
  assert.match(bos.headers['content-type'], /text\/html/, 'JSON değil, form sayfası');
  const bot = await request(app).post('/teklif').set('CF-Connecting-IP', '192.0.2.31').set('Sec-Fetch-Site', 'same-origin')
    .set('Accept', 'application/json').type('form').send(gecerliForm('P2-bot', { web_sitesi: 'http://spam.invalid' }));
  assert.strictEqual(bot.status, 302);
  assert.strictEqual(bot.headers.location, '/teklif/tesekkurler');
  istemciIp.blokPaylariniSifirla();
});
