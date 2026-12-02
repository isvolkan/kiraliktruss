// Teklif formu, telefon tarayıcıları (2026-12 mobil denetimi; Playwright WebKit/iPhone + Chromium/Android ile bulundu):
// - iOS Safari'de "Kurulum tarihi" kutusunda Türkçe yazı ile tarayıcının kendi tarih yazısı üst üste biniyordu
//   (iOS yazıyı ::-webkit-date-and-time-value içinde çizer; yalnız ::-webkit-datetime-edit gizleniyordu).
// - 320 px'te tarih yazısı takvim simgesinin altına giriyordu.
// - Sayfa yenilenince form ilk adıma dönüyor, tarayıcının geri tuşu ise ileri adıma atlıyordu.
// Tarayıcı gerekmez: statik dosyalar, sunucunun HTML'i ve teklif.js'ten kesilen işlevler node:vm içinde.
require('dotenv').config();
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const request = require('supertest');
const app = require('../app');
const pool = require('../db/pool');

// Satır sonları LF'ye çevrilir (Windows'ta git autocrlf dosyaları CRLF çıkarır)
const oku = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8').replace(/\r\n/g, '\n');
const css = oku('public', 'css', 'teklif.css');
const js = oku('public', 'js', 'teklif.js');

after(async () => { await pool.end(); });

// teklif.js'ten adı verilen işlevi (iki boşluk girintili "function ad(" ... "\n  }") keser
function islev(ad) {
  const bas = js.indexOf('  function ' + ad + '(');
  assert.ok(bas >= 0, ad + ' bulunamadı');
  const son = js.indexOf('\n  }\n', bas);
  return js.slice(bas, son + 4);
}

test('tarih kutusu: odakta değilken iOS (::-webkit-date-and-time-value) ve Chrome (::-webkit-datetime-edit) yazısı da, yazı rengi de gizli', () => {
  assert.match(css, /\.tkf-tarih\.ozel input:not\(:focus\) \{[^}]*color: transparent;[^}]*-webkit-text-fill-color: transparent;/);
  // Her sözde öğe ayrı kuralda: tanımayan tarayıcı bütün kuralı atmasın
  assert.match(css, /\n\.tkf-tarih\.ozel input:not\(:focus\)::-webkit-date-and-time-value \{ opacity: 0; \}/);
  assert.match(css, /\n\.tkf-tarih\.ozel input:not\(:focus\)::-webkit-datetime-edit \{ opacity: 0; \}/);
  assert.doesNotMatch(css, /::-webkit-datetime-edit,|::-webkit-date-and-time-value,/);
  // Türkçe yazı dokunmayı engellemez (dokununca yerel tarih seçici açılır) ve kutudan taşmaz
  assert.match(css, /\.tkf-tarih\.ozel input:not\(:focus\) ~ \.tkf-tarih-yazi \{[^}]*overflow: hidden;[^}]*pointer-events: none;/);
});

test('tarih kutusu: Türkçe yazı yalnız gerçek tarih kutusunda (tarih desteklemeyen tarayıcıda düz metin kutusu gizlenmez)', () => {
  assert.match(js, /oge\('tarih'\)\.type === 'date' && window\.CSS/);
});

test('320–359 px: tarih tam satır, gün sayacı altında', () => {
  const m = css.match(/@media \(max-width: 359\.98px\) \{([\s\S]*?)\n\}/);
  assert.ok(m, '359.98 px kuralı yok');
  assert.match(m[1], /\.tkf-satir-uc \{ grid-template-columns: minmax\(0, 1fr\); \}/);
});

test('tarihSigdir: sığarsa uzun ay adı, sığmazsa kısa ("31 Ara 2026"), boşsa "Gün seçin"', () => {
  const yazi = { textContent: '', clientWidth: 0, scrollWidth: 0 };
  const ctx = { tarihYazisi: yazi, deger: () => '2026-12-31', oge: () => ({ min: '2026-12-02' }) };
  vm.runInNewContext(islev('tarihYaz') + '\n' + islev('tarihSigdir') + '\nthis.tarihSigdir = tarihSigdir; this.tarihYaz = tarihYaz;', ctx);
  const t = ctx.tarihYaz('2026-12-31');
  assert.strictEqual(t.uzun, '31 Aralık 2026');
  assert.strictEqual(t.kisa, '31 Ara 2026');
  assert.strictEqual(t.gun, 'Perşembe');
  assert.strictEqual(t.fark, 29);
  // Gizli adımda (genişlik 0) ölçülemez: uzun kalır
  ctx.tarihSigdir(t);
  assert.strictEqual(yazi.textContent, '31 Aralık 2026');
  // Görünür ve sığıyor
  Object.assign(yazi, { clientWidth: 200, scrollWidth: 120 });
  ctx.tarihSigdir(t);
  assert.strictEqual(yazi.textContent, '31 Aralık 2026');
  // Görünür ve taşıyor (textContent atanınca ölçü yeniden okunur; kısa yazı sığar)
  Object.assign(yazi, { clientWidth: 65, scrollWidth: 98 });
  ctx.tarihSigdir(t);
  assert.strictEqual(yazi.textContent, '31 Ara 2026');
  ctx.tarihSigdir(null);
  assert.strictEqual(yazi.textContent, 'Gün seçin');
});

