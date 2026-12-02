// POST /olay: sitedeki olay işaretçisi (public/js/olay.js, navigator.sendBeacon). Yanıt boş 204 (hız sınırında boş 429):
// kabul edilsin ya da elensin ziyaretçiye hiçbir şey sızmaz. Elenenler: yönetici oturumu, bot / boş kullanıcı ajanı,
// kendi sitemizden geldiği belli olmayan istek, bilinmeyen tür ya da yol (olmayan çalışma sayfası dahil), türüne uymayan
// yol, kısa sürede tekrarlanan aynı olay, istemcinin saatlik payı, günlük genel tavan (lib/olay.js TAVAN).
// Saklanan: tür, sayfa yolu, cihaz türü, zaman. IP yalnız bellekteki hız sınırı / tekrar denetiminde kullanılır, yazılmaz.
// Not: tarayıcı dışı bir istemci başlıkları taklit edebilir; sayılar kimliksiz ve doğrulanmamıştır, sınırlar zararı sınırlar.
const express = require('express');
const rateLimit = require('express-rate-limit');
const istemciIp = require('../lib/istemci-ip');
const olay = require('../lib/olay');
const { ayniKaynak } = require('../lib/ayni-kaynak');

const router = express.Router();

// İstemci başına dakikada 40 istek (bir sayfa gezintisi ~1-3 istek); aşılırsa 429 (boş) döner
const sinir = rateLimit({
  windowMs: 60 * 1000, limit: 40, standardHeaders: false, legacyHeaders: false, keyGenerator: istemciIp.anahtar,
  handler: (req, res) => res.status(429).end(),
});

// Aynı istemcinin aynı olayı kısa sürede (çift tık, yenileme) yinelemesi sayılmaz; tıklama olayları 10 dakikada bir sayılır.
// Bellekte, IP özetlenmeden yalnız anahtar olarak.
const SON = new Map();
const TEKRAR_MS = { sayfa: 4000, varsayilan: 10 * 60 * 1000 };
// İstemci başına saatlik pay (yazılacak olay sayısı)
const SAAT_MS = 60 * 60 * 1000;
const SAATLIK_PAY = { sayfa: 120, olay: 20 };
const SAYACLAR = new Map(); // "istemci|sayfa|olay" → { bas, n }

function tekrarMi(anahtar, tur) {
  const simdi = Date.now();
  if (SON.size > 5000) for (const [k, t] of SON) if (simdi - t > TEKRAR_MS.varsayilan) SON.delete(k);
  const onceki = SON.get(anahtar);
  SON.set(anahtar, simdi);
  return onceki !== undefined && simdi - onceki < (TEKRAR_MS[tur] || TEKRAR_MS.varsayilan);
}

function payDoldu(istemci, tur) {
  const sinif = tur === 'sayfa' ? 'sayfa' : 'olay';
  const simdi = Date.now();
  if (SAYACLAR.size > 5000) for (const [k, s] of SAYACLAR) if (simdi - s.bas > SAAT_MS) SAYACLAR.delete(k);
  const k = `${istemci}|${sinif}`;
  let s = SAYACLAR.get(k);
  if (!s || simdi - s.bas > SAAT_MS) SAYACLAR.set(k, (s = { bas: simdi, n: 0 }));
  return ++s.n > SAATLIK_PAY[sinif];
}

// İstek bu sitenin sayfasından mı? (lib/ayni-kaynak.js, form uçlarıyla ortak.) Sayaç için sıkı: tarayıcı açıkça "bu site" demeli;
// başlıksız istek ('bilinmiyor') ve adres çubuğundan gelen 'none' sayılmaz.
function ayniSite(req) {
  return ayniKaynak(req) === 'ayni' && req.get('sec-fetch-site') !== 'none';
}

// Tür yalnız anlamlı olduğu sayfadan gelebilir
const yolUyar = (tur, yol) => tur !== 'plan_teklif' || yol === '/teklif';

router.post('/olay', sinir, async (req, res) => {
  res.status(204).end(); // önce yanıt: ziyaretçi veritabanını beklemez
  try {
    if (req.session && req.session.kullanici) return; // yönetici kendi gezintisi sayılmaz
    const ua = req.get('user-agent');
    if (olay.botMu(ua) || !ayniSite(req)) return;
    const b = req.body || {};
    const tur = typeof b.tur === 'string' ? b.tur : '';
    const yol = olay.yolTemizle(b.yol);
    if (!olay.ISTEMCI_TURLERI.has(tur) || !yol || !yolUyar(tur, yol)) return;
    const istemci = istemciIp.anahtar(req);
    if (tekrarMi(`${istemci}|${tur}|${yol}`, tur) || payDoldu(istemci, tur)) return;
    if (tur === 'sayfa') await olay.sayfaSay(yol);
    else if (await olay.yolVarMi(yol)) await olay.kaydet({ tur, yol, cihaz: olay.cihazTuru(ua) });
  } catch (err) {
    console.error('Olay işlenemedi:', err.message);
  }
});

module.exports = router;
