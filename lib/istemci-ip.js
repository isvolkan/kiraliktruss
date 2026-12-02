// Hız sınırı sayaç anahtarı: aynı istemci hep aynı anahtara düşsün, sahte başlıkla anahtar değiştirilemesin.
// Canlıda onrender.com yanıtları Cloudflare üzerinden gelir (istemci → Cloudflare → Render → uygulama).
// CF-Connecting-IP yalnız onu her istekte EZEN bir vekil varsa güvenilirdir; yoksa istemci her istekte başka bir değer
// yazıp sayacı istediği kadar bölebilir. Bu yüzden VARSAYILAN KAPALI: yalnız CF_IP_GUVEN=true iken başlığa güvenilir.
// render.yaml açıkça "false" yazar: Cloudflare arkasında özel alan adı yok, başlığın ezildiği canlıda doğrulanmadı.
// Kapalıyken / başlık yoksa / geçersizse req.ip kullanılır ("trust proxy" ayarına bağlı, app.js).
// DİKKAT: req.ip'nin canlıda gerçek ziyaretçi olduğu da doğrulanmadı; zincirde birden çok vekil X-Forwarded-For'a
// ekliyorsa req.ip bir vekil adresidir. Yayından sonra IP_TESHIS=true ile bakın. Giriş ayrıca IP'den bağımsız
// e-posta sınırıyla korunur (routes/yonetim.js).
const net = require('net');
const { ipKeyGenerator } = require('express-rate-limit');

// TRUST_PROXY çözümleyici: yalnız 0–VEKIL_ENFAZLA arası tam sayı kabul edilir.
// Bozuk/metin değer proxy-addr'da hata ya da sınırsız güven yaratır; çok büyük sayı istemcinin X-Forwarded-For ile
// hız sınırı anahtarını seçmesine izin verir. Geçersiz değerde güvenli varsayılana (1) düşer ve tek satır uyarır.
const VEKIL_VARSAYILAN = 1;
const VEKIL_ENFAZLA = 5;
function vekilSayisi(deger, uyar = console.warn) {
  if (deger === undefined || deger === null || deger === '') return VEKIL_VARSAYILAN;
  const metin = typeof deger === 'string' ? deger.trim() : String(deger);
  if (/^\d+$/.test(metin)) {
    const n = Number(metin);
    if (Number.isInteger(n) && n >= 0 && n <= VEKIL_ENFAZLA) return n;
  }
  if (typeof uyar === 'function') {
    uyar(`UYARI: Geçersiz TRUST_PROXY değeri (${JSON.stringify(String(deger).slice(0, 40))}); 0–${VEKIL_ENFAZLA} arası tam sayı beklenir, varsayılan (${VEKIL_VARSAYILAN}) kullanılıyor.`);
  }
  return VEKIL_VARSAYILAN;
}

// express-rate-limit 8: IPv6 adresleri /56 alt ağa indirgenir (tek kişi 2^64 adres kullanıp sınırı aşamasın)
// CF_IP_GUVEN yalnız tam 'true' ise CF-Connecting-IP okunur; tanımsız, 'false' ya da başka değer → req.ip. Her istekte okunur.
const cfGuven = () => process.env.CF_IP_GUVEN === 'true';
function anahtar(req) {
  const cf = cfGuven() ? req.headers['cf-connecting-ip'] : null;
  const ip = typeof cf === 'string' && net.isIP(cf.trim()) ? cf.trim() : req.ip;
  return ipKeyGenerator(ip || '0.0.0.0');
}

// IP bloğu anahtarı: IPv4 → /24 ("1.2.3.x"), IPv6 → /56 (anahtar() zaten /56'ya indirir). Tek tek adres sınırını çok adresle
// aşan saldırganı bir arada tutmak için kullanılır (ör. günlük teklif payı).
function blok(req) {
  const a = anahtar(req);
  return net.isIPv4(a) ? a.replace(/\.\d+$/, '.0/24') : a;
}

// Blok başına kayan 24 saatlik pay (bellekte; süreç yeniden başlayınca sıfırlanır). Pay varsa kullanır ve true, doluysa false döner.
// Eşzamanlı çağrılar arasında await olmadığı için sayım atomiktir. Eski anahtarlar seyrek süpürülür (bellek şişmesin).
const GUN_MS = 24 * 60 * 60 * 1000;
const blokKayitlari = new Map();
function blokPayiAl(req, tavan, simdi = Date.now()) {
  if (blokKayitlari.size > 5000) {
    for (const [k, l] of blokKayitlari) if (!l.length || simdi - l[l.length - 1] >= GUN_MS) blokKayitlari.delete(k);
  }
  const k = blok(req);
  const liste = (blokKayitlari.get(k) || []).filter((t) => simdi - t < GUN_MS);
  if (liste.length >= tavan) { blokKayitlari.set(k, liste); return false; }
  liste.push(simdi);
  blokKayitlari.set(k, liste);
  return true;
}
function blokPaylariniSifirla() { blokKayitlari.clear(); }

