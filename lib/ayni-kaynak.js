// İstek bu sitenin sayfasından mı? Tarayıcılar Sec-Fetch-Site ve/veya Origin gönderir. Dönüş:
//   'ayni'       — tarayıcı "bu site" diyor (Sec-Fetch-Site: same-origin / none ya da Origin = Host)
//   'baska'      — tarayıcı başka bir siteyi gösteriyor (cross-site, same-site alt alan adı, Origin ≠ Host)
//   'bilinmiyor' — iki başlık da yok (eski tarayıcı, komut satırı, testler) ya da yalnız Origin: null var
// (Referrer-Policy: no-referrer yüzünden aynı sitedeki form gönderiminde Origin "null" olabilir; bu tek başına "başka" sayılmaz.)
// routes/olay.js 'bilinmiyor'u da reddeder (sayaç); formlar (POST /teklif, /planla/kaydet) yalnız 'baska'yı reddeder.
function ayniKaynak(req) {
  const konum = req.get('sec-fetch-site');
  if (konum && konum !== 'same-origin' && konum !== 'none') return 'baska';
  const o = req.get('origin');
  if (o && o !== 'null') {
    // İki taraf da URL ile normalleşir: büyük harf ve şemanın varsayılan portu (:80 / :443) fark yaratmaz
    const host = req.get('host');
    if (!host || /[/\\?#@\s]/.test(host)) return 'baska';
    try {
      const u = new URL(o);
      return u.host === new URL(`${u.protocol}//${host}`).host ? 'ayni' : 'baska';
    } catch { return 'baska'; }
  }
  return konum ? 'ayni' : 'bilinmiyor';
}

// Form uçları için ara katman: başka siteden gönderilen istek 403 (Türkçe hata sayfası / JSON, lib/hata.js)
function yalnizAyniKaynak(req, res, next) {
  if (ayniKaynak(req) !== 'baska') return next();
  const hata = new Error('Başka siteden gönderilen form');
  hata.status = 403;
  hata.type = 'capraz_kaynak';
  next(hata);
}

module.exports = { ayniKaynak, yalnizAyniKaynak };
