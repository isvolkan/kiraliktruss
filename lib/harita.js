// Çalışmalar sayfasının kurulum haritası: veri eşlemesi + il çizimi hazırlığı.
// Çizim verisi: public/img/harita/tr-iller.svg (Natural Earth, kamu malı; scripts/harita-uret.js üretir). Dosya bir kez okunur.
// Görünüm: views/parca/harita.ejs. Hiçbir şey tahminle doldurulmaz: eşleme aşağıdaki sözlükle yapılır, sözlükte olmayan
// "şehir" değerleri (yurt dışı, bölge adı, dağ…) haritaya KONMAZ; sayfada adıyla ve sayısıyla ayrıca yazılır.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ORNEK_SINIR = 12; // önizleme: il başına en çok bu kadar çalışma (kaydırmalı şerit; hover verisi şişmesin)
const SVG_YOLU = path.join(__dirname, '..', 'public', 'img', 'harita', 'tr-iller.svg');

// Veritabanındaki `projeler.sehir` değeri -> il (plaka kodu). `ilce` doluysa gösterimde "İl (İlçe)" yazılır.
// Süzgeç bağlantısı her zaman ham değeri (anahtarı) kullanır: /calismalar?sehir=<anahtar>.
const SEHIR_IL = {
  'İstanbul': { kod: '34' },
  'Çorlu': { kod: '59', ilce: 'Çorlu' }, // Çorlu bir ilçe; Tekirdağ iline sayılır
  'Bursa': { kod: '16' },
  'İzmir': { kod: '35' },
  'Konya': { kod: '42' },
  'Adana': { kod: '01' },
};
// Bilerek DIŞARIDA bırakılanlar (il belirtmiyor): 'Uludağ' (dağ/tesis adı), 'Çukurova' (bölge), 'Türkmenistan' (yurt dışı).

// Projeksiyon (scripts/harita-uret.js ile aynı): boylam/enlem -> SVG birimi
const K = Math.cos(39 * Math.PI / 180), LON0 = 25.55, LAT0 = 42.3, B = 40;
const yansit = (lon, lat) => [+((lon - LON0) * K * B).toFixed(1), +((LAT0 - lat) * B).toFixed(1)];

let onbellek = null;
function cizim() {
  if (onbellek) return onbellek;
  const svg = fs.readFileSync(SVG_YOLU, 'utf8');
  const vb = svg.match(/viewBox="(-?[\d.]+) (-?[\d.]+) ([\d.]+) ([\d.]+)"/).slice(1).map(Number);
  const iller = new Map();
  for (const m of svg.matchAll(/<path id="il-(\d\d)" vector-effect="[^"]*" data-ad="([^"]*)" data-cx="([\d.-]+)" data-cy="([\d.-]+)" d="([^"]+)"\/>/g)) {
    iller.set(m[1], { kod: m[1], ad: m[2].replace(/&amp;/g, '&'), cx: +m[3], cy: +m[4], d: m[5] });
  }
  if (iller.size !== 81) throw new Error('tr-iller.svg: 81 il beklenir, ' + iller.size + ' okundu');
  // Enlem/boylam ızgarası: harita ile aynı projeksiyon
  const [vx, vy, vw, vh] = vb;
  const izgara = [];
  for (const lon of [28, 32, 36, 40, 44]) { const x = yansit(lon, LAT0)[0]; izgara.push(`M${x} ${vy}V${vy + vh}`); }
  for (const lat of [36, 38, 40, 42]) { const y = yansit(LON0, lat)[1]; izgara.push(`M${vx} ${y}H${vx + vw}`); }
  onbellek = { vb, iller, izgara: izgara.join('') };
  return onbellek;
}

// Depodan ile ince yay: iki uç arasında kuzeye doğru hafif kavisli ikinci derece eğri (uzunluğun ~%22'si kadar sapar)
function yay([x0, y0], [x1, y1]) {
  const dx = x1 - x0, dy = y1 - y0, u = Math.hypot(dx, dy) || 1;
  let nx = -dy / u, ny = dx / u;
  if (ny > 0) { nx = -nx; ny = -ny; } // kavis yukarı (kuzey) baksın
  const k = u * 0.22, r = (n) => +n.toFixed(1);
  return `M${r(x0)} ${r(y0)}Q${r((x0 + x1) / 2 + nx * k)} ${r((y0 + y1) / 2 + ny * k)} ${r(x1)} ${r(y1)}`;
}

