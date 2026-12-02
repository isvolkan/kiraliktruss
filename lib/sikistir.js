// HTTP sıkıştırma (paket yok; Node'un yerleşik zlib'i). İki ara katman:
//  - dinamik: res.send'e giden HTML / JSON / CSS / JS / SVG gövdesini isteğin Accept-Encoding'ine göre br ya da gzip ile sıkıştırır.
//    res.render ve res.json da res.send'i çağırdığı için hepsi kapsanır. ETag Express'çe sıkıştırılmış gövdeden üretilir (kodlama
//    başına ayrı), 304 Express'in kendi yolundan gider; HEAD sıkıştırılmaz (gövdesi gitmeyecek yanıta CPU harcanmaz).
//  - statik: public/ altındaki CSS / JS / SVG / JSON dosyalarının sıkıştırılmış hâlini bellekte tutar (dosya değişme zamanı / boyutu
//    değişince yenilenir). İlk istek beklemez: sıkıştırma arka planda başlar, o istek sıkıştırmasız (express.static) gider. Range
//    istekleri ve sıkıştırma istemeyen istemciler her zaman express.static'e bırakılır (kısmi içerik bozulmaz).
// 1 KB'tan küçük gövde sıkıştırılmaz. Sıkıştırılabilir her yanıtta Vary: Accept-Encoding yazılır (vekiller kodlamaları karıştırmasın).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const varlik = require('./varlik');

const ESIK = 1024;
const TURLER = /^\s*(text\/html|text\/css|text\/javascript|application\/javascript|application\/json|image\/svg\+xml)\s*(;|$)/i;
const STATIK_TURLER = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};
const { BROTLI_PARAM_QUALITY, BROTLI_PARAM_MODE, BROTLI_MODE_TEXT, BROTLI_PARAM_SIZE_HINT } = zlib.constants;

// Accept-Encoding → 'br' | 'gzip' | null. q=0 o kodlamayı kapatır; '*' tanımsız kodlamaların değeridir. Eşitlikte br seçilir.
function kodlamaSec(baslik) {
  if (typeof baslik !== 'string' || !baslik) return null;
  const q = Object.create(null);
  for (const parca of baslik.split(',')) {
    const [ad, ...ek] = parca.trim().split(';');
    if (!ad) continue;
    let deger = 1;
    for (const e of ek) {
      const m = /^\s*q\s*=\s*([0-9.]+)\s*$/i.exec(e);
      if (m) deger = Number(m[1]);
    }
    q[ad.trim().toLowerCase()] = Number.isFinite(deger) ? deger : 0;
  }
  const al = (k) => (k in q ? q[k] : ('*' in q ? q['*'] : 0));
  const br = al('br'), gz = al('gzip');
  if (br > 0 && br >= gz) return 'br';
  if (gz > 0) return 'gzip';
  return null;
}

// ---------- Dinamik yanıtlar ----------
// Asenkron sıkıştırma (libuv iş parçacığı havuzu): ağır HTML sayfalarında olay döngüsünü kilitlemez.
// Dinamik Brotli kalitesi 4 (0.1 vCPU'da hız/oran dengesi); gzip düzeyi 6.
function dinamikSikistir(govde, kod) {
  return new Promise((ok, ret) => {
    const bitti = (err, cikti) => (err ? ret(err) : ok(cikti));
    if (kod === 'br') {
      zlib.brotliCompress(govde, { params: { [BROTLI_PARAM_QUALITY]: 4, [BROTLI_PARAM_MODE]: BROTLI_MODE_TEXT, [BROTLI_PARAM_SIZE_HINT]: govde.length } }, bitti);
    } else {
      zlib.gzip(govde, { level: 6 }, bitti);
    }
  });
}

function dinamik(req, res, next) {
  const gonder = res.send;
  res.send = function sikistirarakGonder(govde) {
    if (typeof govde !== 'string' && !Buffer.isBuffer(govde)) return gonder.call(this, govde); // nesne → res.json → yine buraya
    if (typeof govde === 'string' && !this.get('Content-Type')) this.type('html'); // Express'in res.send'de yapacağı
    const tur = String(this.get('Content-Type') || '');
    if (!TURLER.test(tur)) return gonder.call(this, govde);
    this.vary('Accept-Encoding');
    const kod = kodlamaSec(req.headers['accept-encoding']);
    const ham = typeof govde === 'string' ? Buffer.from(govde, 'utf8') : govde;
    if (!kod || req.method === 'HEAD' || ham.length < ESIK || this.get('Content-Encoding') || this.statusCode === 204 || this.statusCode === 304
      || /no-transform/i.test(String(this.get('Cache-Control') || ''))) return gonder.call(this, govde);
    // Önce asenkron sıkıştır: zlib hata verirse Content-Encoding yazmadan sıkıştırmasız gövde gider
    (this.locals || (this.locals = {})).sikistiriliyor = true; // başlıklar henüz gitmedi ama yanıt verildi (hataKoruma)
    dinamikSikistir(ham, kod).then(
      (sikisik) => {
        if (this.headersSent || this.writableEnded || this.destroyed) return;
        // Gövde Buffer olunca Express charset eklemez: metin gövdesinin türüne utf-8 yazılır
        if (typeof govde === 'string' && !/charset=/i.test(tur)) this.set('Content-Type', tur + '; charset=utf-8');
        this.set('Content-Encoding', kod);
        gonder.call(this, sikisik);
      },
      (err) => {
        console.error('Dinamik yanıt sıkıştırılamadı:', err.message);
        if (this.headersSent || this.writableEnded || this.destroyed) return;
        gonder.call(this, govde);
      },
    );
    return this;
  };
  next();
}

