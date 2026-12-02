// Türkiye il haritasını üretir: public/img/harita/tr-iller.svg
//
// Kaynak: Natural Earth "Admin 1 – States, Provinces" 1:10m (https://www.naturalearthdata.com/), KAMU MALI (public domain),
//   dosya: ne_10m_admin_1_states_provinces.geojson  (örn. github.com/nvkelso/natural-earth-vector/geojson/)
// Kullanım: node scripts/harita-uret.js <ne_10m_admin_1_states_provinces.geojson> [cikti.svg]
//   Girdi dosyası depoya konmaz (~40 MB, tüm dünya); yalnız Türkiye'nin 81 ili alınır, sadeleştirilir, tek SVG'ye yazılır.
//
// Çıktı biçimi (lib/harita.js bu biçimi okur): <g id="iller"> içinde her il tek <path id="il-<plaka>" data-ad="…" data-cx data-cy d="…"/>.
//   Sayfa tüm kümeyi önbelleklenen dosyadan <use href="/img/harita/tr-iller.svg#iller"> ile çizer (renkler/çizgi kalınlığı kullanan yerden miras alınır).
// Projeksiyon: eş dikdörtgen, boylam ölçeği cos(39°) ile düzeltilmiş (Türkiye'nin orta enlemi); 1° enlem = 40 birim.
// Sadeleştirme: Douglas–Peucker (tolerans TOL birim), çok küçük adacıklar atılır, koordinatlar 1 ondalık, göreli komutlar.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const girdi = process.argv[2];
const cikti = process.argv[3] || path.join(__dirname, '..', 'public', 'img', 'harita', 'tr-iller.svg');
if (!girdi) { console.error('Kullanım: node scripts/harita-uret.js <ne_10m_admin_1_states_provinces.geojson> [cikti.svg]'); process.exit(1); }

const TOL = 0.28;          // Douglas–Peucker toleransı (SVG birimi)
const EN_KUCUK_ALAN = 2.0; // bundan küçük halkalar (adacık) atılır (birim²)
const BIRIM = 40;          // 1° enlem
const K = Math.cos(39 * Math.PI / 180);
const LON0 = 25.55, LAT0 = 42.3; // sol-üst köşe

const proje = ([lon, lat]) => [(lon - LON0) * K * BIRIM, (LAT0 - lat) * BIRIM];

function dp(n, tol) {
  if (n.length < 4) return n;
  const keep = new Uint8Array(n.length); keep[0] = keep[n.length - 1] = 1;
  const yig = [[0, n.length - 1]];
  while (yig.length) {
    const [a, b] = yig.pop();
    let md = 0, mi = -1;
    const [ax, ay] = n[a], [bx, by] = n[b];
    const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1e-9;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((n[i][0] - ax) * dy - (n[i][1] - ay) * dx) / L;
      if (d > md) { md = d; mi = i; }
    }
    if (md > tol && mi > 0) { keep[mi] = 1; yig.push([a, mi], [mi, b]); }
  }
  return n.filter((_, i) => keep[i]);
}
const alan = (h) => { let s = 0; for (let i = 0; i < h.length; i++) { const [x1, y1] = h[i], [x2, y2] = h[(i + 1) % h.length]; s += x1 * y2 - x2 * y1; } return s / 2; };
function agirlik(h) { // halkanın ağırlık merkezi
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < h.length; i++) { const [x1, y1] = h[i], [x2, y2] = h[(i + 1) % h.length]; const c = x1 * y2 - x2 * y1; a += c; cx += (x1 + x2) * c; cy += (y1 + y2) * c; }
  a /= 2; return a ? [cx / (6 * a), cy / (6 * a)] : h[0];
}

const g = JSON.parse(fs.readFileSync(girdi, 'utf8'));
const iller = g.features.filter((f) => f.properties.iso_a2 === 'TR' && /^TR-\d\d$/.test(f.properties.iso_3166_2 || ''));
if (iller.length !== 81) { console.error('Beklenen 81 il, bulunan ' + iller.length); process.exit(1); }

const sonuc = [];
let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
for (const f of iller) {
  const parcalar = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
  const halkalar = [];
  for (const poly of parcalar) {
    const dis = poly[0].map(proje); // delikler (il içinde il yok) yok sayılır
    if (Math.abs(alan(dis)) < EN_KUCUK_ALAN) continue;
    let s = dp(dis.slice(0, -1), TOL);
    if (s.length < 3) continue;
    halkalar.push(s);
  }
  if (!halkalar.length) continue;
  halkalar.sort((a, b) => Math.abs(alan(b)) - Math.abs(alan(a)));
  const [cx, cy] = agirlik(halkalar[0]);
  let d = '';
  for (const h of halkalar) {
    let px = 0, py = 0, parca = '';
    h.forEach(([x, y], i) => {
      const rx = +x.toFixed(1), ry = +y.toFixed(1);
      if (i === 0) { parca += 'M' + rx + ' ' + ry; } else { parca += 'l' + +(rx - px).toFixed(1) + ' ' + +(ry - py).toFixed(1); }
      px = rx; py = ry;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    });
    d += parca + 'z';
  }
  d = d.replace(/ -/g, '-').replace(/l0 /g, 'v').replace(/(\d) (-?\d)/g, '$1 $2');
  const kod = f.properties.iso_3166_2.slice(3);
  const ad = (f.properties.name_tr || f.properties.name).replace(/&/g, '&amp;');
  sonuc.push({ kod, ad, cx: +cx.toFixed(1), cy: +cy.toFixed(1), d });
}
sonuc.sort((a, b) => a.kod.localeCompare(b.kod));

const pad = 4;
const vx = Math.floor(minX - pad), vy = Math.floor(minY - pad);
const vw = Math.ceil(maxX + pad) - vx, vh = Math.ceil(maxY + pad) - vy;
const svg =
`<?xml version="1.0" encoding="UTF-8"?>
<!-- Türkiye il sınırları (81 il). Kaynak: Natural Earth, Admin 1 – States, Provinces, 1:10m — KAMU MALI (public domain),
     https://www.naturalearthdata.com/ . Sadeleştirme/projeksiyon: scripts/harita-uret.js (Douglas–Peucker ${TOL}, 1° enlem = ${BIRIM} birim). -->
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx} ${vy} ${vw} ${vh}" width="${vw}" height="${vh}">
<g id="iller">
${sonuc.map((i) => `<path id="il-${i.kod}" vector-effect="non-scaling-stroke" data-ad="${i.ad}" data-cx="${i.cx}" data-cy="${i.cy}" d="${i.d}"/>`).join('\n')}
</g>
</svg>
`;
fs.mkdirSync(path.dirname(cikti), { recursive: true });
fs.writeFileSync(cikti, svg);
console.log(`${sonuc.length} il, ${(Buffer.byteLength(svg) / 1024).toFixed(1)} KB, viewBox ${vx} ${vy} ${vw} ${vh} -> ${cikti}`);
