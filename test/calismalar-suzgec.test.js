// Çalışmalar süzgecinin ölçeklenmesi (lib/calismalar-suzgec.js, views/calismalar.ejs, routes/site.js; tasarım özeti §11–12):
// yıllar ve türler kodda sabit değil, veriden gelir; site yıllarca güncellendikçe (2020+ yıllar, yeni türler) hiçbir şey birleşmez ya da
// açılıra saklanmaz: tür ve yıl tek satırlık yatay şeritlerde kayar, süzgecin yüksekliği değişmez.
// Model ve görünüm testleri sahte veriyle çalışır (veritabanına hiçbir şey yazılmaz); rota testleri gerçek veritabanını yalnız okur.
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
const gorselUrl = require('../lib/gorsel-url');
const { haritaHazirla } = require('../lib/harita');
const suzgec = require('../lib/calismalar-suzgec');
const { yilKirisi, turListesi, turAdi, TUR_GORUNEN, TUR_GORUNEN_DAR, YIL_GORUNEN, YIL_GORUNEN_DAR } = suzgec;

after(async () => { await pool.end(); });

const KOK = path.join(__dirname, '..');
const DOSYA = path.join(KOK, 'views', 'calismalar.ejs');
const aralik = (a, b, atla = []) => Array.from({ length: b - a + 1 }, (_, i) => a + i).filter((y) => !atla.includes(y));
const sayim = (yillar) => Object.fromEntries(yillar.map((y) => [y, (y * 7) % 23 + 1]));

// Sahte geniş veri: 2009–2030 (2010, 2021, 2022 boş) ve 8 tür
const GENIS_YIL = aralik(2009, 2030, [2010, 2021, 2022]);
const GENIS_TUR = { fuar: 140, etkinlik: 44, 'konser-sahne': 20, kurumsal: 12, lansman: 9, kongre: 7, dugun: 3, 'ic-mekan': 2 };
// Bugünkü gerçek veriye benzer: 2009–2019 (2010 boş), 3 tür
const GERCEK_YIL = aralik(2009, 2019, [2010]);

function ciz({ yillar, tur = { fuar: 83, etkinlik: 10, kurumsal: 3 }, filtre = {} }) {
  const turSayilari = { tumu: Object.values(tur).reduce((a, b) => a + b, 0), ...tur };
  return ejs.renderFile(DOSYA, {
    yol: '/calismalar', baslik: 'Örnek çalışmalar', firma, demo: false, siteUrl: '', gorselUrl, yonetici: null, bildirim: null,
    projeler: [], sonCalismalar: [], toplam: 0, sayfa: 1, sayfaSayisi: 1,
    filtre: { tur: '', sehir: '', yil: '', yilMin: '', yilMax: '', q: '', gorunum: 'izgara', ...filtre },
    sehirler: ['Bursa'], yillar: yillar.slice().reverse(), turSayilari, yilSayilari: sayim(yillar),
    sehirBilgi: { Bursa: { n: 4, ilk: 2012, son: 2018 } }, sehirOrnek: {}, haritaHazirla, suzgec,
  }, { views: [path.dirname(DOSYA)] });
}
const form = (html) => html.match(/<form class="suzgec kiris[\s\S]*?<\/form>/)[0];
const dugumler = (html) => [...form(html).matchAll(/<li style="--h: ([\d.]+); --i: \d+">\s*<(a|span) class="ks-dugum([^"]*)"(?: href="([^"]*)")?[^>]*aria-label="([^"]*)"/g)]
  .map((m) => ({ h: +m[1], bag: m[2] === 'a', sinif: m[3], href: (m[4] || '').replace(/&amp;/g, '&'), etiket: m[5] }));
