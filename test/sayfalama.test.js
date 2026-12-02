// Çalışmalar sayfalaması (← 01 02 03 04 →): 7 sayfaya kadar tüm numaralar; fazlasında "…" tek sayfayı gizlemez.
// Veritabanı gerekmez: şablon sabit yerel değişkenlerle çizilir.
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const ejs = require('ejs');
const firma = require('../config/firma');

const DOSYA = path.join(__dirname, '..', 'views', 'calismalar.ejs');

// Çizilen sayfalamanın sırası: numaralar ve "…" (oklar hariç)
async function sayfalama(sayfa, sayfaSayisi) {
  const html = await ejs.renderFile(DOSYA, {
    yol: '/calismalar', baslik: 'Örnek çalışmalar', firma, demo: false, siteUrl: '', planlayiciAcik: true, yonetici: null, bildirim: null,
    projeler: [], sonCalismalar: [], toplam: sayfaSayisi * 24, sayfa, sayfaSayisi,
    filtre: { tur: '', sehir: '', yil: '', q: '', gorunum: '' }, sehirler: [], yillar: [],
    turSayilari: { tumu: 0, fuar: 0, etkinlik: 0, kurumsal: 0 },
  }, { views: [path.dirname(DOSYA)] });
  const nav = html.match(/<nav class="(sayfalama[^"]*)" aria-label="Sayfalar">([\s\S]*?)<\/nav>/);
  if (!nav) return null;
  return {
    sinif: nav[1],
    sira: nav[2].match(/…|>\d\d</g).map((x) => x.replace(/[<>]/g, '')).join(' '),
    gecerli: nav[2].match(/aria-current="page"[^>]*>(\d\d)</)[1],
  };
}

test('sayfalama: tek sayfada hiç çizilmez', async () => {
  assert.strictEqual(await sayfalama(1, 1), null);
});

test('sayfalama: 5 sayfaya kadar her konumda tüm numaralar, "…" yok', async () => {
  for (let n = 2; n <= 5; n++) {
    const hepsi = Array.from({ length: n }, (_, i) => '0' + (i + 1)).join(' ');
    for (let s = 1; s <= n; s++) {
      const r = await sayfalama(s, n);
      assert.strictEqual(r.sira, hepsi, `${s}/${n}`);
      assert.strictEqual(r.gecerli, '0' + s, `${s}/${n}`);
      assert.strictEqual(r.sinif, 'sayfalama', `${s}/${n}`);
    }
  }
});

test('sayfalama: uzun listede ilk, son ve geçerli sayfanın çevresi; 7 yer', async () => {
  assert.strictEqual((await sayfalama(2, 7)).sira, '01 02 03 04 05 06 07');
  assert.strictEqual((await sayfalama(1, 12)).sira, '01 02 03 04 05 … 12');
  assert.strictEqual((await sayfalama(4, 12)).sira, '01 02 03 04 05 … 12');
  assert.strictEqual((await sayfalama(5, 12)).sira, '01 … 04 05 06 … 12');
  assert.strictEqual((await sayfalama(9, 12)).sira, '01 … 08 09 10 11 12');
  assert.strictEqual((await sayfalama(12, 12)).sira, '01 … 08 09 10 11 12');
});

test('sayfalama: her konumda geçerli sayfa ve komşuları görünür, "…" en az iki sayfanın yerine geçer', async () => {
  for (let n = 6; n <= 15; n++) {
    for (let s = 1; s <= n; s++) {
      const r = await sayfalama(s, n);
      const sira = r.sira.split(' ');
      assert.strictEqual(r.sinif, 'sayfalama uzun');
      assert.strictEqual(sira.length, Math.min(n, 7), `${s}/${n}: ${r.sira}`);
      assert.strictEqual(Number(r.gecerli), s);
      for (const k of [1, s - 1, s, s + 1, n].filter((k) => k >= 1 && k <= n)) assert.ok(sira.map(Number).includes(k), `${s}/${n} içinde ${k}`);
      sira.forEach((x, i) => { if (x === '…') assert.ok(sira[i + 1] - sira[i - 1] >= 3, `${s}/${n}: ${r.sira}`); });
    }
  }
});