// Teşhis günlüğündeki adres maskesi: IPv4 1.2.3.4 → 1.2.3.x; IPv6'da son 4 grup gizlenir (2001:db8::1 → 2001:db8:0:0:x:x:x:x).
// Boş/yok → '-', geçerli IP olmayan değer → 'gecersiz' (ham değer loga yazılmaz).
function maskele(ip) {
  if (typeof ip !== 'string' || !ip.trim()) return '-';
  const a = ip.trim();
  const tur = net.isIP(a);
  if (tur === 4) return a.replace(/\d+$/, 'x');
  if (tur === 6) {
    const m = a.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/); // IPv4-eşlemeli (::ffff:1.2.3.4): IPv4 kısmını maskele
    if (m) return m[1] + m[2].replace(/\d+$/, 'x');
    const [bas, son] = a.split('::');
    const g = (t) => (t ? t.split(':') : []);
    const sol = g(bas);
    const sag = son === undefined ? [] : g(son);
    const tam = son === undefined ? sol : [...sol, ...Array(8 - sol.length - sag.length).fill('0'), ...sag];
    return [...tam.slice(0, 4), 'x', 'x', 'x', 'x'].join(':');
  }
  return 'gecersiz';
}

const ozel = (ip) => {
  const a = String(ip || '').replace(/^::ffff:/i, '');
  if (net.isIP(a) === 4) {
    const [o1, o2] = a.split('.').map(Number);
    return o1 === 10 || o1 === 127 || (o1 === 172 && o2 >= 16 && o2 <= 31) || (o1 === 192 && o2 === 168) || (o1 === 100 && o2 >= 64 && o2 <= 127);
  }
  if (net.isIP(a) === 6) return a === '::1' || /^f[cd]/i.test(a);
  return false;
};

// Render'ın iç sağlık kontrolü: özel ağ adresinden gelir ve hiçbir vekil başlığı taşımaz → teşhise sayılmaz.
const VEKIL_BASLIKLARI = ['x-forwarded-for', 'cf-connecting-ip', 'true-client-ip'];
function icIstek(req) {
  return ozel(req.socket && req.socket.remoteAddress) && !VEKIL_BASLIKLARI.some((b) => req.headers[b]);
}

const maskeliListe = (v) => {
  if (!v) return '-';
  const l = String(v).split(',').map((a) => maskele(a));
  return `${l.join(',')} (n=${l.length})`;
};

// Geçici canlı doğrulama: IP_TESHIS=true iken ilk 20 uygun isteği (POST /teklif, /saglik, GET /) tek satır loglar.
// İç sağlık kontrolü loglanmaz ve sayaçtan düşmez. Varsayılan kapalı; değişken her istekte okunur.
const TESHIS_SINIRI = 20;
let sayac = 0;
function uygun(req) {
  return (req.path === '/teklif' && req.method === 'POST') || req.path === '/saglik' || (req.path === '/' && req.method === 'GET');
}
function teshis(req, res, next) {
  if (process.env.IP_TESHIS === 'true' && sayac < TESHIS_SINIRI && uygun(req) && !icIstek(req)) {
    sayac++;
    const h = req.headers;
    console.log(`[IP_TESHIS] ${req.method} ${req.path} socket=${maskele(req.socket && req.socket.remoteAddress)} xff=${maskeliListe(h['x-forwarded-for'])} `
      + `cf=${maskele(h['cf-connecting-ip'])} true-client=${maskele(h['true-client-ip'])} x-real-ip=${maskele(h['x-real-ip'])} `
      + `cf-ray=${h['cf-ray'] ? 'evet' : 'hayir'} req.ip=${maskele(req.ip)} anahtar=${maskele(anahtar(req))}`);
  }
  next();
}

module.exports = { VEKIL_VARSAYILAN, VEKIL_ENFAZLA, vekilSayisi, cfGuven, anahtar, blok, blokPayiAl, blokPaylariniSifirla, maskele, teshis, icIstek, maskeliListe };