const turSatiri = (f) => f.match(/<div class="tur-satir[\s\S]*?<\/ul>\s*<\/div>\s*<button[^>]*>[\s\S]*?<\/button>\s*<\/div>\s*<\/div>/)[0];
const seritKabi = (f, tur) => f.match(new RegExp(`<div class="ks-serit ks-serit-${tur}[^"]*"[\\s\\S]*?<div class="(?:ks-cerceve )?ks-serit-kap" data-ks-serit-kap>([\\s\\S]*?)<button class="ks-serit-ok" type="button" data-ks-serit-ok="1"`))[1];

// ---------- Model (saf işlevler) ----------

test('süzgeç modeli: görünür sayılar — tür şeridinde 3 (telefonda 2), kirişte 11 yıl (telefonda 6); eski eşikler yok', () => {
  assert.deepStrictEqual([TUR_GORUNEN, TUR_GORUNEN_DAR, YIL_GORUNEN, YIL_GORUNEN_DAR], [3, 2, 11, 6]);
  assert.ok(!('YIL_ESIK' in suzgec) && !('TUR_ESIK' in suzgec), 'birleştirme / açılır eşikleri kalktı');
});

test('süzgeç modeli: bugünkü veri (2009–2019) 11 düğüm; boş yıl iş yok olarak düğümde kalır, yol kirişle aynı genişlikte', () => {
  const k = yilKirisi({ yillar: GERCEK_YIL, yilSayilari: sayim(GERCEK_YIL) });
  assert.strictEqual(k.dugumler.length, 11);
  assert.strictEqual(k.birim, 11);
  assert.deepStrictEqual([k.ilk, k.son], [2009, 2019]);
  assert.strictEqual(k.dugumler[1].n, 0, '2010 boş');
  assert.strictEqual(k.enCok, Math.max(...Object.values(sayim(GERCEK_YIL))), 'çubuk ölçeği en büyük sayı');
  assert.ok(k.yol.startsWith('M0 1H110M0 13H110M0 13L5 1L10 13'));
  assert.ok(k.yol.endsWith('L105 1L110 13'));
});

test('süzgeç modeli: 22 yıl (2009–2030) birleşmez — her yıl kendi düğümü, kiriş yolu bütün yılları kapsar, ölçek tüm yılların en büyüğü', () => {
  assert.strictEqual(yilKirisi({ yillar: aralik(2009, 2026) }).dugumler.length, 18);
  const k = yilKirisi({ yillar: GENIS_YIL, yilSayilari: sayim(GENIS_YIL) });
  assert.strictEqual(k.dugumler.length, 22, 'aralık düğümü yok: 2009–2030 tek tek');
  assert.deepStrictEqual(k.dugumler.map((d) => d.ilk), aralik(2009, 2030));
  assert.ok(k.dugumler.every((d) => d.ilk === d.son && !('aralik' in d)));
  assert.strictEqual(k.birim, 22);
  assert.strictEqual(k.dugumler.find((d) => d.ilk === 2021).n, 0, 'aradaki boş yıl korunur');
  assert.ok(k.yol.startsWith('M0 1H220M0 13H220M0 13L5 1L10 13L15 1L20 13'), 'her düğüm bir panel');
  assert.ok(k.yol.endsWith('L215 1L220 13'), 'kiriş en yeni yıla kadar kesintisiz');
  assert.strictEqual(k.enCok, Math.max(...Object.values(sayim(GENIS_YIL))), 'ölçek görünür yıllar değil tüm yıllar');
  // Çok uzun aralık da birleşmez (kaydırılır)
  assert.strictEqual(yilKirisi({ yillar: [1990, 2026] }).dugumler.length, 37);
});

test('süzgeç modeli: seçim — tek yıl seçili; adresle verilen aralığın yılları "içerir" (arayüzde aralık düğümü yok)', () => {
  const temel = { yillar: GENIS_YIL, yilSayilari: sayim(GENIS_YIL) };
  const tek = yilKirisi({ ...temel, yil: '2011' });
  assert.deepStrictEqual(tek.dugumler.filter((d) => d.secili).map((d) => d.ilk), [2011]);
  assert.ok(!tek.dugumler.some((d) => d.icerir));
  const elle = yilKirisi({ ...temel, yilMin: '2014', yilMax: '2013' });
  assert.deepStrictEqual(elle.dugumler.filter((d) => d.icerir).map((d) => d.ilk), [2013, 2014], 'ters sıra düzelir');
  assert.ok(!elle.dugumler.some((d) => d.secili));
  assert.deepStrictEqual(yilKirisi({ ...temel, yil: '2015', yilMin: '2009', yilMax: '2011' }).dugumler.filter((d) => d.icerir).length, 0, 'tek yıl önce gelir');
});

test('süzgeç modeli: hatalı ve uç değerler — geçersiz yıl atlanır, sayı bilinmiyorsa null, boş veri', () => {
  const k = yilKirisi({ yillar: [0, 'abc', 3000, null, 2015, '2016'], yilSayilari: { 2015: 2, 2016: 3, abc: 9 } });
  assert.deepStrictEqual(k.dugumler.map((d) => d.ilk), [2015, 2016]);
  assert.strictEqual(yilKirisi({ yillar: [2015, 2016] }).dugumler[0].n, null, 'sayı bilinmiyorsa null (bağlantı kalır, çubuk çizilmez)');
  assert.deepStrictEqual(yilKirisi({}).dugumler, []);
  assert.deepStrictEqual(yilKirisi({ yillar: [], yilSayilari: { 2024: 5 } }).dugumler.map((d) => [d.ilk, d.n]), [[2024, 5]], 'yalnız sayımdan gelen yıl');
});

test('süzgeç modeli: türler veriden, çoktan aza; hepsi şeritte (açılıra ayrılan yok); seçili tür yalnız veride olan', () => {
  const uc = turListesi({ tumu: 96, kurumsal: 3, fuar: 83, etkinlik: 10 }, 'etkinlik');
  assert.deepStrictEqual(uc.turler.map((t) => t.ad), ['Fuar', 'Etkinlik', 'Kurumsal']);
  assert.deepStrictEqual([uc.secili, uc.seciliAd, uc.tumu], ['etkinlik', 'Etkinlik', 96]);
  assert.ok(!('fazla' in uc) && !('gorunen' in uc), 'görünen / fazla ayrımı kalktı');
  assert.strictEqual(turListesi({ fuar: 5, a: 4, b: 3 }).tumu, 12, 'tumu yoksa toplanır');
  const sekiz = turListesi({ tumu: 237, ...GENIS_TUR }, 'ic-mekan');
  assert.deepStrictEqual(sekiz.turler.map((t) => t.deger), ['fuar', 'etkinlik', 'konser-sahne', 'kurumsal', 'lansman', 'kongre', 'dugun', 'ic-mekan']);
  assert.deepStrictEqual([sekiz.secili, sekiz.seciliAd], ['ic-mekan', 'İc mekan']);
  assert.strictEqual(turListesi({ fuar: 1 }, 'uydurma').secili, '', 'veride olmayan tür seçilemez');
  assert.deepStrictEqual(turListesi({ b: 2, a: 2 }).turler.map((t) => t.deger), ['a', 'b'], 'eşitlikte ada göre');
  assert.deepStrictEqual(turListesi({ fuar: 1 }, '', { fuar: 'Fuar & Stand' }).turler[0].ad, 'Fuar & Stand', 'ad tablodan');
  assert.strictEqual(turAdi('fuar'), 'Fuar');
  assert.strictEqual(turAdi('ic-mekan_sahne'), 'İc mekan sahne', 'yeni türün adı değerden (Türkçe büyük harf)');
  assert.strictEqual(turAdi(''), '');
});

// ---------- Görünüm (sahte veriyle çizim) ----------

test('süzgeç görünümü: bugünkü veri — 11 yıl ve 3 tür masaüstünde kaymaz ("kayar" yok), telefonda kayar ("kayar-dar")', async () => {
  const html = await ciz({ yillar: GERCEK_YIL });
  const f = form(html);
  assert.match(f, /<form class="suzgec kiris" id="suzgec"/, 'eski kiris-genis yerleşimi yok');
  assert.match(f, /Yıl<span class="ks-aralik"> · 2009–2019<\/span>/);
  assert.match(f, /<div class="tur-satir kayar-dar" role="group" aria-label="Tür">/);
  assert.match(f, /<div class="ks-serit ks-serit-tur kayar-dar" data-ks-serit>/);
  assert.match(f, /<div class="ks-serit ks-serit-yil kayar-dar" data-ks-serit style="--yil-n: 11; --yil-g: 11; --yil-g-dar: 6">/, 'görünür sayılar modelden');
  const d = dugumler(html);
  assert.strictEqual(d.length, 11);
  assert.ok(!d[1].bag && /2010: kayıtlı çalışma yok/.test(d[1].etiket), 'boş yıl tıklanmaz');
  assert.ok(d.filter((x) => x.bag).every((x) => /[?&]yil=\d{4}/.test(x.href) && !/yil_min/.test(x.href)));
  assert.strictEqual(Math.max(...d.map((x) => x.h)), 1, 'en çok işi olan yıl tam boy');
  assert.match(f, /viewBox="0 0 110 14"/);
  assert.doesNotMatch(f, /data-tur-daha|tur-daha|ks-aralik-li/);
  assert.deepStrictEqual([...f.matchAll(/class="tur-levha[^"]*"[^>]*>([^<]+)<sup class="tur-adet">(\d+)</g)].map((m) => m[1] + m[2]),
    ['Tümü96', 'Fuar83', 'Etkinlik10', 'Kurumsal3']);
});

test('süzgeç görünümü: 2009–2030 ve 8 tür — tek satır: Tümü şerit dışında sabit, 8 tür şeritte, 22 yıl tek tek, kiriş bütün yıllarla kayar', async () => {
  const html = await ciz({ yillar: GENIS_YIL, tur: GENIS_TUR, filtre: { tur: 'fuar' } });
  const f = form(html);
  assert.match(f, /<form class="suzgec kiris" id="suzgec"/, 'yerleşim değişmez (tam satıra inme yok)');
  assert.match(f, /Yıl<span class="ks-aralik"> · 2009–2030<\/span>/, 'etiket veriden');
  // Tür: Tümü şeridin dışında, 8 türün hepsi kayan şeritte; oklar aria-label'lı düğme (form göndermez)
  const satir = turSatiri(f);
  assert.match(satir, /^<div class="tur-satir kayar kayar-dar" role="group" aria-label="Tür">\s*<a class="tur-levha tur-tumu" href="[^"]*">Tümü<sup class="tur-adet">237<\/sup><\/a>\s*<div class="ks-serit ks-serit-tur kayar kayar-dar" data-ks-serit>/);
  const turKap = seritKabi(f, 'tur');
  assert.doesNotMatch(turKap, /tur-tumu/, 'Tümü kaymaz');
  assert.deepStrictEqual([...turKap.matchAll(/<a class="tur-levha" href="[^"]*tur=([^&"#]+)/g)].map((m) => m[1]),
    ['fuar', 'etkinlik', 'konser-sahne', 'kurumsal', 'lansman', 'kongre', 'dugun', 'ic-mekan']);
  assert.match(turKap, /<a class="tur-levha" href="[^"]*" aria-current="true">Fuar<sup/);
  assert.match(satir, /<button class="ks-serit-ok" type="button" data-ks-serit-ok="-1" aria-label="Önceki türler">/);
  assert.match(satir, /<button class="ks-serit-ok" type="button" data-ks-serit-ok="1" aria-label="Sonraki türler">/);
  assert.doesNotMatch(f, /data-tur-daha|tur-daha|tur-kucuk/, '"+N tür" açılırı yok');
  // Yıl: 22 düğüm, aralık düğümü yok; ray kiriş çizimini de taşır (birlikte kayar)
  const d = dugumler(html);
  assert.strictEqual(d.length, 22);
  assert.ok(!/ks-aralik-li|ks-dugum aralik|yil_min/.test(f), 'aralık düğümü ve aralık bağlantısı yok');
  assert.ok(d.filter((x) => x.bag).every((x) => /[?&]yil=\d{4}/.test(x.href) && /tur=fuar/.test(x.href)), 'yıl bağlantısı türü korur');
  assert.ok(d.filter((x) => x.bag).every((x) => x.h > 0 && x.h <= 1), 'çubuk boyu 0–1 arası');
  assert.ok(!d.find((x) => /^2021/.test(x.etiket)).bag, 'aradaki boş yıl tıklanmaz');
  assert.match(f, /<div class="ks-serit ks-serit-yil kayar kayar-dar" data-ks-serit style="--yil-n: 22; --yil-g: 11; --yil-g-dar: 6">/);
  assert.match(seritKabi(f, 'yil'), /^\s*<div class="ks-ray">\s*<ol class="ks-yillar"[\s\S]*<\/ol>\s*<svg class="ks-kiris" viewBox="0 0 220 14"/);
  assert.match(f, /aria-label="Önceki yıllar"/);
  assert.match(f, /aria-label="Sonraki yıllar"/);
});

test('süzgeç görünümü: 4 tür ve 12 yıl masaüstünde kaymaya başlar; 3 tür ve 11 yıl başlamaz', async () => {
  const sinif = (f, ad) => f.match(new RegExp(`class="ks-serit ks-serit-${ad}([^"]*)"`))[1].trim();
  const dort = form(await ciz({ yillar: aralik(2009, 2020), tur: { fuar: 4, etkinlik: 3, kurumsal: 2, konser: 1 } }));
  assert.deepStrictEqual([sinif(dort, 'tur'), sinif(dort, 'yil')], ['kayar kayar-dar', 'kayar kayar-dar']);
  const uc = form(await ciz({ yillar: aralik(2009, 2019) }));
  assert.deepStrictEqual([sinif(uc, 'tur'), sinif(uc, 'yil')], ['kayar-dar', 'kayar-dar']);
  const az = form(await ciz({ yillar: aralik(2016, 2019), tur: { fuar: 4, etkinlik: 3 } }));
  assert.deepStrictEqual([sinif(az, 'tur'), sinif(az, 'yil')], ['', ''], 'telefonda da sığar: 2 tür, 4 yıl');
});

test('süzgeç görünümü: adresle verilen yıl aralığı korunur — yılları "içerir", "tüm yıllar" aralığı kaldırır, yıl tıklaması aralığı bırakır', async () => {
  const html = await ciz({ yillar: GENIS_YIL, tur: GENIS_TUR, filtre: { tur: 'kongre', yilMin: '2012', yilMax: '2013' } });
  const f = form(html);
  assert.match(f, /<input type="hidden" name="yil_min" value="2012">\s*<input type="hidden" name="yil_max" value="2013">/, 'il / arama aralığı korur');
  const d = dugumler(html);
  assert.deepStrictEqual(d.filter((x) => /\bicerir\b/.test(x.sinif)).map((x) => x.etiket.slice(0, 4)), ['2012', '2013']);
  assert.match(d.find((x) => x.etiket.startsWith('2012')).etiket, /\(seçili aralıkta\)$/);
  assert.ok(d.filter((x) => x.bag).every((x) => /[?&]yil=\d{4}/.test(x.href) && !/yil_min/.test(x.href)), 'tek yıla geçince aralık kalkar');
  const tumYillar = f.match(/<a class="ks-yil-tumu" href="([^"]*)"/)[1];
  assert.doesNotMatch(tumYillar, /yil/);
  assert.match(tumYillar, /tur=kongre/);
  assert.match(html, /<p class="sonuc-ozet">Kongre, 2012–2013 · <b>0<\/b> sonuç/);
  assert.match(f, /<span class="ks-etkin"> · 2 etkin<\/span>/);
  assert.ok([...f.matchAll(/class="tur-levha[^"]*" href="([^"]*)"/g)].every((m) => /yil_min=2012&amp;yil_max=2013/.test(m[1])), 'tür bağlantıları aralığı korur');
});

test('süzgeç biçemi ve davranışı: tek satır, kaydırma çubuğu yok, yaslama, en az çubuk boyu; site.js oklar / teker / sürükleme / azaltılmış hareket', () => {
  const css = fs.readFileSync(path.join(KOK, 'public', 'css', 'calismalar.css'), 'utf8');
  assert.doesNotMatch(css, /tur-daha|tur-kucuk|ks-aralik-li|\.aralik|kiris-genis/, 'eski açılır, aralık düğümü ve tam satır kiriş kuralları temizlendi');
  assert.match(css, /\.kiris \.tur-levhalari \{[^}]*flex-wrap: nowrap;/, 'tür satırı sarmaz');
  assert.match(css, /\.ks-serit-kap \{[^}]*overflow-x: auto;[^}]*scrollbar-width: none;[^}]*scroll-snap-type: x mandatory;/);
  assert.match(css, /\.ks-serit-kap::-webkit-scrollbar \{ display: none; \}/);
  assert.match(css, /\.ks-ray \{ direction: ltr; position: relative; width: calc\(var\(--yil-n\) \/ var\(--yil-gor\) \* 100%\); \}/, 'düğüm = şerit / görünür sayı');
  assert.match(css, /\.ks-cerceve \{ direction: rtl; \}/, 'JS\'siz de en yeni yıl sağda açılır');
  assert.match(css, /@media \(max-width: 480px\) \{[\s\S]*?--yil-gor: min\(var\(--yil-n\), var\(--yil-g-dar\)\);/);
  assert.match(css, /html\.js \.ks-serit\.kayar \.ks-serit-ok, html\.js \.ks-serit\.tasiyor \.ks-serit-ok \{ display: grid; \}/, 'oklar yalnız taşınca, JS varken');
  assert.match(css, /\.ks-cubuk \{[^}]*height: max\(calc\(var\(--h\) \* 100%\), calc\(min\(var\(--h\) \* 1000, 1\) \* 16\.5px\)\);/, 'işli yılda en az çubuk boyu, boş yılda 0');
  const js = fs.readFileSync(path.join(KOK, 'public', 'js', 'site.js'), 'utf8');
  const blok = js.match(/\(function seritler\(\) \{[\s\S]*?\r?\n  \}\)\(\);/)[0];
  assert.match(blok, /const davranis = azHareket \? 'auto' : 'smooth';/, 'azaltılmış harekette yumuşak kaydırma yok');
  assert.match(blok, /ok\.setAttribute\('aria-disabled', String\(kapali\)\)/, 'uçtaki ok aria-disabled');
  assert.match(blok, /serit\.classList\.toggle\('sol-var', tasar && sol > 1\);\s*serit\.classList\.toggle\('sag-var', tasar && sag > 1\);/, 'solma kaydırma konumuna göre');
  assert.match(blok, /e\.pointerType !== 'mouse'/, 'sürükleme yalnız fareyle (dokunmatik tarayıcının)');
  assert.match(blok, /kap\.addEventListener\('click', yut, \{ capture: true, once: true \}\);/, 'sürüklemeden sonra tıklama yutulur');
  assert.match(blok, /kap\.addEventListener\('scroll', iste, \{ passive: true \}\);/);
  assert.doesNotMatch(js, /data-tur-daha/, '"+N tür" açılırı kodu temizlendi');
});

// ---------- Rota (gerçek veritabanı, yalnız okuma) ----------

test('süzgeç rotası: yil_min / yil_max parametreli aralık süzmesi; ters sıra düzelir, tek yıl önceliklidir, geçersiz değer yok sayılır', async () => {
  const say = async (sql, d) => (await pool.query(sql, d)).rows[0].n;
  const toplam = async (yol) => +(await request(app).get(yol).expect(200)).text.match(/class="sonuc-sayisi">(\d+)/)[1];
  const n = await say('SELECT count(*)::int AS n FROM projeler WHERE yil BETWEEN $1 AND $2', [2012, 2014]);
  assert.strictEqual(await toplam('/calismalar?yil_min=2012&yil_max=2014'), n);
  assert.strictEqual(await toplam('/calismalar?yil_min=2014&yil_max=2012'), n, 'ters aralık');
  assert.strictEqual(await toplam('/calismalar?yil_min=2015'), await say('SELECT count(*)::int AS n FROM projeler WHERE yil >= 2015'));
  assert.strictEqual(await toplam('/calismalar?yil=2013&yil_min=2009&yil_max=2019'), await say('SELECT count(*)::int AS n FROM projeler WHERE yil = 2013'), 'tek yıl önce gelir');
  const hepsi = await say('SELECT count(*)::int AS n FROM projeler');
  for (const kotu of ["yil_min=2012'%20OR%201=1--", 'yil_min=abc', 'yil_max=99999', 'yil_min=1200', 'yil_min=2012&yil_min=2013x']) {
    const r = await request(app).get('/calismalar?' + kotu).expect(200);
    if (kotu.startsWith('yil_min=2012&')) continue; // ilk değer geçerli (tek())
    assert.match(r.text, new RegExp(`class="sonuc-sayisi">${hepsi} kayıtlı çalışma`), kotu);
  }
  assert.strictEqual(await toplam('/calismalar?yil_min=2012&yil_min=2013x'), await say('SELECT count(*)::int AS n FROM projeler WHERE yil >= 2012'));
});

test('süzgeç rotası: tür sayımı ve süzmesi veritabanındaki türlerden; bilinmeyen tür yok sayılır, sayfada tür kelimeleri veriyle aynı', async () => {
  const { rows } = await pool.query('SELECT tur, count(*)::int AS n FROM projeler GROUP BY tur ORDER BY n DESC, tur');
  const r = await request(app).get('/calismalar?tur=uydurma-tur').expect(200);
  const toplam = rows.reduce((a, x) => a + x.n, 0);
  assert.match(r.text, new RegExp(`class="sonuc-sayisi">${toplam} kayıtlı çalışma`), 'bilinmeyen tür süzmez');
  const sayfadaki = [...form(r.text).matchAll(/class="tur-(?:levha|kucuk)"[^>]*href="[^"]*tur=([^&"#]+)[^>]*>[^<]+<sup class="tur-adet">(\d+)/g)].map((m) => [m[1], +m[2]]);
  assert.deepStrictEqual(sayfadaki, rows.map((x) => [x.tur, x.n]));
  for (const { tur, n } of rows) {
    const s = await request(app).get('/calismalar?tur=' + encodeURIComponent(tur)).expect(200);
    assert.match(s.text, new RegExp(`class="sonuc-sayisi">${n} sonuç`), tur);
  }
});

test('süzgeç: geçersiz ?yil= aralığı ezmez, aralık ters gelirse takas edilir, turAdi prototip anahtarına kanmaz', async () => {
  const suz = require('../lib/calismalar-suzgec');
  const say = async (sql, d) => (await pool.query(sql, d)).rows[0].n;
  const toplam = async (yol) => +(await request(app).get(yol).expect(200)).text.match(/class="sonuc-sayisi">(\d+)/)[1];
  const beklenen = await say('SELECT count(*)::int AS n FROM projeler WHERE yil >= 2012 AND yil <= 2014');
  assert.strictEqual(await toplam('/calismalar?yil=abc&yil_min=2012&yil_max=2014'), beklenen);
  assert.strictEqual(await toplam('/calismalar?yil=3000&yil_min=2012&yil_max=2014'), beklenen);
  const r = await request(app).get('/calismalar?yil=abc&yil_min=2012&yil_max=2014').expect(200);
  assert.ok(!/abc/.test(r.text), 'geçersiz yıl sayfaya taşınmaz');
  assert.ok(!/2012–2012|2014–2014/.test(r.text));
  const a = suz.yilKirisi({ yillar: [2012, 2013, 2014], yilMin: 2014, yilMax: 2012 });
  const b = suz.yilKirisi({ yillar: [2012, 2013, 2014], yilMin: 2012, yilMax: 2014 });
  assert.deepStrictEqual(a.dugumler.map((d) => d.icerir), b.dugumler.map((d) => d.icerir));
  assert.ok(b.dugumler.some((d) => d.icerir));
  assert.strictEqual(suz.turAdi('constructor'), 'Constructor');
  assert.strictEqual(suz.turAdi('toString'), 'ToString');
});
