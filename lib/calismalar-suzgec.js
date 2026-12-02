// Çalışmalar süzgecinin veri modeli (views/calismalar.ejs; tasarım: docs/ai/tasarim/calismalar-filtre-OZET.md §11–12).
// Yıllar ve türler kodda sabit değil: projelerin gerçek yıl / tür değerlerinden ve sayımlarından üretilir (routes/site.js).
// Site yönetimden güncellendikçe (yeni yıllar, yeni türler) kiriş ve tür kelimeleri kendiliğinden uyar. Hiçbir şey birleşmez
// ya da açılıra saklanmaz: taşınca iki şerit de tek satırda yatay kayar (süzgecin yüksekliği değişmez). Görünür sayılar:
//  - Tür: "Tümü" sabit, yanındaki şeritte aynı anda TUR_GORUNEN tür (telefonda TUR_GORUNEN_DAR); fazlası kayar.
//  - Yıl: aynı anda YIL_GORUNEN yıl (düğüm genişliği = şerit / YIL_GORUNEN; telefonda YIL_GORUNEN_DAR); fazlası kayar.
// Saf işlevler: veritabanına dokunmaz (tür adları çağırandan gelir), testler sahte veriyle çağırır (test/calismalar-suzgec.test.js).

const TUR_GORUNEN = 3, TUR_GORUNEN_DAR = 2;  // tür şeridinde aynı anda görünen tür (≤480 px: _DAR)
const YIL_GORUNEN = 11, YIL_GORUNEN_DAR = 6; // yıl kirişinde aynı anda görünen yıl (≤480 px: _DAR)
const YIL_ALT = 1900, YIL_UST = 2100;

// Türün görünen adı: adlar = { anahtar: ad } (turler tablosundan, lib/turler.js); tabloda yoksa addan üretilir ("ic-mekan" → "İc mekan")
const { adBul } = require('./turler');
const turAdi = (tur, adlar) => adBul(adlar, tur);

const yilMi = (v) => /^\d{4}$/.test(String(v)) && +v >= YIL_ALT && +v <= YIL_UST;

// Yıl kirişi. yillar: iş olan yıllar; yilSayilari: { yıl: sayı }. Seçim: yil (tek yıl) ya da yilMin / yilMax (adresle verilen aralık;
// arayüzde aralık düğümü yok, ama elle verilen aralığın yılları "içerir" olarak işaretlenir).
// Dönüş: { dugumler, birim, enCok, ilk, son, yol } — birim: düğüm (panel) sayısı; enCok: TÜM yılların en büyük sayısı (çubuk ölçeği).
// Düğüm: { ilk, son, n (0 = iş yok, null = iş var ama sayı bilinmiyor), secili, icerir, yuzyil, kalan, ad }
function yilKirisi({ yillar = [], yilSayilari = {}, yil = '', yilMin = '', yilMax = '' } = {}) {
  const say = yilSayilari || {};
  const isli = [...new Set([...(yillar || []), ...Object.keys(say).filter((k) => say[k] > 0)].filter(yilMi).map(Number))].sort((a, b) => a - b);
  if (!isli.length) return { dugumler: [], birim: 0, enCok: 1, ilk: null, son: null, yol: '' };
  const ilk = isli[0], son = isli[isli.length - 1];
  const sayi = (y) => (isli.includes(y) ? (say[y] > 0 ? +say[y] : null) : 0);
  const secYil = yilMi(yil) ? +yil : null;
  let secMin = !secYil && yilMi(yilMin) ? +yilMin : null, secMax = !secYil && yilMi(yilMax) ? +yilMax : null;
  if (secMin != null && secMax != null && secMin > secMax) [secMin, secMax] = [secMax, secMin];
  const aralikta = (y) => (secMin != null || secMax != null) && (secMin == null || y >= secMin) && (secMax == null || y <= secMax);

  // İlk işli yıldan son yıla kesintisiz, her yıl bir düğüm (boş yıl da: dürüst zaman çizgisi)
  const dugumler = [];
  for (let y = ilk; y <= son; y++) {
    dugumler.push({
      ilk: y, son: y, n: sayi(y),
      secili: secYil === y, icerir: secYil == null && aralikta(y),
      yuzyil: String(y).slice(0, 2), kalan: String(y).slice(2), ad: String(y),
    });
  }
  const enCok = Math.max(1, ...dugumler.map((d) => d.n || 0));
  const birim = dugumler.length;
  // Warren kirişi: üst ve alt başlık + zikzak dikmeler; her düğüm kendi panelinin ortasında üst başlığa oturur.
  // Yol bütün yılları kapsar: şerit kayınca kiriş de kesintisiz birlikte kayar.
  let zikzak = '';
  for (let i = 0; i < birim; i++) zikzak += `L${i * 10 + 5} 1L${i * 10 + 10} 13`;
  const yol = `M0 1H${birim * 10}M0 13H${birim * 10}M0 13${zikzak}`;
  return { dugumler, birim, enCok, ilk, son, yol };
}

// Tür kelimeleri. turSayilari: { tumu, <tür>: sayı, … } (routes/site.js gerçek sayımdan); adlar: { anahtar: ad } (turler tablosu).
// Sıra: çoktan aza, eşitlikte ada göre (şeridin başında en çok işi olanlar görünür).
// Dönüş: { tumu, turler: [{ deger, ad, n }], secili, seciliAd }
function turListesi(turSayilari = {}, secili = '', adlar = null) {
  const ts = turSayilari || {};
  const turler = Object.keys(ts).filter((k) => k !== 'tumu' && k).map((deger) => ({ deger, ad: turAdi(deger, adlar), n: +ts[deger] || 0 }))
    .sort((a, b) => b.n - a.n || a.ad.localeCompare(b.ad, 'tr'));
  const tumu = typeof ts.tumu === 'number' ? ts.tumu : turler.reduce((t, x) => t + x.n, 0);
  const sec = turler.some((x) => x.deger === secili) ? secili : '';
  return { tumu, turler, secili: sec, seciliAd: sec ? turAdi(sec, adlar) : '' };
}

module.exports = { TUR_GORUNEN, TUR_GORUNEN_DAR, YIL_GORUNEN, YIL_GORUNEN_DAR, turAdi, yilMi, yilKirisi, turListesi };