// Harita bağlantıları süzgeç bölümüne değil haritanın kendisine döner (il değiştirirken harita ekranda kalsın)
const kutuAdresi = (a) => a.replace(/#suzgec$/, '#harita');
const yilAraligi = (ilk, son) => (ilk && son && ilk !== son ? `${ilk}–${son}` : String(ilk || son || ''));
const yuzde = (deger, bas, boy) => +(((deger - bas) / boy) * 100).toFixed(2);

// bilgi: { '<sehir ham değeri>': { n, ilk, son } }; secili: süzgeçteki sehir değeri; adres: ek => bağlantı
// ornekler: { '<sehir ham değeri>': [{ id, musteri, etkinlik, yil, v }] } — önizlemede gösterilen birkaç gerçek kayıt
// depo: { lat, lon } (config/firma.js harita); toplamCalisma: tüm kayıtlar (yeri işli olmayanları dürüstçe saymak için)
function haritaHazirla({ bilgi = {}, secili = '', adres, ornekler = {}, depo = null, toplamCalisma = null }) {
  const { vb, iller, izgara } = cizim();
  const [vx, vy, vw, vh] = vb;
  // Aynı ile giden birden çok ham değer birleştirilir; bağlantı en çok kaydı olan değere gider
  const grup = new Map();
  for (const [ham, v] of Object.entries(bilgi)) {
    const e = Object.hasOwn(SEHIR_IL, ham) && SEHIR_IL[ham];
    if (!e || !iller.has(e.kod)) continue;
    const g = grup.get(e.kod) || { kod: e.kod, n: 0, ilk: null, son: null, hamlar: [], ilce: null, ornek: [] };
    g.n += v.n; g.hamlar.push([ham, v.n]);
    for (const o of ornekler[ham] || []) g.ornek.push(o);
    if (v.ilk && (!g.ilk || v.ilk < g.ilk)) g.ilk = v.ilk;
    if (v.son && (!g.son || v.son > g.son)) g.son = v.son;
    if (e.ilce) g.ilce = e.ilce;
    grup.set(e.kod, g);
  }
  const veri = [...grup.values()].map((g) => {
    const il = iller.get(g.kod);
    g.hamlar.sort((a, b) => b[1] - a[1]);
    const sehir = g.hamlar[0][0];
    const aktif = g.hamlar.some(([h]) => h === secili);
    return {
      kod: g.kod, sehir, ad: il.ad, etiket: g.ilce ? `${il.ad} (${g.ilce})` : il.ad, kisa: g.ilce || il.ad,
      n: g.n, yil: yilAraligi(g.ilk, g.son), aktif,
      href: kutuAdresi(adres({ sehir: aktif ? '' : sehir })),
      d: il.d, x: il.cx, y: il.cy,
      px: yuzde(il.cx, vx, vw), py: yuzde(il.cy, vy, vh), // işaret konumu (% olarak)
      ornek: g.ornek.sort((a, b) => (b.yil || 0) - (a.yil || 0) || b.id - a.id).slice(0, ORNEK_SINIR),
    };
  }).sort((a, b) => a.kod.localeCompare(b.kod));
  const en = veri.reduce((m, v) => Math.min(m, v.n), Infinity);
  const cok = veri.reduce((m, v) => Math.max(m, v.n), 0);
  // İşaret boyu: alanı iş sayısıyla orantılı (yarıçap ~ karekök); en çok işi olan il 1
  for (const v of veri) v.oran = +Math.sqrt(v.n / cok).toFixed(3);
  // Depo ve depodan illere yaylar. Depo İstanbul'da: İstanbul'a yay çizilmez.
  let depoNokta = null;
  if (depo && Number.isFinite(depo.lat) && Number.isFinite(depo.lon)) {
    const [x, y] = yansit(depo.lon, depo.lat);
    depoNokta = { x, y, px: yuzde(x, vx, vw), py: yuzde(y, vy, vh) };
    for (const v of veri) {
      if (v.kod !== '34') { v.yay = yay([x, y], [v.x, v.y]); continue; }
      // İstanbul dairesi il merkezi yerine depoya (yine İstanbul ilinin içinde) oturur: yaylar bu daireden çıkar, ikisi çakışmaz
      v.depo = true; v.px = depoNokta.px; v.py = depoNokta.py;
    }
  }
  // Yeri haritada olmayanlar: il olmayan yer adları (adıyla, kendi süzgeciyle) ve kaydında şehir yazmayanlar (yalnız sayı)
  const disarida = Object.entries(bilgi).filter(([ham]) => !Object.hasOwn(SEHIR_IL, ham))
    .map(([sehir, v]) => ({ sehir, n: v.n, href: adres({ sehir }) }))
    .sort((a, b) => a.sehir.localeCompare(b.sehir, 'tr'));
  const sehirli = Object.values(bilgi).reduce((t, v) => t + v.n, 0);
  return {
    vb: vb.join(' '), izgara, veri, tumuHref: kutuAdresi(adres({ sehir: '' })),
    secili: veri.find((v) => v.aktif) || null,
    enAz: veri.length ? en : 0, enCok: veri.length ? cok : 0,
    toplam: veri.reduce((t, v) => t + v.n, 0),
    depo: depoNokta, disarida,
    sehirsiz: Number.isFinite(toplamCalisma) ? Math.max(0, toplamCalisma - sehirli) : null,
  };
}

module.exports = { SEHIR_IL, haritaHazirla, yilAraligi, kutuAdresi, yansit };