test('ulasilabilir: yenilemede / tarayıcı geri-ileri tuşunda yalnız önceki adımları geçerli olan adım açılır', () => {
  // Üç adım; adım 0'da şehir ve tarih, adım 1'de metretül, adım 2'de iletişim
  const hatalar = { sehir: '', tarih: '', metretul: '', ad_soyad: 'Ad soyad 3–80 karakter olmalı.' };
  const adim = (...alanlar) => ({ querySelectorAll: () => alanlar.map((a) => ({ dataset: { alan: a } })) });
  const ctx = { adimlar: [adim('sehir', 'tarih'), adim('metretul'), adim('ad_soyad')], SON: 2, hataMetni: (a) => hatalar[a] };
  vm.runInNewContext(islev('ulasilabilir') + '\nthis.ulasilabilir = ulasilabilir;', ctx);
  assert.strictEqual(ctx.ulasilabilir(2), 2, 'önceki adımlar dolu: son adım (iletişim boş olabilir)');
  assert.strictEqual(ctx.ulasilabilir(1), 1);
  assert.strictEqual(ctx.ulasilabilir(0), 0);
  assert.strictEqual(ctx.ulasilabilir(9), 2, 'son adımı aşmaz');
  hatalar.tarih = 'Geçerli bir tarih seçin.';
  assert.strictEqual(ctx.ulasilabilir(2), 0, 'ilk adımda eksik var: ilk adım');
  hatalar.tarih = ''; hatalar.metretul = 'Metretül 1–5000 arası olmalı.';
  assert.strictEqual(ctx.ulasilabilir(2), 1);
});

test('açılış ve popstate adımı geçmiş kaydından doğrulayarak seçer; hatalı gönderimde sunucunun adımı', () => {
  assert.match(js, /goster\(ulasilabilir\(\(e\.state && e\.state\.tkAdim\) \|\| 0\)/);
  assert.match(js, /goster\(kok\.hasAttribute\('data-hatali-gonderim'\) \? Number\(kok\.dataset\.ilkAdim\) \|\| 0 : ulasilabilir\(kayitliAdim\)\)/);
});

test('GET /teklif: telefon klavyeleri ve iOS yakınlaştırması', async () => {
  const r = await request(app).get('/teklif');
  assert.strictEqual(r.status, 200);
  const nit = (id) => (r.text.match(new RegExp('<(?:input|textarea)[^>]*id="' + id + '"[^>]*>')) || [''])[0];
  assert.match(nit('sehir'), /autocomplete="address-level2"/);
  assert.match(nit('sehir'), /autocapitalize="words"/);
  assert.match(nit('ad_soyad'), /autocomplete="name"[^>]*autocapitalize="words"[^>]*autocorrect="off"/);
  assert.match(nit('firma'), /autocapitalize="words"/);
  assert.match(nit('telefon'), /type="tel"[^>]*inputmode="tel"/);
  assert.match(nit('eposta'), /type="email"[^>]*inputmode="email"/);
  assert.match(nit('gun_sayisi'), /inputmode="numeric"[^>]*/);
  assert.match(nit('gun_sayisi'), /min="1" max="60"/);
  assert.match(nit('tarih'), /type="date"[^>]*min="\d{4}-\d{2}-\d{2}"/);
  // iOS 16 px altındaki yazı alanında sayfayı yakınlaştırır: ortak kural 17 px, telefon kuralları yazı boyunu küçültmez
  assert.match(oku('public', 'css', 'site.css'), /\.alan input:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\), \.alan select, \.alan textarea \{\n[^}]*font-size: 17px;/);
  const telefon = css.slice(css.indexOf('@media (max-width: 959.98px)'), css.indexOf('/* ---------- Teşekkür sayfası'));
  for (const m of telefon.matchAll(/\.alan[^{]*(?:input|textarea)[^{]*\{[^}]*font-size: (\d+)px/g)) assert.ok(Number(m[1]) >= 16, m[0]);
  // Alt düğme çubuğu iPhone'un ev çizgisinin üstünde kalır
  assert.match(telefon, /\.tkf-eylem \{[^}]*env\(safe-area-inset-bottom\)/);
});
