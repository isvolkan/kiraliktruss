// Çalışmalar kurulum haritası (Türkiye il haritası): veri eşlemesi, gerçek coğrafya, çıktı ve erişilebilirlik.
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { test, after } = require('node:test');
const assert = require('node:assert');
const ejs = require('ejs');
const request = require('supertest');
const app = require('../app');
const pool = require('../db/pool');
const firma = require('../config/firma');
const { SEHIR_IL, haritaHazirla } = require('../lib/harita');

const KOK = path.join(__dirname, '..');
const SVG = fs.readFileSync(path.join(KOK, 'public', 'img', 'harita', 'tr-iller.svg'), 'utf8');
const adres = (ek) => '/calismalar' + (ek.sehir ? '?sehir=' + encodeURIComponent(ek.sehir) : '') + '#suzgec';

after(async () => { await pool.end(); });

test('harita 1: il sınırları dosyası — 81 il, kamu malı kaynak notu, makul boyut, gerçek konumlar', () => {
  const kb = Buffer.byteLength(SVG) / 1024;
  assert.ok(kb > 30 && kb < 60, `dosya 30–60 KB arasında (${kb.toFixed(1)} KB)`);
  assert.match(SVG, /Natural Earth/);
  assert.match(SVG, /KAMU MALI \(public domain\)/);
  const iller = [...SVG.matchAll(/<path id="il-(\d\d)"[^>]*data-ad="([^"]+)" data-cx="([\d.-]+)" data-cy="([\d.-]+)"/g)];
  assert.strictEqual(iller.length, 81);
  const kodlar = iller.map((m) => m[1]).sort();
  assert.deepStrictEqual(kodlar, Array.from({ length: 81 }, (_, i) => String(i + 1).padStart(2, '0')), 'plaka kodları 01–81');
  assert.doesNotMatch(SVG, /<script|onload=|href="http/i);

  // Ağırlık merkezini enlem/boylama geri çevir (scripts/harita-uret.js projeksiyonu): gerçek şehirlerin yakınında olmalı
  const K = Math.cos(39 * Math.PI / 180), LON0 = 25.55, LAT0 = 42.3, B = 40;
  const konum = (kod) => { const m = iller.find((x) => x[1] === kod); return [LON0 + (+m[3]) / (K * B), LAT0 - (+m[4]) / B]; };
  const beklenen = { '34': ['İstanbul', 29.0, 41.1], '59': ['Tekirdağ', 27.4, 41.1], '16': ['Bursa', 29.1, 40.2], '35': ['İzmir', 27.6, 38.4],
    '42': ['Konya', 32.6, 37.9], '01': ['Adana', 35.3, 37.3], '06': ['Ankara', 32.8, 39.9], '65': ['Van', 43.4, 38.5], '07': ['Antalya', 30.7, 37.0] };
  for (const [kod, [ad, lon, lat]] of Object.entries(beklenen)) {
    const [x, y] = konum(kod);
    assert.ok(Math.abs(x - lon) < 1.3 && Math.abs(y - lat) < 0.9, `${ad}: (${x.toFixed(2)}, ${y.toFixed(2)}) gerçek konuma yakın olmalı`);
  }
  assert.strictEqual(iller.find((m) => m[1] === '59')[2], 'Tekirdağ');
});

test('harita 2: şehir→il sözlüğü — Çorlu Tekirdağ iline sayılır, il olmayan değerler haritaya konmaz', () => {
  assert.strictEqual(SEHIR_IL['Çorlu'].kod, '59');
  for (const dislanan of ['Uludağ', 'Türkmenistan', 'Çukurova']) assert.ok(!(dislanan in SEHIR_IL), dislanan + ' sözlükte yok');
  const bilgi = {
    'İstanbul': { n: 4, ilk: 2019, son: 2019 }, 'Çorlu': { n: 3, ilk: 2017, son: 2018 }, 'Konya': { n: 6, ilk: 2016, son: 2018 },
    'Uludağ': { n: 1, ilk: 2019, son: 2019 }, 'Türkmenistan': { n: 1, ilk: 2013, son: 2013 }, 'Çukurova': { n: 1, ilk: 2019, son: 2019 }, 'Bilinmeyen Yer': { n: 9, ilk: 2010, son: 2011 },
  };
  const h = haritaHazirla({ bilgi, secili: '', adres });
  assert.deepStrictEqual(h.veri.map((v) => v.kod), ['34', '42', '59']);
  const tekirdag = h.veri.find((v) => v.kod === '59');
  assert.strictEqual(tekirdag.etiket, 'Tekirdağ (Çorlu)');
  assert.strictEqual(tekirdag.sehir, 'Çorlu', 'süzgeç mevcut sehir değerini kullanır');
  assert.strictEqual(tekirdag.yil, '2017–2018');
  assert.strictEqual(h.veri.find((v) => v.kod === '34').yil, '2019', 'tek yıl tek yazılır');
  assert.strictEqual(h.toplam, 13);
  // Daire boyu: alanı iş sayısıyla orantılı (oran = karekök(n / en çok)); en çok işi olan il 1
  assert.strictEqual(h.veri.find((v) => v.kod === '42').oran, 1);
  assert.strictEqual(h.veri.find((v) => v.kod === '59').oran, +Math.sqrt(3 / 6).toFixed(3));
  // Yeri haritada olmayanlar dürüstçe sayılır: il olmayan adlar adıyla, şehirsizler sayıyla
  const d = haritaHazirla({ bilgi, secili: '', adres, toplamCalisma: 40 });
  assert.deepStrictEqual(d.disarida.map((x) => x.sehir), ['Bilinmeyen Yer', 'Çukurova', 'Türkmenistan', 'Uludağ']);
  assert.strictEqual(d.sehirsiz, 40 - 25, 'toplam − şehri yazılı kayıtlar');
  assert.strictEqual(h.sehirsiz, null, 'toplam verilmezse uydurulmaz');
  // Depo verilince İstanbul dışındaki illere yay; İstanbul dairesi depoya oturur
  const y = haritaHazirla({ bilgi, secili: '', adres, depo: firma.harita });
  assert.ok(y.depo && y.depo.px > 0 && y.depo.py > 0);
  assert.ok(!y.veri.find((v) => v.kod === '34').yay && y.veri.find((v) => v.kod === '34').depo);
  for (const kod of ['42', '59']) assert.match(y.veri.find((v) => v.kod === kod).yay, /^M[\d.]+ [\d.]+Q[\d.-]+ [\d.-]+ [\d.]+ [\d.]+$/);
  assert.ok(!h.veri.some((v) => v.yay), 'depo yoksa yay yok');
  // Seçili: bağlantı süzgeci kaldırır; seçili değilse süzer
  const s = haritaHazirla({ bilgi, secili: 'Konya', adres });
  assert.strictEqual(s.secili.kod, '42');
  assert.strictEqual(s.veri.find((v) => v.kod === '42').href, '/calismalar#harita');
  assert.match(s.veri.find((v) => v.kod === '34').href, /\/calismalar\?sehir=%C4%B0stanbul#harita/);
  // Aynı ile giden iki ham değer birleşir (ör. ileride "Tekirdağ" da girilirse)
  const kopya = SEHIR_IL['Tekirdağ']; SEHIR_IL['Tekirdağ'] = { kod: '59' };
  try {
    const b = haritaHazirla({ bilgi: { 'Çorlu': { n: 3, ilk: 2017, son: 2018 }, 'Tekirdağ': { n: 5, ilk: 2012, son: 2014 } }, secili: 'Tekirdağ', adres });
    assert.strictEqual(b.veri.length, 1); assert.strictEqual(b.veri[0].n, 8); assert.strictEqual(b.veri[0].yil, '2012–2018');
    assert.strictEqual(b.veri[0].sehir, 'Tekirdağ', 'bağlantı en çok kaydı olan değere gider'); assert.ok(b.veri[0].aktif);
  } finally { if (kopya) SEHIR_IL['Tekirdağ'] = kopya; else delete SEHIR_IL['Tekirdağ']; }
});

test('harita 3: /calismalar çıktısı — çerçevesiz harita, il şeridi (klavye yolu), daireler, yaylar, dürüst not, tek dosya, küçük JS', async () => {
  const r = await request(app).get('/calismalar');
  assert.strictEqual(r.status, 200);
  assert.match(r.text, /<div class="calismalar-ust haritali" id="harita">/, 'başlık + filtre + harita birlikte yerleşir; il bağlantılarının çapası');
  const alan = r.text.match(/<div class="harita-alan" data-harita>[\s\S]*?<\/nav>/);
  assert.ok(alan, 'harita alanı basıldı');
  assert.doesNotMatch(r.text, /class="harita-kutu"/, 'eski çerçeveli kutu yok');
  // Klavye / ekran okuyucu yolu: il şeridi; her il ad, sayı, yıl ve ne yapacağını söyler
  const serit = [...alan[0].matchAll(/<a class="hi-il( aktif)?" href="([^"]+)" data-kod="(\d\d)" aria-label="([^"]+)"[^>]*>([^<]+) <span class="hi-n">(\d+)<\/span>/g)]
    .map((m) => ({ href: m[2], kod: m[3], aria: m[4], ad: m[5], n: +m[6] }));
  assert.strictEqual(serit.length, 6);
  for (const ad of ['İstanbul', 'Bursa', 'İzmir', 'Konya', 'Adana', 'Çorlu']) assert.ok(serit.some((s) => s.ad === ad), ad + ' şeritte');
  for (let i = 1; i < serit.length; i++) assert.ok(serit[i - 1].n >= serit[i].n, 'şerit çoktan aza sıralı');
  const konya = serit.find((s) => s.ad === 'Konya');
  assert.match(konya.href, /^\/calismalar\?sehir=Konya#harita$/);
  assert.match(konya.aria, /^Konya: \d+ çalışma, \d{4}(–\d{4})? — bu ilin çalışmalarını göster$/);
  const tekirdag = serit.find((s) => s.kod === '59');
  assert.match(tekirdag.href, /sehir=%C3%87orlu#harita/, 'Tekirdağ → mevcut sehir=Çorlu süzgeci');
  assert.match(tekirdag.aria, /^Tekirdağ \(Çorlu\): /);
  for (const d of ['Uludağ', 'Türkmenistan', 'Çukurova']) assert.ok(!serit.some((s) => s.aria.includes(d)), d + ' haritaya konmamalı');
  const sonucSayisi = r.text.match(/class="sonuc-sayisi">(\d+) /)[1];
  assert.match(alan[0], new RegExp(`<a class="hi-il hi-tumu" href="\\/calismalar#harita" aria-current="true" aria-label="Tüm iller: ${sonucSayisi} çalışma">Tümü`));
  // Harita: şekiller ve daireler fare içindir (sekme sırasına girmez), SVG ekran okuyucuya tek anlamlı başlık verir
  assert.match(alan[0], /<svg class="harita-svg" viewBox="[^"]+" role="img" aria-labelledby="harita-svg-ad">\s*<title id="harita-svg-ad">Türkiye il haritası: 6 ilde kurulum; en çok [^<]+ Depo Beylikdüzü, İstanbul\.<\/title>/);
  assert.strictEqual((alan[0].match(/<a class="il-veri" href="[^"]+" tabindex="-1" data-kod="\d\d">/g) || []).length, 6);
  const isaret = [...alan[0].matchAll(/<a class="h-isaret( depo)?" href="[^"]+" tabindex="-1" data-kod="(\d\d)" style="--x: ([\d.]+)%; --y: ([\d.]+)%; --o: ([\d.]+);[^"]*"><b>(\d+)<\/b><\/a>/g)];
  assert.strictEqual(isaret.length, 6, 'her ile bir daire');
  assert.ok(isaret.every((m) => +m[5] > 0 && +m[5] <= 1), 'daire oranı 0–1');
  assert.strictEqual(isaret.filter((m) => m[1]).map((m) => m[2]).join(), '34', 'depo halkası İstanbul dairesinde');
  assert.match(alan[0], /<div class="harita-isaretler" aria-hidden="true">/);
  // Depodan 5 yay (İstanbul hariç), depo adı
  assert.strictEqual((alan[0].match(/<path class="h-yay" data-kod="\d\d" d="M[^"]+" pathLength="1"/g) || []).length, 5);
  assert.match(alan[0], /class="h-depo-ad"[^>]*>Depo · Beylikdüzü<\/span>/);
  // Tanıtım levhası ("Kurulum haritası" yazısı) 2026-12-01'de kaldırıldı: filtre başlığın hemen altına çıkar
  assert.doesNotMatch(r.text, /class="harita-levha"|Kurulum haritası<\/p>/);
  // Telefonda dokunma katmanı: il başına bir, görünen dairelerden önce
  assert.strictEqual((alan[0].match(/<a class="h-dokun" href="[^"]+" tabindex="-1" data-kod="\d\d" style="--x: [\d.]+%; --y: [\d.]+%"><\/a>/g) || []).length, 6);
  assert.ok(alan[0].lastIndexOf('class="h-dokun"') < alan[0].indexOf('class="h-isaret'), 'görünen noktalar dokunma alanlarının üstünde');
  assert.doesNotMatch(r.text, /şehir yok|il belirtmediği|dışarıda|yalnız kaydında|yeri işli|kaydında/, 'iç/veri eksikliği notu ziyaretçiye gösterilmez');
  // İl kartı (taslak 5): levhada değil, haritanın üstünde; seçili il yokken kapalı ve boş, önizleme ekran okuyucuya ikinci kez okunmaz
  const kart = alan[0].match(/<div class="harita-kart" data-harita-kart>[\s\S]*?<\/div>\s*<\/div>/);
  assert.ok(kart, 'seçili il yokken kart kapalı (acik/sabit yok)');
  assert.match(kart[0], /<div class="hk-govde hk-onizleme" data-hk-onizleme hidden aria-hidden="true"><\/div>/);
  assert.doesNotMatch(kart[0], /data-hk-sabit/, 'seçili il yokken sabit içerik yok');
  assert.ok(alan[0].indexOf('data-harita-kart') < alan[0].indexOf('<nav class="harita-iller"'), 'kart harita sahnesinde, il şeridinden önce');
  // Önizleme verisi: yalnız gerçek kayıtlar, satır içi JSON (çalıştırılmaz), küçük boy fotoğraf
  const veri = JSON.parse(r.text.match(/<script type="application\/json" id="harita-veri">([\s\S]*?)<\/script>/)[1]);
  assert.strictEqual(veri.length, 6);
  const kv = veri.find((v) => v.kod === '42');
  const gercek = (await pool.query("SELECT musteri FROM projeler WHERE sehir = 'Konya' ORDER BY yil DESC NULLS LAST, id DESC LIMIT 12")).rows.map((x) => x.musteri);
  assert.deepStrictEqual(kv.ornek.map((o) => o.ad), gercek, 'Konya önizlemesi: veritabanındaki tüm çalışmalar (en çok 12)');
  assert.ok(kv.ornek.every((o) => /^\/gorsel\/\d+\?boy=kucuk/.test(o.src)));
  // 81 il sınırı satır içi değil, önbelleklenen tek dosyadan; sayfa payı küçük
  assert.match(alan[0], /<use class="il-bos" href="\/img\/harita\/tr-iller\.svg#iller"\/>/);
  assert.ok(alan[0].length < 18000, 'sayfaya gömülen harita payı küçük (' + alan[0].length + ' bayt)');
  assert.strictEqual((r.text.match(/\/css\/harita\.css/g) || []).length, 1);
  assert.strictEqual((r.text.match(/\/js\/harita\.js/g) || []).length, 1);
  const svg = await request(app).get('/img/harita/tr-iller.svg');
  assert.strictEqual(svg.status, 200); assert.match(svg.headers['content-type'], /image\/svg\+xml/);
  const js = fs.readFileSync(path.join(KOK, 'public', 'js', 'harita.js'), 'utf8');
  assert.ok(Buffer.byteLength(js) < 11000, 'harita.js küçük (' + Buffer.byteLength(js) + ' bayt)');
  assert.doesNotMatch(js, /innerHTML/, 'önizleme textContent ile kurulur');
});

test('harita 4: seçili il — şeritte kobalt levha (aria-current), haritada vurgu, levhada sayı + gerçek çalışmalar; haritada olmayan yer dürüstçe belirtilir', async () => {
  const r = await request(app).get('/calismalar?sehir=Konya');
  const alan = r.text.match(/<div class="harita-alan"[\s\S]*?<\/nav>/)[0];
  assert.match(alan, /<a class="hi-il aktif" href="\/calismalar#harita" data-kod="42" aria-label="Konya: \d+ çalışma, [^"]*\(seçili; süzgeci kaldır\)" aria-current="true">Konya/);
  assert.match(alan, /<a class="hi-il hi-tumu" href="\/calismalar#harita" aria-label="Tüm iller: \d+ çalışma — süzgeci kaldır">Tümü/);
  assert.match(alan, /<a class="il-veri aktif" href="\/calismalar#harita" tabindex="-1" data-kod="42">/);
  assert.match(alan, /class="il-vurgu secili"/);
  assert.match(alan, /<path class="h-yay aktif" data-kod="42"/);
  assert.strictEqual((alan.match(/class="hi-il aktif"/g) || []).length, 1, 'tek seçili il');
  // Seçili ilin kartı sunucuda açık ve sabit: plaka, il, sayı + yıl, gerçek çalışmalar, "Tüm illere dön"
  const kart = r.text.match(/<div class="harita-kart acik sabit" data-harita-kart>[\s\S]*?<div class="hk-govde hk-onizleme"/);
  assert.ok(kart, 'seçili il kartı açık gelir (JS gerekmez)');
  assert.match(kart[0], /<p class="hk-ust"><span class="hk-plaka" aria-hidden="true">42<\/span><span class="hk-il">Konya<\/span><span class="hk-sayi"><b>\d+<\/b> çalışma · \d{4}/);
  assert.strictEqual((kart[0].match(/<li><a href="\/calismalar\/\d+"><img src="\/gorsel\/\d+\?boy=kucuk/g) || []).length, 6, 'Konya: tüm çalışmalar, küçük fotoğraf');
  assert.match(kart[0], /<a class="bag-ok" href="\/calismalar#harita">Tüm illere dön<\/a>/);
  assert.match(r.text, /class="sonuc-sayisi">\d+ sonuç/);

  const u = await request(app).get('/calismalar?sehir=' + encodeURIComponent('Uludağ'));
  assert.doesNotMatch(u.text, /il-vurgu secili/);
  // Haritada olmayan yer: kart açılmaz; seçim filtrede ve sonuç satırında dürüstçe görünür
  assert.match(u.text, /<div class="harita-kart" data-harita-kart>/);
  assert.match(u.text, /<span class="ks-deger" aria-hidden="true">Uludağ<\/span>/);
  assert.match(u.text, /<option selected>Uludağ<\/option>/);
  assert.match(u.text, /<a class="hi-il hi-tumu" href="\/calismalar#harita" aria-label="Tüm iller: \d+ çalışma — süzgeci kaldır">/);
});

test('harita 5: şablon birim testi — veri yoksa harita basılmaz, yalnız gerçek iller çizilir, planlayıcı bayrağı, tek il', async () => {
  const ortak = {
    baslik: 'Örnek çalışmalar', firma, demo: false, yol: '/calismalar', siteUrl: '', gorselUrl: (p, k) => '/gorsel/' + p.id + (k ? '?boy=kucuk' : ''),
    projeler: [], toplam: 12, sayfa: 1, sayfaSayisi: 1, filtre: { tur: '', sehir: '', yil: '', q: '', gorunum: 'izgara' },
    sehirler: ['Adana', 'Bilinmeyen Yer', 'Çukurova', 'Konya', 'Türkmenistan', 'Uludağ'],
    sehirBilgi: { Adana: { n: 2, ilk: 2015, son: 2015 }, Konya: { n: 10, ilk: 2016, son: 2018 }, 'Uludağ': { n: 5, ilk: 2019, son: 2019 },
      'Türkmenistan': { n: 4, ilk: 2013, son: 2013 }, 'Çukurova': { n: 3, ilk: 2019, son: 2019 }, 'Bilinmeyen Yer': { n: 9, ilk: 2010, son: 2010 } },
    sehirOrnek: { Konya: [{ id: 7, musteri: 'Örnek A', etkinlik: 'Fuar', sehir: 'Konya', yil: 2018, v: 1 }] },
    haritaHazirla, yillar: [2019, 2018], turSayilari: { tumu: 40, fuar: 30, etkinlik: 6, kurumsal: 4 },
  };
  const sablon = path.join(KOK, 'views', 'calismalar.ejs');
  const html = await ejs.renderFile(sablon, ortak);
  const serit = [...html.matchAll(/<a class="hi-il" href="[^"]+" data-kod="(\d\d)" aria-label="([^":]+):/g)].map((m) => m[2]);
  assert.deepStrictEqual(serit, ['Konya', 'Adana'], 'yalnız gerçek iller, çoktan aza');
  assert.match(html, /--o: 1;[^"]*"><b>10<\/b>/, 'en çok işi olan il tam boy daire');
  assert.match(html, new RegExp(`--o: ${+Math.sqrt(2 / 10).toFixed(3)};[^"]*"><b>2<\\/b>`), 'daire alanı sayıyla orantılı');
  assert.doesNotMatch(html, /şehir yok|dışarıda|il belirtmediği/, 'eksiklik notu yok');
  assert.doesNotMatch(html, /href="\/planla"/);
  const onizleme = JSON.parse(html.match(/id="harita-veri">([\s\S]*?)<\/script>/)[1]);
  assert.deepStrictEqual(onizleme.find((v) => v.kod === '42').ornek, [{ id: 7, ad: 'Örnek A', ek: 'Fuar', yil: 2018, src: '/gorsel/7?boy=kucuk' }]);
  // JSON içindeki "<" kaçırılır: veri betik etiketini kapatamaz
  const kotu = await ejs.renderFile(sablon, { ...ortak, sehirOrnek: { Konya: [{ id: 8, musteri: '</script><b>x', sehir: 'Konya', yil: 2018 }] } });
  assert.doesNotMatch(kotu.match(/id="harita-veri">([\s\S]*?)<\/script>/)[1], /</);

  // Tüm şehirler il olmayan değerlerse harita hiç basılmaz (boş alan yok), başlık tek sütun
  const bos = await ejs.renderFile(sablon, { ...ortak, sehirBilgi: { 'Uludağ': { n: 5, ilk: 2019, son: 2019 } } });
  assert.doesNotMatch(bos, /class="harita-alan"/);
  assert.match(bos, /<div class="calismalar-ust">/);
  // Tek il: tek daire, tam boy
  const tek = await ejs.renderFile(sablon, { ...ortak, sehirBilgi: { Konya: { n: 7, ilk: 2016, son: 2018 } } });
  assert.strictEqual((tek.match(/class="h-isaret/g) || []).length, 1);
  assert.match(tek, /--o: 1;/);
});

test('harita 6: CSS — yalnız sitenin renk değişkenleri, gölge/gradyan yok, koyu tema, azaltılmış hareket, yerleşim', () => {
  const css = fs.readFileSync(path.join(KOK, 'public', 'css', 'harita.css'), 'utf8');
  assert.doesNotMatch(css, /box-shadow|text-shadow|drop-shadow|gradient\(/i, 'gölgesiz, gradyansız');
  assert.match(css, /vector-effect: non-scaling-stroke/);
  assert.match(css, /html\[data-tema="koyu"\] \.harita-alan/);
  assert.match(css, /prefers-reduced-motion: no-preference/, 'yay çizimi ve daire belirmesi yalnız harekete izin varsa');
  assert.doesNotMatch(css.replace(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}/g, '').replace(/animation: none;/g, ''), /animation:/, 'animasyon yalnız no-preference içinde (view transition köprüsü hariç: animation: none)');
  assert.match(css, /\.hi-il:focus-visible/);
  assert.match(css, /\.hi-il\[aria-current\] \{ background: var\(--mavi\); color: var\(--beyaz\); \}/, 'seçili il kobalt levha');
  assert.match(css, /grid-template-areas: "bas harita" "suzgec harita";/, '1200+: başlık ve filtre solda, harita sağda');
  assert.match(css, /grid-template-areas: "bas" "harita" "suzgec";/, 'telefon: başlık, harita, filtre');
  assert.match(css, /\.harita-kart > \.hk-govde \{ grid-area: 1 \/ 1;/, 'önizleme sabit içerikle aynı hücrede: iller arasında kart kapanıp açılmaz');
  // İl kartı haritanın alt kenarına yaslı, sağ altta; aşağıdan açılır; kapanışta görünürlük en son düşer
  assert.match(css, /\.harita-kart, \.harita-kart\.sabit \{[^}]*position: absolute;[^}]*right: 0; bottom: -14px;/);
  assert.match(css, /clip-path: inset\(100% 0 0 0\)/);
  assert.match(css, /\.harita-kart\.acik \{ visibility: visible; clip-path: inset\(0\);/);
  assert.match(css, /visibility 0s linear 250ms/);
  assert.strictEqual((css.match(/#[0-9a-fA-F]{3,6}\b/g) || []).length, 0, 'sabit renk yok: yalnız değişkenler');
});

test('harita 7: aç / kapat — JS varken kapalı açılır (yalnız düğme), düğme harita + il şeridini birlikte denetler, seçim hatırlanır', async () => {
  const r = await request(app).get('/calismalar');
  // Düğme DOM'da panellerden önce (açınca Tab içeriğe girer); sunucu kapalı durumu yazar (JS yoksa CSS düğmeyi gizler, ikisi açık kalır)
  assert.match(r.text, /<button class="harita-dugme" type="button" aria-controls="harita-sahne harita-serit" aria-expanded="false" data-harita-dugme>[\s\S]*?<span data-harita-dugme-yazi>Haritada gör<\/span><\/button>\s*<div class="harita-sahne" id="harita-sahne">/);
  assert.match(r.text, /<div class="harita-serit" id="harita-serit">\s*<div class="harita-serit-ic">\s*<nav class="harita-iller"/, 'il şeridi kendi katlanan panelinde');
  const css = fs.readFileSync(path.join(KOK, 'public', 'css', 'harita.css'), 'utf8');
  assert.match(css, /html\.js:not\(\.harita-acik\) :is\(\.harita-sahne, \.harita-serit\) \{ grid-template-rows: 0fr; visibility: hidden; \}/, 'yalnız JS varken sahne ve şerit birlikte kapanır (D-18 ızgara katlanması, görünmez)');
  assert.match(css, /\.harita-dugme \{\s*display: none;/, 'JS yoksa düğme yok');
  assert.match(css, /html\.js \.harita-dugme \{ display: inline-flex; \}/);
  assert.match(css, /html\.js:not\(\.harita-acik\):not\(\.harita-kapaniyor\) \.calismalar-ust\.haritali \{\s*grid-template-rows: auto auto; grid-template-areas: "bas harita" "suzgec suzgec";/, 'kapalıyken filtre tam genişlik');
  // Seçim çizimden önce uygulanır (sıçrama yok); düğme sınıfı, aria-expanded ve kaydı birlikte değiştirir
  const erken = fs.readFileSync(path.join(KOK, 'public', 'js', 'erken.js'), 'utf8');
  assert.match(erken, /localStorage\.getItem\('kt-harita'\) === 'acik'\) k\.classList\.add\('harita-acik'\)/);
  const js = fs.readFileSync(path.join(KOK, 'public', 'js', 'harita.js'), 'utf8');
  assert.match(js, /H\.toggle\('harita-acik', a\)/);
  assert.match(js, /localStorage\.setItem\('kt-harita'/);
  assert.match(js, /setAttribute\('aria-expanded'/);
});

test('harita 8: harita animasyonu — G-01 perde + D-18 ızgara katlanması, kapalıyken inert, reduced-motion anlık, yaylar her açılışta yeniden çizilir', () => {
  const css = fs.readFileSync(path.join(KOK, 'public', 'css', 'harita.css'), 'utf8');
  const ortak = fs.readFileSync(path.join(KOK, 'public', 'css', 'calismalar.css'), 'utf8');
  assert.match(ortak, /\.calismalar \{ --perde-sure: \.6s; --perde-egri: cubic-bezier\(\.77, 0, \.18, 1\); \}/, 'atlas G-01 eğrisi, .6 s');
  assert.match(css, /\.harita-sahne, \.harita-serit \{ display: grid;[^}]*grid-template-rows: 1fr; \}/, 'D-18: açık 1fr');
  assert.match(css, /html\.js:not\(\.harita-acik\) :is\(\.harita-ic, \.harita-serit-ic\) \{ overflow: hidden; clip-path: inset\(0 0 100% 0\); \}/, 'G-01: yukarıdan aşağı perde');
  assert.match(css, /\.harita-ic, \.harita-serit-ic \{[^}]*clip-path: inset\(-16px\);/, 'açık: perde tam açık, taşan halkalar kırpılmaz');
  // Geçişler yalnız harekete izin varsa; kapanışta visibility en son düşer
  const blok = css.match(/@media \(prefers-reduced-motion: no-preference\) \{\s*\.harita-sahne, \.harita-serit \{ transition:[\s\S]*?\n\}/)[0];
  assert.match(blok, /grid-template-rows var\(--perde-sure, \.6s\)[^;]*visibility 0s linear var\(--perde-sure, \.6s\)/);
  assert.match(blok, /\.harita-ic, \.harita-serit-ic \{ transition: clip-path/);
  assert.match(css, /html:not\(\.js\) \.h-yay, html\.harita-acik \.h-yay \{[^}]*animation: h-ciz/, 'yaylar harita açılınca yeniden çizilir');
  assert.match(css, /html\.vt-suzgec #suzgec \{ view-transition-name: suzgec-kutu; \}/);
  const js = fs.readFileSync(path.join(KOK, 'public', 'js', 'harita.js'), 'utf8');
  assert.match(js, /querySelectorAll\('\.harita-sahne, \.harita-serit'\)[^\n]*toggleAttribute\('inert', !a\)/, 'kapalı sahne ve il şeridi inert');
  assert.match(js, /document\.startViewTransition/);
  assert.match(js, /prefers-reduced-motion: reduce/);
  assert.match(js, /H\.add\('harita-kapaniyor'\)/, 'kapanış: önce sahne katlanır, sonra yerleşim geçişi');
  // Kapanış toplamı ≈ .8 s: katlanma .4 s (zamanlayıcı hemen ardından) + yerleşim geçişi .32 s
  assert.match(css, /html\.harita-kapaniyor \.harita-alan \{ --perde-sure: \.4s; \}/);
  assert.match(css, /html\.vt-suzgec:not\(\.harita-acik\)::view-transition-group\(suzgec-kutu\) \{ animation-duration: \.32s; \}/);
  assert.match(js, /H\.remove\('harita-kapaniyor'\); \}\); \}, 410\)/);
});

test('suzgec aç/kapa: düğme üst satırda, gövde katlanır; seçim hatırlanır; yerinde güncelleme düğmeye dokunmaz', async () => {
  const r = await request(app).get('/calismalar');
  // Sunucu açık yazar (JS yoksa CSS düğmeyi gizler, filtre açık kalır)
  assert.match(r.text, /<div class="ks-ust">[\s\S]*?<button class="ks-dugme" type="button" aria-controls="suzgec-icerik" aria-expanded="true" data-suzgec-dugme>[\s\S]*?<span data-suzgec-dugme-yazi>Filtreyi gizle<\/span><\/button>\s*<\/div>/);
  assert.match(r.text, /<div class="ks-sar" id="suzgec-icerik" data-suzgec-sar>\s*<div class="ks-ic">\s*<div class="tur-satir/);
  assert.doesNotMatch(r.text, /suzgec-kapali/, 'sunucu sınıfı yazmaz; erken.js yazar');
  // Etkin filtre varken de üst satırda temizle bağlantısı + düğme
  const f = await request(app).get('/calismalar?sehir=Konya');
  assert.match(f.text, /<a class="ks-temizle"[^>]*>Filtreleri temizle<\/a>\s*[\s\S]*?<button class="ks-dugme"/);
  const css = fs.readFileSync(path.join(KOK, 'public', 'css', 'calismalar.css'), 'utf8');
  assert.match(css, /\.ks-sar \{[^}]*grid-template-rows: 1fr; \}/, 'D-18: açık 1fr');
  assert.match(css, /html\.js\.suzgec-kapali \.ks-sar \{ grid-template-rows: 0fr; visibility: hidden; \}/, 'kapalı: 0fr, görünmez');
  assert.match(css, /html\.js\.suzgec-kapali \.ks-ic \{ overflow: hidden; clip-path: inset\(0 0 100% 0\); \}/, 'G-01 perde');
  assert.match(css, /html\.js \.ks-dugme \{ display: inline-flex; \}/);
  assert.match(css, /\.ks-dugme \{\s*display: none;/, 'JS yoksa düğme yok');
  assert.match(css, /\.ks-ic > \* \{ transition: opacity \.35s ease-out calc\(\.2s \+ var\(--s, 0\) \* 60ms\)/, 'içte 60 ms sıra gecikmesi');
  assert.doesNotMatch(css, /box-shadow|text-shadow|drop-shadow/i, 'gölgesiz');
  const erken = fs.readFileSync(path.join(KOK, 'public', 'js', 'erken.js'), 'utf8');
  assert.match(erken, /localStorage\.getItem\('kt-suzgec'\) === 'kapali'\) k\.classList\.add\('suzgec-kapali'\)/);
  const site = fs.readFileSync(path.join(KOK, 'public', 'js', 'site.js'), 'utf8');
  assert.match(site, /H\.toggle\('suzgec-kapali'\)/);
  assert.match(site, /localStorage\.setItem\('kt-suzgec'/);
  assert.match(site, /setAttribute\('aria-expanded'/);
  assert.match(site, /sar\.setAttribute\('inert', ''\)/);
  const yerinde = fs.readFileSync(path.join(KOK, 'public', 'js', 'calismalar-yerinde.js'), 'utf8');
  assert.match(yerinde, /const DUGME = '\[data-suzgec-dugme\]';/, 'üst satır eşitlemesi düğmeyi dışarıda bırakır');
  assert.doesNotMatch(yerinde, /eUst\.replaceChildren/, 'üst satır topluca ezilmez');
});
