// CSRF koruması (kütüphanesiz). Başka bir site, girişli yöneticinin tarayıcısına form gönderterek işlem yaptıramasın diye
// yönetimdeki her POST formu gizli alanda (_csrf) bir jeton taşır; sunucu bunu beklenen değerle karşılaştırır.
// İki kaynak:
//  - Girişli yönetici: 16 baytlık (128 bit) ham sır oturumda (req.session.csrf) tutulur.
//  - Girişsiz ziyaretçi (yalnız /yonetim/giris formu): oturum AÇILMAZ (her bot isteği oturumlar tablosuna satır yazmasın).
//    İmzalı çift gönderim: tarayıcıya rastgele 32 bayt çerezle verilir (HttpOnly, SameSite=Lax; canlıda __Host- önekiyle
//    Secure, Path=/, Domain yok — alt alan adı çerez atma / Login CSRF engellenir), beklenen 16 baytlık sır bu değerin
//    sunucu anahtarıyla HMAC'idir. Ayrıca çapraz kaynaklı (Sec-Fetch-Site / Origin başka) POST'lar doğrudan reddedilir.
// BREACH koruması: ham sır sayfaya düz yazılmaz; her yanıtta tek kullanımlık 16 bayt rastgele maskeyle XOR'lanarak
// 64 karakterlik onaltılık dize (maske || maskeli_sır) üretilir. Aynı oturumun farklı sekmelerindeki jetonlar geçerli kalır.
const crypto = require('crypto');
const { ayniKaynak } = require('./ayni-kaynak');

const CEREZ = 'y_giris_csrf';
const DONUS_CEREZI = 'y_donus';
const SIR_BOY = 16; // 128 bit sır + 128 bit rastgele maske = 32 bayt (64 hex karakter)
// Anahtar: SESSION_SECRET (canlıda app.js zorunlu tutar); yoksa süreç başına rastgele (sunucu yeniden başlayınca açık giriş
// formu bir kez 403 verir, sayfa yenilenince düzelir — oturumlarla aynı bedel).
const ANAHTAR = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const uretimMi = () => process.env.NODE_ENV === 'production';
const cerezAdi = (ad) => (uretimMi() ? '__Host-' + ad : ad);
const cerezSecenek = (ek = {}) => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: uretimMi(),
  path: uretimMi() ? '/' : '/yonetim',
  ...ek,
});
const imzaSir = (deger) => crypto.createHmac('sha256', ANAHTAR).update('giris-csrf:' + deger).digest().subarray(0, SIR_BOY);

// Çerez başlığından tek bir çerezi okur (cookie-parser yok). Aynı adla birden çok farklı değer gelirse (çerez gölgeleme) boş döner.
function cerezOku(req, ad) {
  const baslik = req.headers.cookie;
  if (typeof baslik !== 'string') return '';
  let bulunan = null;
  for (const parca of baslik.split(';')) {
    const i = parca.indexOf('=');
    if (i > 0 && parca.slice(0, i).trim() === ad) {
      let deger;
      try { deger = decodeURIComponent(parca.slice(i + 1).trim()); } catch { return ''; }
      if (bulunan !== null && bulunan !== deger) return '';
      bulunan = deger;
    }
  }
  return bulunan || '';
}

function cerezYaz(res, ad, deger, { maxAge } = {}) {
  res.cookie(cerezAdi(ad), deger, cerezSecenek(maxAge !== undefined ? { maxAge } : {}));
}

// 16 baytlık sırrı her yanıtta taze rastgele maskeyle XOR'lar → 64 hex karakter
function maskele(sir) {
  const maske = crypto.randomBytes(SIR_BOY);
  const gizli = Buffer.allocUnsafe(SIR_BOY);
  for (let i = 0; i < SIR_BOY; i++) gizli[i] = sir[i] ^ maske[i];
  return Buffer.concat([maske, gizli]).toString('hex');
}

// 64 hex maskeli jetonu çözüp beklenen 16 baytlık sırla sabit sürede (timingSafeEqual) karşılaştırır
function maskeliEsit(gelen, beklenen) {
  if (typeof gelen !== 'string' || !/^[0-9a-f]{64}$/.test(gelen) || !Buffer.isBuffer(beklenen) || beklenen.length !== SIR_BOY) return false;
  const ham = Buffer.from(gelen, 'hex');
  const aday = Buffer.allocUnsafe(SIR_BOY);
  for (let i = 0; i < SIR_BOY; i++) aday[i] = ham[SIR_BOY + i] ^ ham[i];
  return crypto.timingSafeEqual(aday, beklenen);
}

