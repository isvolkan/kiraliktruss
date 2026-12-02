// Taslak 2 — İşçi A arayüz düzeltmeleri testleri:
// 1) Hakkımızda gösterisi sabit denetim sınıfları ve CSS kuralları
// 2) Ok simgelerinin azaltılması (kartlarda/telefonlarda/ikincil bağlantılarda/footer'da yok; yalnız birincil eylem ve dış bağlantıda)
// (Çalışmalar kurulum haritası testleri: test/harita.test.js)
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { test, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const app = require('../app');
const pool = require('../db/pool');

const KOK = path.join(__dirname, '..');

after(async () => {
  await pool.end();
});

test('arayüz 1: Hakkımızda gösterisinde sabit yerleşim, ok / çerçeveli düğme yok, sayaç + Durdur metin düğmesi var', async () => {
  const r = await request(app).get('/hakkimizda');
  assert.strictEqual(r.status, 200);
  const fig = r.text.match(/<figure class="hakkinda-foto gosteri"[\s\S]*?<\/figure>/)[0];
  assert.match(fig, /class="kart-foto gosteri-sahne"/);
  assert.match(fig, /class="gosteri-alt"/);
  assert.match(fig, /<figcaption class="gosteri-kunye"><b class="gosteri-isim" title="[^"]+"><a href="\/calismalar\/\d+">[^<]+<\/a><\/b><span class="gosteri-ek" title="[^"]*">[^<]*<\/span><\/figcaption>/);
  // Taslak 3: oklar ve çerçeveli Duraklat kalktı; künye solda, sağda "01 / 12" sayaç + çerçevesiz "Durdur" (WCAG 2.2.2), altında süre çizgisi
  assert.match(fig, /<div class="gosteri-denetim">\s*<span class="gosteri-sayac" aria-hidden="true">01 \/ \d{2}<\/span>\s*<button class="gosteri-durdur" type="button" data-duraklat aria-label="Gösteriyi durdur">Durdur<\/button>/);
  assert.doesNotMatch(fig, /kare-dugme|gosteri-yon|gosteri-oklar|data-yon=|ok-svg/, 'gösteride ok ve kare düğme yok');
  assert.match(fig, /<\/div>\s*<span class="gosteri-cizgi" aria-hidden="true">/, 'süre çizgisi denetim satırının altında');

  const css = fs.readFileSync(path.join(KOK, 'public', 'css', 'sayfa.css'), 'utf8');
  assert.match(css, /\.gosteri-sahne\s*\{[^}]*aspect-ratio:\s*4\s*\/\s*3/, 'sabit 4:3 sahne');
  assert.match(css, /\.hakkinda-foto \.kart-foto img\s*\{[^}]*height:\s*110%[^}]*top:\s*-10%[^}]*object-fit:\s*cover/, 'filigran kırpma + cover korundu');
  assert.match(css, /\.gosteri-isim\s*\{[^}]*white-space:\s*nowrap[^}]*text-overflow:\s*ellipsis/, 'başlık tek satır üç nokta');
  assert.match(css, /\.gosteri-denetim\s*\{[^}]*flex-wrap:\s*nowrap/, 'denetimler alt satıra düşmez');
  assert.match(css, /\.gosteri-sayac\s*\{[^}]*width:\s*7ch[^}]*13px[^}]*letter-spacing:\s*\.08em[^}]*tabular-nums/, 'sayaç sabit genişlik + tabular-nums');
  assert.match(css, /\.gosteri-durdur\s*\{[^}]*min-width:\s*7ch[^}]*border:\s*0[^}]*12px/, 'Durdur/Oynat çerçevesiz, 12 px, sabit genişlik');
  assert.match(css, /\.gosteri-cizgi\s*\{[^}]*height:\s*4px[^}]*scaleY\(\.5\)/, 'süre çizgisi 2 px, üstüne gelince 4 px');
  const js = fs.readFileSync(path.join(KOK, 'public', 'js', 'gosteri.js'), 'utf8');
  assert.match(js, /e\.clientX - r\.left < r\.width \/ 2 \? -1 : 1/, 'fotoğrafın sol / sağ yarısı geri / ileri');
  assert.match(js, /ArrowRight[\s\S]*ArrowLeft/, 'klavye okları');
  assert.match(js, /fig\.addEventListener\('mouseenter'/, 'fare üstteyken durur');
});

