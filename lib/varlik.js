// Yerel CSS / JS için içerik özetli adres ve önbellek başlıkları.
// Görünümler app.locals.varlik('/css/site.css') ile '/css/site.css?v=<10 haneli özet>' üretir. Özet bellekte tutulur; dosyanın
// değişme zamanı / boyutu değişince (en geç 2 sn içinde fark edilir) yeniden hesaplanır. Böylece:
//  - ?v=<güncel özet> taşıyan istek bir yıl "immutable" önbelleğe alınır (içerik değişince adres de değişir),
//  - ?v'siz CSS/JS isteği canlıda "no-cache" alır (her seferinde ETag ile doğrulanır; dağıtımdan sonra eski dosya kalmaz).
// ?v= değeri dosyanın güncel özetiyle tutmuyorsa (eski sayfa, uydurma değer) immutable verilmez: o adreste yanlış içerik bir yıl kalmasın.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const KOK = path.join(__dirname, '..', 'public');
const DENETIM_MS = 2000;
// En çok bu kadar dosya özeti tutulur; dolunca en eski kayıt gider. Testler bu nesneyi geçici olarak küçültür.
const SINIRLAR = { kayit: 500 };
const bellek = new Map(); // normalize dosya yolu → { mtimeMs, size, ozet, denetim }

const tekBolu = (yol) => yol.replace(/\/{2,}/g, '/');

// Göreli yoldan public/ altındaki dosya yolu; dışarı çıkan / gizli dosya / ters bölülü / geçersiz yol → null
function dosyaYolu(yol) {
  if (typeof yol !== 'string' || !yol.startsWith('/') || yol.includes('\0')) return null;
  const temiz = tekBolu(yol.split(/[?#]/)[0]);
  if (/\\|%5c/i.test(temiz)) return null; // Windows'ta '\' de ayırıcıdır: gizli dosya denetimini aşmasın
  if (temiz.split('/').some((p) => p.startsWith('.'))) return null;
  const tam = path.join(KOK, temiz);
  return tam.startsWith(KOK + path.sep) ? tam : null;
}

// Dosyanın kısa özeti (yoksa null). Değişme zamanı en çok DENETIM_MS'de bir denetlenir.
function ozet(yol, simdi = Date.now()) {
  const tam = dosyaYolu(yol);
  if (!tam) return null;
  const k = bellek.get(tam);
  if (k && simdi - k.denetim < DENETIM_MS) return k.ozet;
  let st;
  try { st = fs.statSync(tam); } catch { bellek.delete(tam); return null; }
  if (!st.isFile()) return null;
  if (k && k.mtimeMs === st.mtimeMs && k.size === st.size) { k.denetim = simdi; return k.ozet; }
  let icerik;
  try { icerik = fs.readFileSync(tam); } catch { return null; }
  const yeni = { mtimeMs: st.mtimeMs, size: st.size, ozet: crypto.createHash('sha256').update(icerik).digest('hex').slice(0, 10), denetim: simdi };
  if (!k && bellek.size >= SINIRLAR.kayit) bellek.delete(bellek.keys().next().value);
  bellek.set(tam, yeni);
  return yeni.ozet;
}

// Görünüm yardımcısı: '/css/site.css' → '/css/site.css?v=ab12cd34ef'. Dosya yoksa adres olduğu gibi döner.
function varlik(yol) {
  const o = ozet(yol);
  return o ? `${yol}?v=${o}` : yol;
}

const SURUMSUZ_TUR = /\.(css|js|mjs)$/i;
const YIL = 'public, max-age=31536000, immutable';

// İsteğin önbellek başlığı (yalnız kararı değişenler için; diğerleri için null → express.static'in kendi değeri kalır).
// /vendor ve /fonts: adı / klasörü sürüm taşır, her zaman bir yıl. ?v= güncel özetse bir yıl. ?v'siz (ya da bayat ?v) CSS/JS: no-cache.
function onbellekBasligi(req, yol) {
  if (/^\/(vendor|fonts)\//.test(tekBolu(yol))) return YIL;
  const v = req && req.query && typeof req.query.v === 'string' ? req.query.v : '';
  if (v && v === ozet(yol)) return YIL;
  if (SURUMSUZ_TUR.test(yol)) return 'no-cache';
  return null;
}

// express.static setHeaders: başlığı istek adresine göre düzeltir (res.req Express'in isteğidir)
function statikBasliklar(res) {
  const req = res.req;
  if (!req) return;
  const yol = req.originalUrl ? req.originalUrl.split('?')[0] : req.path;
  let cozulmus;
  try { cozulmus = decodeURIComponent(yol); } catch { return; }
  const b = onbellekBasligi(req, cozulmus);
  if (b) res.setHeader('Cache-Control', b);
}

function temizle() { bellek.clear(); }

const bellekBoyutu = () => bellek.size;

module.exports = { KOK, SINIRLAR, varlik, ozet, dosyaYolu, onbellekBasligi, statikBasliklar, temizle, bellekBoyutu };
