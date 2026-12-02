// Hız sınırlarının ortak parçaları: Türkçe 429 yanıtı ve girişsiz form uçlarının (POST /teklif, POST /planla/kaydet) önündeki
// geniş genel sınır. Sayaç anahtarı lib/istemci-ip.js'ten gelir.
const rateLimit = require('express-rate-limit');
const istemciIp = require('./istemci-ip');

// Sınır aşılınca kaç saniye sonra yeniden denenebilir (en az 1)
function kalanSaniye(req, pencereMs) {
  const r = req.rateLimit && req.rateLimit.resetTime;
  const bitis = r instanceof Date ? r.getTime() : Date.now() + pencereMs;
  return Math.max(1, Math.ceil((bitis - Date.now()) / 1000));
}

// Türkçe 429: genel hata sayfası (lib/hata.js; JSON bekleyen uçlara { hata }). Retry-After başlığı yazılır.
function turkce429(pencereMs) {
  return (req, res, next) => {
    res.set('Retry-After', String(kalanSaniye(req, pencereMs)));
    const hata = new Error('Hız sınırı aşıldı');
    hata.status = 429;
    hata.type = 'hiz_siniri';
    next(hata);
  };
}

// Genel POST sınırı: doğrulamadan, gövdeyi işlemeden ve veritabanına (plan okuma vb.) gitmeden ÖNCE çalışır. Asıl iş sınırlarından
// (5 geçerli teklif, 10 plan kaydı) çok daha geniştir: yalnız hatalı / bozuk gönderi seline karşıdır (doğrulama hatası asıl sınıra
// sayılmaz). İstemci başına 15 dakikada 60 POST (GENEL_POST_SINIRI ile ayarlanır, her istekte okunur). Aynı istek iki yönlendiricide
// (routes/planla.js ve routes/site.js POST /teklif) geçse de bir kez sayılır.
const GENEL_PENCERE_MS = 15 * 60 * 1000;
const genelSinir = rateLimit({
  windowMs: GENEL_PENCERE_MS, standardHeaders: true, legacyHeaders: false, keyGenerator: istemciIp.anahtar,
  limit: () => { const n = Number(process.env.GENEL_POST_SINIRI); return Number.isInteger(n) && n > 0 ? n : 60; },
  requestPropertyName: 'genelPostSiniri',
  handler: (req, res, next) => {
    req.rateLimit = req.genelPostSiniri;
    turkce429(GENEL_PENCERE_MS)(req, res, next);
  },
});
function genelPost(req, res, next) {
  if (req.genelPostSayildi) return next();
  req.genelPostSayildi = true;
  return genelSinir(req, res, next);
}

// Veritabanından görsel okuyan girişsiz GET uçları: istemci başına dakikalık sınır (env ile ayarlanır, her istekte okunur).
// RateLimit-* başlıkları yazılmaz: görsel yanıtları önbelleğe alınır.
const GORSEL_PENCERE_MS = 60 * 1000;
function gorselSiniri(envAdi, varsayilan, ek = {}) {
  return rateLimit({
    windowMs: GORSEL_PENCERE_MS, standardHeaders: false, legacyHeaders: false, keyGenerator: istemciIp.anahtar,
    limit: () => { const n = Number(process.env[envAdi]); return Number.isInteger(n) && n > 0 ? n : varsayilan; },
    handler: turkce429(GORSEL_PENCERE_MS),
    ...ek,
  });
}

module.exports = { turkce429, kalanSaniye, genelPost, genelSinir, gorselSiniri };