// Hata işleyiciden önce bağlanır (app.js): yanıt sıkıştırılırken gelen hata ikinci yanıt üretmez, yalnız loglanır.
function hataKoruma(err, req, res, next) {
  if (!res.locals || !res.locals.sikistiriliyor) return next(err);
  console.error('Yanıt verildikten sonra hata:', err);
}

// ---------- Statik dosyalar ----------
const bellek = new Map(); // 'dosya|kod' → { mtimeMs, size, etag, veri }
const suren = new Map();  // 'dosya|kod' → Promise (aynı dosya iki kez sıkıştırılmasın)
let bellekBayt = 0;
// Sıkıştırılmış kopyaların toplam bayt tavanı. Testler bu nesneyi geçici olarak küçültür.
const SINIRLAR = { bellekBayt: 64 * 1024 * 1024 };

function statikSikistir(veri, kod) {
  return new Promise((ok, ret) => {
    const bitti = (err, cikti) => (err ? ret(err) : ok(cikti));
    if (kod === 'br') {
      zlib.brotliCompress(veri, { params: { [BROTLI_PARAM_QUALITY]: 11, [BROTLI_PARAM_MODE]: BROTLI_MODE_TEXT, [BROTLI_PARAM_SIZE_HINT]: veri.length } }, bitti);
    } else zlib.gzip(veri, { level: 9 }, bitti);
  });
}

// Dosyanın sıkıştırılmış hâlini (arka planda) hazırlar; bitince belleğe yazar. Hata yalnız loglanır.
function hazirla(dosya, kod, st) {
  const anahtar = `${dosya}|${kod}`;
  if (suren.has(anahtar)) return suren.get(anahtar);
  const is = fs.promises.readFile(dosya)
    .then((veri) => statikSikistir(veri, kod).then((cikti) => {
      const eski = bellek.get(anahtar);
      const eskiBayt = eski ? eski.veri.length : 0;
      if (bellekBayt - eskiBayt + cikti.length > SINIRLAR.bellekBayt) { // sınır: sıkıştırmasız sunulur
        if (bellek.delete(anahtar)) bellekBayt -= eskiBayt; // bayat kopya yer tutmasın, bir daha da düşülmesin
        return;
      }
      bellek.set(anahtar, {
        mtimeMs: st.mtimeMs, size: st.size, veri: cikti,
        etag: `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}-${kod}"`,
      });
      bellekBayt += cikti.length - eskiBayt;
    }))
    .catch((err) => console.error(`Sıkıştırılamadı (${path.basename(dosya)}):`, err.message))
    .finally(() => suren.delete(anahtar));
  suren.set(anahtar, is);
  return is;
}

async function statik(req, res, next) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const uzanti = path.extname(req.path).toLowerCase();
  const tur = STATIK_TURLER[uzanti];
  if (!tur) return next();
  let yol;
  try { yol = decodeURIComponent(req.path); } catch { return next(); }
  const dosya = varlik.dosyaYolu(yol);
  if (!dosya) return next();
  let st;
  try { st = await fs.promises.stat(dosya); } catch { return next(); }
  if (!st.isFile()) return next();
  res.vary('Accept-Encoding');
  const kod = kodlamaSec(req.headers['accept-encoding']);
  if (!kod || st.size < ESIK || req.headers.range) return next();
  const kayit = bellek.get(`${dosya}|${kod}`);
  if (!kayit || kayit.mtimeMs !== st.mtimeMs || kayit.size !== st.size) {
    hazirla(dosya, kod, st);
    return next(); // bu istek sıkıştırmasız; sonraki istekler bellekten
  }
  res.set('Content-Type', tur);
  res.set('Content-Encoding', kod);
  res.set('Last-Modified', st.mtime.toUTCString());
  res.set('ETag', kayit.etag);
  const cc = varlik.onbellekBasligi(req, yol);
  res.set('Cache-Control', cc || (process.env.NODE_ENV === 'production' ? 'public, max-age=604800' : 'public, max-age=0'));
  if (req.fresh) return res.status(304).end();
  res.set('Content-Length', String(kayit.veri.length));
  res.status(200);
  if (req.method === 'HEAD') return res.end();
  res.end(kayit.veri);
}

// Açılışta public/ altındaki CSS / JS / SVG dosyalarını arka planda br + gzip olarak hazırlar (ilk ziyaretçi de sıkıştırılmış alsın).
async function isit(kok = varlik.KOK) {
  const dosyalar = [];
  const gez = async (klasor) => {
    for (const g of await fs.promises.readdir(klasor, { withFileTypes: true })) {
      if (g.name.startsWith('.')) continue;
      const tam = path.join(klasor, g.name);
      if (g.isDirectory()) await gez(tam);
      else if (STATIK_TURLER[path.extname(g.name).toLowerCase()]) dosyalar.push(tam);
    }
  };
  await gez(kok);
  for (const d of dosyalar) {
    const st = await fs.promises.stat(d);
    if (st.size < ESIK) continue;
    for (const kod of ['br', 'gzip']) await hazirla(d, kod, st); // sırayla: iş parçacığı havuzunu tıkamasın
  }
  return dosyalar.length;
}

function temizle() { bellek.clear(); bellekBayt = 0; }

const durum = () => ({ kayit: bellek.size, bellekBayt });

module.exports = { kodlamaSec, dinamik, hataKoruma, statik, hazirla, isit, temizle, durum, SINIRLAR, ESIK };