test('arayüz 2: çalışma kartı şablonunda ok yok; sitede oklar yalnız birincil eylem, dış bağlantı ve yön denetimlerinde', async () => {
  const kartEjs = fs.readFileSync(path.join(KOK, 'views', 'parca', 'kart.ejs'), 'utf8');
  assert.doesNotMatch(kartEjs, /include\(['"](?:parca\/)?ok['"]|ok-svg|class="ok"/, 'kart.ejs içinde ok yok');

  const ana = (await request(app).get('/')).text;
  const anaMain = ana.match(/<main[\s\S]*?<\/main>/)[0];
  const anaFooter = ana.match(/<footer[\s\S]*?<\/footer>/)[0];
  assert.strictEqual((anaFooter.match(/class="ok-svg"/g) || []).length, 0, 'footer içinde ok yok');
  // Şerit kartlarında ok yok
  const serit = anaMain.match(/<ul class="serit-ray">[\s\S]*?<\/ul>/)[0];
  assert.strictEqual((serit.match(/class="ok-svg"/g) || []).length, 0, 'ana sayfa şerit kartlarında ok yok');
  // Hero telefon bağlantısında ve çağrı Ara düğmesinde ok yok
  assert.doesNotMatch(anaMain.match(/<p class="hero-ara">[\s\S]*?<\/p>/)[0], /ok-svg/, 'hero telefonda ok yok');
  assert.doesNotMatch(anaMain.match(/<a class="btn btn-2" href="tel:[\s\S]*?<\/a>/)[0], /ok-svg/, 'çağrı telefon düğmesinde ok yok');
  // Taslak 3: ana çağrılarda (Teklife devam et, Teklif iste) ok yok, şeridin ok düğmeleri yerine ilerleme izi → <main> içinde hiç ok yok
  assert.strictEqual((anaMain.match(/class="ok-svg"/g) || []).length, 0, 'ana sayfa <main> içinde ok yok');
  assert.doesNotMatch(anaMain, /serit-oklar|data-serit="|kare-dugme/, 'şeritte ok düğmesi yok');
  assert.match(anaMain, /<div class="serit-ilerleme" aria-hidden="true">\s*<span class="serit-iz" data-serit-iz><span class="serit-iz-dolu" style="--oran: [\d.]+"><\/span><\/span>\s*<span class="serit-sayac" data-serit-sayac>01 \/ \d{2}<\/span>/, 'ilerleme izi + 01 / NN sayacı');
  assert.match(anaMain, /<div class="serit" id="serit" data-oto="\d+" tabindex="0" role="region" aria-label="[^"]+">/, 'şerit klavyeyle odaklanır');
  assert.doesNotMatch(ana.match(/<a class="mobil-eylem-teklif"[\s\S]*?<\/a>/)[0], /ok-svg|class="ok"/, 'alt çubuk Teklif iste düğmesinde ok yok');

  const cal = (await request(app).get('/calismalar')).text;
  const calMain = cal.match(/<main[\s\S]*?<\/main>/)[0];
  const izgara = calMain.match(/<ul class="izgara">[\s\S]*?<\/ul>/)[0];
  assert.strictEqual((izgara.match(/class="ok-svg"/g) || []).length, 0, 'çalışmalar kartlarında ok yok');
  // Yön denetimleri: sayfalama (← 01 02 03 →; geçersiz uç da çizilir) = 2 ve süzgeç şeritlerinin (tür, yıl) kaydırma okları = 4
  // (aria-label'lı düğme; yalnız taşınca görünür, calismalar.css .ks-serit-ok). Çağrı düğmesinde ok yok (taslak 3).
  const seritOklari = calMain.match(/<button class="ks-serit-ok" type="button" data-ks-serit-ok="-?1" aria-label="(?:Önceki|Sonraki) (?:türler|yıllar)"><svg class="ok-svg"/g) || [];
  assert.strictEqual(seritOklari.length, 4, 'süzgeçte 4 şerit oku');
  assert.strictEqual((calMain.match(/class="ok-svg"/g) || []).length, 2 + seritOklari.length, 'çalışmalar <main> içinde başka ok yok');

  const ilet = (await request(app).get('/iletisim')).text;
  const iletMain = ilet.match(/<main[\s\S]*?<\/main>/)[0];
  const yonler = iletMain.match(/<nav class="yonler-kisa"[\s\S]*?<\/nav>/)[0];
  assert.strictEqual((yonler.match(/class="ok-svg"/g) || []).length, 0, 'iletişim liste satırlarında ok yok');
  assert.strictEqual((iletMain.match(/class="ok-svg"/g) || []).length, 1, 'iletişim <main> içinde yalnız Google Maps dış bağlantı oku');
  assert.match(iletMain, /target="_blank"[^>]*>Google Maps'te aç[\s\S]*?ok-svg/, 'Google Maps dış bağlantısında ok var');
});

test('arayüz 3 (taslak 3): tema düğmesi header\'ın son öğesi, içerik kabının dışında; sağ küme ayraçlı, Zeplin plakası tema değişkeninden', async () => {
  const ana = (await request(app).get('/')).text;
  const header = ana.match(/<header class="ust">[\s\S]*?<\/header>/)[0];
  assert.match(header, /<\/div>\s*<button class="tema-dugme"[\s\S]*?<\/svg>\s*<\/button>\s*<\/header>$/, 'tema düğmesi header\'ın son öğesi');
  const ic = header.match(/<div class="ic ust-ic">[\s\S]*<button class="menu-ac"[^>]*>Menü<\/button>\s*<\/div>/)[0];
  assert.doesNotMatch(ic, /tema-dugme/, 'tema düğmesi içerik kabında değil');
  assert.match(ic, /<button class="menu-ac"[^>]*>Menü<\/button>\s*<\/div>$/, 'kabın son öğesi Menü düğmesi');
  const css = fs.readFileSync(path.join(KOK, 'public', 'css', 'site.css'), 'utf8');
  assert.match(css, /\.ust > \.tema-dugme \{[^}]*position: absolute;[^}]*top: 50%;[^}]*translate: 0 -50%/, 'barın dikey ortasında, kabın dışında');
  assert.match(css, /\.ust > \.tema-dugme \{[^}]*right: clamp\(8px, [^;]*- 64px\), 24px\);/, 'pencere kenarından 24 px, boşluk darsa 8 px');
  assert.match(css, /\.ust-tel::after, \.ust-zeplin::before \{[^}]*width: 1px/, 'telefon | Teklif iste | Zeplin arasında 1 px ayraç');
  assert.match(css, /ul:has\(a:hover\) a:not\(:hover, :focus-visible\) \{ opacity: \.45; \}/, 'kardeşler .45');
  assert.match(css, /a\[aria-current="page"\]::after \{[^}]*animation: menu-cizgi/, 'etkin sayfa çizgisi scaleX animasyonu');
  // Zeplin plakası: açıkta beyaz, koyuda koyu; üst bar ve mobil panel aynı kural (eski seçici hatası: panel koyu temaya bağlı değildi)
  assert.match(css, /\.ust-zeplin \.zeplin-logo, \.panel-zeplin \.zeplin-logo \{[^}]*background: var\(--zeplin-plaka\);[^}]*border: 1px solid var\(--zeplin-kenar\)/);
  assert.match(css, /:root \{[\s\S]*?--zeplin-plaka: #FFFFFF;/);
  assert.match(css, /html\[data-tema="koyu"\] \{[^}]*--zeplin-plaka: #16181F;/);
  assert.doesNotMatch(css, /zeplin-logo[^{]*\{[^}]*(filter|mix-blend|invert)/, 'logoya filtre yok');
});

test('arayüz 4 (taslak 5): açık filtre — tür dev kelime + üst simge adet, yıl kirişi, il ve arama; Filtrele JS varken gizli; sunucu GET mantığı aynı', async () => {
  const cal = (await request(app).get('/calismalar?tur=fuar&yil=2018')).text;
  const form = cal.match(/<form class="suzgec kiris"[\s\S]*?<\/form>/)[0];
  assert.match(form, /method="get"/);
  assert.doesNotMatch(cal, /<details class="suzgec-ac"|class="suzgec-dugme"/, 'açılır Filtre düğmesi yok');
  assert.match(form, /<a class="tur-levha" href="[^"]*" aria-current="true">Fuar<sup class="tur-adet">\d+<\/sup><\/a>/, 'adet üst simge');
  assert.match(form, /<input type="hidden" name="tur" value="fuar"><input type="hidden" name="yil" value="2018">|<input type="hidden" name="tur" value="fuar">\s*<input type="hidden" name="yil" value="2018">/, 'il / arama gönderilince tür ve yıl korunur');
  assert.match(form, /<button class="btn btn-1 suzgec-gonder" type="submit">Filtrele<\/button>/, 'JS yokken düğme sayfada');
  // Yıl kirişi: her yıl bir bağlantı (gerçek sayı), seçili yıl aria-current ve tıklanınca yıl kalkar; boş yıl bağlantı değil
  const yillar = [...form.matchAll(/<a class="ks-dugum" href="([^"]*)"( aria-current="true")? aria-label="(\d{4}): (\d+) çalışma/g)];
  assert.ok(yillar.length >= 5, 'yıl düğümleri');
  const s2018 = yillar.find((m) => m[3] === '2018');
  assert.ok(s2018[2], '2018 seçili');
  assert.doesNotMatch(s2018[1], /yil=/, 'seçili yıla tıklayınca yıl kalkar');
  assert.ok(yillar.filter((m) => m[3] !== '2018').every((m) => /yil=\d{4}/.test(m[1]) && /tur=fuar/.test(m[1])), 'öteki yıllar tür süzgecini korur');
  const gercek2018 = (await pool.query('SELECT count(*)::int AS n FROM projeler WHERE yil = 2018')).rows[0].n;
  assert.strictEqual(+s2018[4], gercek2018, 'çubuk sayısı veritabanındaki gerçek sayı');
  assert.match(form, /<svg class="ks-kiris" viewBox="0 0 \d+ 14" preserveAspectRatio="none" aria-hidden="true"/, 'kiriş çizimi süs: ekran okuyucuya kapalı');
  assert.doesNotMatch(cal.match(/<p class="gorunum">[\s\S]*?<\/p>/)[0], /\|/, 'segmentte | ayracı yok');
  const kcss = fs.readFileSync(path.join(KOK, 'public', 'css', 'calismalar.css'), 'utf8');
  assert.doesNotMatch(kcss, /box-shadow|text-shadow/i, 'gölgesiz');
  // Gradyan yalnız şerit kenarı solmasında ((-webkit-)mask-image: renk değil saydamlık, iki temada aynı); görünür renk gradyanı yok
  assert.doesNotMatch(kcss.replace(/(?:-webkit-)?mask-image: linear-gradient\([^;]*\);/g, ''), /gradient\(/i, 'gradyansız (mask-image solması hariç)');
  assert.match(kcss, /\.ks-serit\.sol-var \.ks-serit-kap, \.ks-serit\.sag-var \.ks-serit-kap \{\s*-webkit-mask-image: linear-gradient\(to right, transparent, black var\(--sol, 0px\), black calc\(100% - var\(--sag, 0px\)\), transparent\);\s*mask-image: linear-gradient\(to right, transparent, black var\(--sol, 0px\), black calc\(100% - var\(--sag, 0px\)\), transparent\);/, 'kenar solması yalnız kayacak içerik varken');
  assert.strictEqual((kcss.match(/#[0-9a-fA-F]{3,6}\b/g) || []).length, 0, 'sabit renk yok: yalnız değişkenler');
  assert.match(kcss, /\.ks-ara input\[type="search"\] \{[^}]*height: 44px;[^}]*border: 0; border-bottom: 1px solid var\(--cizgi\)/, 'kutusuz alt çizgili arama');
  assert.match(kcss, /@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*\.ks-cubuk \{ animation:/, 'çubuk yükselişi yalnız harekete izin varsa');
  const css = fs.readFileSync(path.join(KOK, 'public', 'css', 'site.css'), 'utf8');
  assert.match(css, /html\.js \.suzgec-gonder \{ display: none; \}/, 'yalnız JS sınıfıyla gizli (sr-only değil); ilk boyamadan önce, satır kaymaz');
  assert.doesNotMatch(css, /html\.js main h2[^{]*\{[^}]*opacity: 0/, 'h2 yazısı JS beklemeden görünür');
  assert.match(css, /\.tur-levha \{[^}]*min-height: 36px;[^}]*border-radius: 4px;[^}]*border: 1px solid transparent;/);
  assert.match(css, /\.tur-levha\[aria-current\] \{ border-color: var\(--yazi\);/);
  assert.match(css, /\.gorunum \{[^}]*height: 32px;[^}]*border-radius: 4px;/, 'Izgara | Liste segmenti');
  const js = fs.readFileSync(path.join(KOK, 'public', 'js', 'site.js'), 'utf8');
  assert.match(js, /form\.classList\.add\('oto'\)/);
  assert.match(js, /addEventListener\('change', gonder\)/, 'şehir / yıl değişince gönderilir (requestSubmit: yerinde güncelleme submit olayını yakalar)');
});

test('arayüz 5 (taslak 3): ana çağrı düğmesi keskin, büyük harf, alttan süpüren dolgu, ok yok', async () => {
  const css = fs.readFileSync(path.join(KOK, 'public', 'css', 'site.css'), 'utf8');
  assert.match(css, /--kose-keskin: 2px;/);
  assert.match(css, /--egri-arayuz: cubic-bezier\(\.19, 1, \.22, 1\);/);
  const kural = css.match(/:where\(body:not\(\.yonetim-govde\)\) \.btn-1, :where\(body:not\(\.yonetim-govde\)\) \.mobil-eylem-teklif \{[^}]*\}/)[0];
  for (const p of [/min-height: 44px/, /padding: 0 24px/, /border-radius: var\(--kose-keskin\)/, /font: 700 16px\/1\.1 var\(--baslik\)/, /letter-spacing: \.06em/, /text-transform: uppercase/]) assert.match(kural, p);
  assert.match(css, /\.btn-1::before, [^{]*\{[^}]*transform: scaleY\(0\);[^}]*transform-origin: 50% 100%;[^}]*var\(--sure-hover\) var\(--egri-arayuz\)/, 'alttan süpürme');
  assert.match(css, /\.btn-1:active, [^{]*\{ scale: \.97; \}/, 'basınca küçülür');
  assert.match(css, /:where\(body:not\(\.yonetim-govde\)\) \.ust \.btn-1 \{ min-height: 40px; \}/, 'header\'da 40 px');
  assert.match(css, /html\[data-tema="koyu"\] \{[^}]*--cta-zemin: #8CA2FF;[^}]*--cta-yazi: #0E1013;/, 'koyu temada mavi zemin + koyu yazı');
  for (const yol of ['/', '/hakkimizda', '/teklif']) {
    const t = (await request(app).get(yol)).text;
    for (const m of t.matchAll(/<(?:a|button) class="btn btn-1[^"]*"[^>]*>[\s\S]*?<\/(?:a|button)>/g)) {
      if (/Teklif|teklif/.test(m[0])) assert.doesNotMatch(m[0], /ok-svg/, yol + ': ' + m[0].slice(0, 80));
    }
  }
});

// ---- Taslak 3 inceleme düzeltmeleri ----
const lumi = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const oran = (a, b) => { const [x, y] = [lumi(a), lumi(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('inceleme 1: Hakkımızda künyesindeki proje adı çalışma sayfasına bağlantı; figure klavye ipucunu söyler; JS adı ve bağlantıyı birlikte yazar', async () => {
  const fig = (await request(app).get('/hakkimizda')).text.match(/<figure class="hakkinda-foto gosteri"[\s\S]*?<\/figure>/)[0];
  assert.match(fig, /aria-label="Kurulumlarımızdan fotoğraflar, sol ve sağ ok tuşlarıyla geçilir"/);
  const ilk = fig.match(/<a class="gosteri-kare aktif" href="(\/calismalar\/\d+)"/)[1];
  assert.ok(fig.includes('<figcaption class="gosteri-kunye"><b class="gosteri-isim" title="'), 'künye');
  assert.match(fig, new RegExp('<b class="gosteri-isim"[^>]*><a href="' + ilk + '">'), 'künyedeki ad ilk karenin çalışmasına gider');
  const js = fs.readFileSync(path.join(KOK, 'public', 'js', 'gosteri.js'), 'utf8');
  assert.match(js, /a\.href = k\.getAttribute\('href'\)/, 'her karede bağlantı güncellenir');
  const vit = fs.readFileSync(path.join(KOK, 'public', 'js', 'vitrin.js'), 'utf8');
  assert.match(vit, /gi\.querySelector\('a'\)/, 'yönetim önizlemesi bağlantıyı bozmaz');
  const css = fs.readFileSync(path.join(KOK, 'public', 'css', 'sayfa.css'), 'utf8');
  assert.match(css, /\.gosteri-isim a:hover \{ text-decoration-color: currentColor; \}/, 'sade alt çizgi hover');
  assert.match(css, /\.gosteri-isim a:focus-visible \{ outline: 2px solid/, '2 px odak halkası');
});

test('inceleme 3-4: sekme çerçevesi / odak halkası kırpılmaz; Adet rengi iki temada ≥4,5:1', () => {
  const css = fs.readFileSync(path.join(KOK, 'public', 'css', 'site.css'), 'utf8');
  assert.match(css, /\.tur-levhalari \{[^}]*margin: 0 0 16px -12px;/, 'sekme hizası korunur');
  const adet = css.match(/\.tur-adet \{[^}]*\}/)[0];
  assert.doesNotMatch(adet, /opacity/, 'opaklıkla soluklaştırma yok');
  assert.match(adet, /color: var\(--gri\)/);
  const acik = css.match(/--gri: (#[0-9A-F]{6});/)[1], koyu = css.match(/html\[data-tema="koyu"\] \{[^}]*--gri: (#[0-9A-F]{6});/)[1];
  const alu = css.match(/--alu: (#[0-9A-F]{6});/)[1], koyuZemin = css.match(/html\[data-tema="koyu"\] \{[^}]*--zemin: (#[0-9A-F]{6});/)[1], koyuYuzey = css.match(/html\[data-tema="koyu"\] \{[^}]*--yuzey: (#[0-9A-F]{6});/)[1];
  assert.ok(oran(acik, alu) >= 4.5, 'açık tema ' + oran(acik, alu).toFixed(2));
  assert.ok(oran(acik, '#FFFFFF') >= 4.5);
  assert.ok(oran(koyu, koyuZemin) >= 4.5, 'koyu tema ' + oran(koyu, koyuZemin).toFixed(2));
  assert.ok(oran(koyu, koyuYuzey) >= 4.5);
});

test('inceleme 5, 7, 8, 9: şerit ölçüm korumaları, Ara düğmesi + search olayı, önizleme sayacı, hareket azaltma, tek proje', async () => {
  const js = fs.readFileSync(path.join(KOK, 'public', 'js', 'site.js'), 'utf8');
  assert.match(js, /function kartGit\(d\) \{\s*if \(!adim\) return;/, 'adim 0 iken kartGit çalışmaz');
  assert.match(js, /if \(!r\.width \|\| !adim\) return;/, 'genişliksiz iz tıklaması yok sayılır');
  assert.match(js, /if \(azHareket\) \{ x \+= kalan; kalan = 0; \}/, 'hareket azaltmada kayma animasyonu yok');
  assert.match(js, /addEventListener\('search', \(\) => \{ if \(ara\.value === ''/, '× ile boşaltınca form gider');
  const vit = fs.readFileSync(path.join(KOK, 'public', 'js', 'vitrin.js'), 'utf8');
  assert.match(vit, /\[data-serit-sayac\][\s\S]*\.serit-iz-dolu[\s\S]*setProperty\('--oran'/, 'önizlemede sayaç ve iz güncellenir');

  const cal = (await request(app).get('/calismalar')).text.match(/<form class="suzgec kiris"[\s\S]*?<\/form>/)[0];
  assert.match(cal, /<div class="ara-satir">\s*<input id="s-q" type="search"[^>]*>\s*<button class="ara-dugme" type="submit">Ara<\/button>/, 'aramanın sağında Ara düğmesi');
  const css = fs.readFileSync(path.join(KOK, 'public', 'css', 'site.css'), 'utf8');
  const dugme = css.match(/\.ara-dugme \{[^}]*\}/)[0];
  assert.match(dugme, /border: 0;/); assert.match(dugme, /background: transparent;/); assert.match(dugme, /font: 600 13px\/1/);
  assert.match(css, /\.ara-dugme:hover \{ text-decoration-color: currentColor; \}/, 'alt çizgi hover');
  assert.match(css, /html:not\(\.js\) \.ara-dugme \{ display: none; \}/, 'JS yokken Filtrele var, Ara yok');

  // Tek projeli şeritte ilerleme izi ve sayaç basılmaz; iki projede basılır
  const ejs = require('ejs');
  const gorselUrl = require('../lib/gorsel-url');
  const pr = (id) => ({ id, musteri: 'Proje ' + id, etkinlik: 'Fuar', sehir: 'Bursa', yil: 2020, tur: 'fuar', v: '1' + id });
  const ciz = (liste) => ejs.renderFile(path.join(KOK, 'views', 'parca', 'son-kurulumlar.ejs'), { seritProjeler: liste, sayilar: { proje: liste.length }, gorselUrl }, { views: [path.join(KOK, 'views')] });
  assert.doesNotMatch(await ciz([pr(1)]), /serit-ilerleme|data-serit-sayac/, 'tek projede iz ve sayaç yok');
  assert.match(await ciz([pr(1), pr(2)]), /data-serit-sayac>01 \/ 02</);

  const pl = fs.readFileSync(path.join(KOK, 'public', 'css', 'planla.css'), 'utf8');
  const gonder = pl.match(/\.pl-gonder \{[^}]*\}/)[0];
  assert.doesNotMatch(gonder, /background|border-color|color:/, '.pl-gonder kendi renk vermez: ana çağrı sistemi (::before süpürmesi) geçerli');
  assert.doesNotMatch(pl, /\.pl-gonder:hover/, '.pl-gonder kendi hover rengini vermez');
});

test('genişlik (taslak 5): taslak C ölçüsü — kap sınırı yok, kenar clamp(20px, 3.4vw, 48px), üst bar tema düğmesine yer ayırır', () => {
  const css = fs.readFileSync(path.join(KOK, 'public', 'css', 'site.css'), 'utf8');
  assert.match(css, /:root \{[\s\S]*?--kap: 100vw;/, '--kap ekran kadar (genişlik sınırı yok)');
  assert.match(css, /\.ic \{ max-width: calc\(var\(--kap\) \+ 2 \* var\(--yan\)\); margin: 0 auto; padding: 0 var\(--yan\); \}/, '.ic kabı --kap + iki yan boşluk');
  const y = css.match(/:root \{[\s\S]*?--yan: clamp\((\d+)px, ([\d.]+)vw, (\d+)px\);/);
  assert.ok(y, '--yan tek clamp ile (taslak C --kenar)');
  assert.deepStrictEqual([Number(y[1]), Number(y[2]), Number(y[3])], [20, 3.4, 48], 'taslak C ölçüsü');
  assert.doesNotMatch(css, /@media \(min-width: 768px\) \{ :root \{ --yan:/, 'geniş ekranda ayrı --yan yok');
  const pay = css.match(/html\.js \.ust-ic \{ padding-right: max\(var\(--yan\), calc\((\d+)px - max\(0px, \(100% - var\(--kap\) - 2 \* var\(--yan\)\) \/ 2\)\)\); \}/);
  assert.ok(pay, 'üst bar düğmeye tek kuralla yer ayırır');
  const dugme = css.match(/\.ust > \.tema-dugme \{[^}]*right: clamp\((\d+)px, calc\(var\(--yan\) \+ max\(0px, \(100% - var\(--kap\) - 2 \* var\(--yan\)\) \/ 2\) - (\d+)px\), (\d+)px\);/);
  assert.ok(dugme, 'tema düğmesinin kenar payı içerik boşluğuna göre');
  for (const ad of ['site.css', 'sayfa.css', 'planla.css', 'teklif.css', 'harita.css', 'oneriler-sayfa.css']) {
    const icerik = fs.readFileSync(path.join(KOK, 'public', 'css', ad), 'utf8');
    assert.doesNotMatch(icerik, /max-width: 1280px/, ad + ': sabit 1280 px kap yok');
  }
  // Sayısal model: kap yok, içerik pencere − kaydırma çubuğu (15 px) − iki kenar; sağ küme tema düğmesine >= 16 px boşluk bırakır
  const yan = (vw) => Math.min(Number(y[3]), Math.max(Number(y[1]), Number(y[2]) * vw / 100));
  const olc = (vw) => {
    const w = vw - 15, s = yan(vw), kume = Math.max(s, Number(pay[1]));
    const sag = Math.min(Number(dugme[3]), Math.max(Number(dugme[1]), s - Number(dugme[2])));
    return { icerik: w - 2 * s, temaArasi: kume - (sag + 48) };
  };
  assert.strictEqual(yan(1920), 48, '1920: kenar 48 px');
  assert.strictEqual(olc(1920).icerik, 1905 - 96, '1920: içerik pencere eksi iki kenar');
  assert.strictEqual(yan(375), 20, 'telefonda 20 px kenar');
  for (let vw = 1024; vw <= 2560; vw += 8) assert.ok(olc(vw).temaArasi >= 16, vw + ': tema düğmesi ile sağ küme arası >= 16 px');
});

test('genişlik (taslak 3): paragraf ölçüsü, teklif düzeni, büyük ekran boşlukları, görsel sizes', () => {
  const oku = (...p) => fs.readFileSync(path.join(KOK, ...p), 'utf8');
  const site = oku('public', 'css', 'site.css'), sayfa = oku('public', 'css', 'sayfa.css'), teklif = oku('public', 'css', 'teklif.css');
  // Barlow ortalama karakter eni ≈ 0,42 em → 29 em ≈ 69 karakter
  const olcu = Number(site.match(/--olcu: ([\d.]+)em;/)[1]);
  assert.ok(olcu >= 28 && olcu <= 31, 'satır ölçüsü 65–75 karakter: ' + olcu + 'em');
  for (const [css, sec] of [[site, /\.giris/], [site, /\.aciklama/], [site, /\.uzun-metin p/], [site, /\.kvkk-metin/], [site, /\.kunye-uzun/], [sayfa, /\.hakkinda-bilgi p/]]) {
    assert.match(css, new RegExp(sec.source + ' \\{[^}]*max-width: var\\(--olcu\\)'), sec.source + ' ölçüsü --olcu');
  }
  assert.doesNotMatch(site + sayfa, /max-width: 6[28]ch/);
  assert.match(teklif, /@media \(min-width: 1440px\) \{ \.tkf-duzen \{ grid-template-columns: minmax\(0, 1fr\) 400px; max-width: 1272px; margin-inline: auto; \} \}/, 'teklif: form ≤ 848 + özet 400, ortada');
  assert.match(oku('public', 'css', 'harita.css'), /grid-template-columns: minmax\(480px, 5fr\) minmax\(0, 8fr\);/, 'kurulum haritası büyük ekranda sağ sütunu doldurur (1920: ~990 px)');
  // Footer imzası tam genişlik: footer'ın enine (cqw) göre, tavansız, tek satır. "kiralık truss" 4,35 em; satır = footer eni − 2 × kenar
  const imza = site.match(/\.dev-imza \{[^}]*\}/)[0];
  const bolen = Number(imza.match(/font-size: calc\(\(100cqw - 2 \* var\(--imza-kenar\)\) \/ ([\d.]+)\);/)[1]);
  const kenar = site.match(/\.alt \{[^}]*--imza-kenar: clamp\((\d+)px, ([\d.]+)vw, (\d+)px\);/).slice(1).map(Number);
  assert.match(site, /\.alt \{[^}]*container-type: inline-size;/, 'cqw footer enine göre');
  assert.match(imza, /white-space: nowrap/, 'imza tek satır');
  assert.doesNotMatch(imza, /clamp\(|max-width|font-size: min\(/, 'tavan yok');
  for (const vw of [375, 768, 1920, 2560]) {
    const kenarPx = Math.min(kenar[2], Math.max(kenar[0], kenar[1] * vw / 100));
    const yaziEni = (vw - 15 - 2 * kenarPx) / bolen * 4.35; // 15 px: kaydırma çubuğu payı
    assert.ok(yaziEni / (vw - 15) >= 0.9, vw + ': yazı footer eninin en az %90\'ı: ' + (yaziEni / (vw - 15)).toFixed(3));
    assert.ok(yaziEni <= vw - 15 - 2 * kenarPx, vw + ': satırdan taşmaz');
  }
  assert.match(site, /@media \(min-width: 768px\) \{ \.alt \{ min-height: calc\(100vh - var\(--ust-h\) - 1px\); \} \}/, 'footer ≥768 px: ekran − üst çubuk');
  assert.match(site, /@supports \(height: 100svh\) \{ @media \(min-width: 768px\) \{ \.alt \{ min-height: calc\(100svh - var\(--ust-h\) - 1px\); \} \} \}/);
  const son = oku('views', 'parca', 'son.ejs');
  assert.ok(son.indexOf('class="dev-imza"') < son.indexOf('class="alt-sutunlar"') && son.indexOf('class="alt-sutunlar"') < son.indexOf('class="telif"'), 'sıra: dev imza, sütunlar, telif');
  assert.match(imza, /margin: 0 calc/, 'imzanın üstünde esnek boşluk yok');
  assert.match(site, /\.telif \{ margin: auto 0 0;/, 'esnek boşluk sütunlarla telif arasında');
  for (const sec of ['cagri', 'malzeme']) assert.match(site, new RegExp('\\.' + sec + ' > \\.ic \\{ display: grid; grid-template-columns: repeat\\(2,'), sec + ': iki sütun');
  assert.match(site, /\.kvkk-metin > h2 \{ grid-column: 1;/, 'KVKK: başlık sol sütunda');
  assert.match(oku('views', 'parca', 'kart.ejs'), /\(min-width: 1839px\) 402px, \(min-width: 1280px\) 22vw/);
  assert.match(oku('views', 'parca', 'son-kurulumlar.ejs'), /\(min-width: 2477px\) 520px, \(min-width: 1810px\) 21vw, \(min-width: 488px\) 380px/);
  for (const v of ['parca/kart.ejs', 'parca/son-kurulumlar.ejs', 'calisma.ejs', 'calismalar.ejs']) assert.doesNotMatch(oku('views', ...v.split('/')), /290px/, v);
});

test('yerleşim: Hakkımızda başlığı sol sütunda, fotoğraf yükseklikle sınırlı; footer ortalı; sayfa etiketi yalnız mobilde', async () => {
  const r = await request(app).get('/hakkimizda');
  assert.match(r.text, /<div class="hakkinda-duzen">\s*<div>\s*<h1 class="sayfa-baslik" data-sayfa-baslik>/, 'h1 fotoğrafla aynı üst hizada: sütun düzeninin içinde');
  const sayfaCss = fs.readFileSync(path.join(KOK, 'public', 'css', 'sayfa.css'), 'utf8');
  const siteCss = fs.readFileSync(path.join(KOK, 'public', 'css', 'site.css'), 'utf8');
  const js = fs.readFileSync(path.join(KOK, 'public', 'js', 'sayfa.js'), 'utf8');
  assert.match(sayfaCss, /\.hakkinda-duzen \.hakkinda-foto \{ width: min\(100%, max\(360px, calc\(\(100svh - var\(--ust-h, 76px\) - var\(--sayfa-ust\) - 260px\) \* 4 \/ 3\)\)\); margin-left: auto; \}/, 'fotoğraf + alttaki bilgi satırları ilk ekrana sığar');
  // taslak5: üç sayfanın başlığı aynı üst boşluk ve aynı boyda (tek yerden)
  assert.match(sayfaCss, /:is\(\.hakkinda, \.calismalar, \.iletisim-tek\) \{ padding-top: var\(--sayfa-ust\); \}/);
  assert.match(sayfaCss, /:is\(\.hakkinda, \.calismalar, \.iletisim-tek\) h1\.sayfa-baslik \{ font-size: var\(--sayfa-h1\);/);
  assert.match(sayfaCss, /\.iletisim-sol \{[^}]*justify-content: flex-start/, 'iletişim başlığı ortalanmaz, üstten başlar');
  assert.match(sayfaCss, /@media \(min-width: 768px\) \{ \.sayfa-etiket \{ display: none; \} \}/);
  assert.match(js, /matchMedia\('\(max-width: 767\.98px\)'\)/, 'etiket betiği yalnız dar ekranda kurulur');
  assert.match(siteCss, /\.alt-sutunlar \{ grid-template-columns: repeat\(3, minmax\(0, 22rem\)\); justify-content: center;/);
  assert.match(siteCss, /\.dev-imza \{[^}]*text-align: center/);
  assert.match(siteCss, /\.telif \{ text-align: center; \}/);
});