// Girişli yöneticinin oturumdaki sırrından bu yanıt için maskeli jeton üretir (yoksa 16 rastgele bayt oturuma yazılır)
function jeton(req) {
  if (!/^[0-9a-f]{32,64}$/.test(req.session.csrf || '')) {
    req.session.csrf = crypto.randomBytes(SIR_BOY).toString('hex');
  }
  return maskele(Buffer.from(req.session.csrf.slice(0, 32), 'hex'));
}

// Giriş formunun maskeli jetonu: çerezdeki geçerli değerin HMAC'i; çerez yoksa yalnız GET/HEAD isteklerinde yenisi yazılır
function girisJetonu(req, res) {
  let ham = cerezOku(req, cerezAdi(CEREZ));
  if (!/^[0-9a-f]{64}$/.test(ham)) {
    if (!['GET', 'HEAD'].includes(req.method)) return '';
    ham = crypto.randomBytes(32).toString('hex');
    cerezYaz(res, CEREZ, ham);
  }
  return maskele(imzaSir(ham));
}

// Görünümler formlara koysun diye maskeli jetonu res.locals.csrf'e koyar. Girişsiz istekte yalnız giriş sayfası jeton alır
// (diğer her sayfa girişe yönlenir); oturum satırı yalnız girişli yöneticide oluşur.
function hazirla(req, res, next) {
  if (req.session && req.session.kullanici) res.locals.csrf = jeton(req);
  else if (/^\/giris\/?$/.test(req.path)) res.locals.csrf = girisJetonu(req, res);
  else res.locals.csrf = '';
  next();
}

// GET/HEAD/OPTIONS dışındaki her istekte kaynağı ve maskeli jetonu denetler; tutmazsa 403 sayfası.
// Gövde bu noktada çözülmüş olmalı (urlencoded ya da multer); bu yüzden yönetimde multer'dan sonra çalışır.
function dogrula(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (ayniKaynak(req) === 'baska') {
    return res.status(403).render('yonetim/yasak', { baslik: 'İşlem reddedildi' });
  }
  const gelen = (req.body && req.body._csrf) || req.get('x-csrf-token');
  let beklenen = null;
  if (req.session && req.session.kullanici) {
    if (/^[0-9a-f]{32,64}$/.test(req.session.csrf || '')) beklenen = Buffer.from(req.session.csrf.slice(0, 32), 'hex');
  } else {
    const ham = cerezOku(req, cerezAdi(CEREZ));
    if (/^[0-9a-f]{64}$/.test(ham)) beklenen = imzaSir(ham);
  }
  if (maskeliEsit(gelen, beklenen)) return next();
  res.status(403).render('yonetim/yasak', { baslik: 'İşlem reddedildi' });
}

// Başarılı girişten sonra giriş çerezi silinir (yönetici artık oturum jetonunu kullanır)
function girisCereziniSil(res) {
  res.clearCookie(cerezAdi(CEREZ), cerezSecenek());
}

// ---- Girişten sonra dönülecek sayfa ----
// Oturum açmadan saklanır (kısa ömürlü çerez): girişsiz GET /yonetim/... istekleri oturum satırı yaratmasın.
// Yalnız göreli /yonetim yolu ve en çok 200 karakter kabul edilir; "//", "\" ve denetim karakterleri reddedilir.
const DONUS_EN_COK = 200;
function gecerliDonus(v) {
  return typeof v === 'string' && v.length <= DONUS_EN_COK && !/[\\\s]|\/\//.test(v)
    && /^\/yonetim(\/[\w\-/.?=&%]*)?$/.test(v);
}
function donusYaz(req, res) {
  if (gecerliDonus(req.originalUrl)) cerezYaz(res, DONUS_CEREZI, req.originalUrl, { maxAge: 30 * 60 * 1000 });
}
function donusAl(req, res) {
  const ad = cerezAdi(DONUS_CEREZI);
  const v = cerezOku(req, ad);
  if (v) res.clearCookie(ad, cerezSecenek());
  return gecerliDonus(v) ? v : '/yonetim';
}

module.exports = { jeton, hazirla, dogrula, girisCereziniSil, gecerliDonus, donusYaz, donusAl, cerezOku };
