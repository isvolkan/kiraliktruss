// Uygulamanın son durağı: bütün yönlendiricilerden (planlayıcı, yönetim, site) ve ara katmanlardan (gövde ayrıştırıcı,
// oturum) gelen hatalar buraya düşer. app.js en sona bağlar. Ziyaretçiye yığın izi ya da İngilizce varsayılan sayfa gösterilmez.
// İstemci hataları (400, 413…) kendi durum kodunu korur; diğer her şey 500'dür. JSON bekleyen uçlar { hata } alır.
const METINLER = {
  400: ['İstek anlaşılamadı.', 'Gönderilen bilgi okunamadı. Sayfayı yenileyip yeniden deneyin ya da arayın:'],
  403: ['İstek reddedildi.', 'Bu gönderi sitemizin sayfasından gelmedi. Sayfayı yenileyip formu yeniden gönderin ya da arayın:'],
  413: ['Gönderi çok büyük.', 'Gönderdiğiniz bilgi sınırın üzerinde. Metni kısaltıp yeniden deneyin ya da arayın:'],
  429: ['Çok fazla istek.', 'Kısa sürede çok fazla istek geldi. Birkaç dakika sonra yeniden deneyin ya da bizi hemen arayın:'],
};
const ISTEMCI = ['İstek tamamlanamadı.', 'Sayfayı yenileyip yeniden deneyin ya da arayın:'];

// Betiğin (fetch) çağırdığı uçlar: istek başlığı ne olursa olsun JSON döner
const JSON_YOLLARI = /^\/(planla\/kaydet|yonetim\/onizleme\/(vitrin|calisma)|yonetim\/vitrin\/ara)\/?$/;
function jsonIster(req) {
  if (req.is('application/json')) return true;
  if (JSON_YOLLARI.test(req.path) && !/text\/html/.test(req.get('accept') || '')) return true;
  return req.accepts(['html', 'json']) === 'json';
}

function hataYakala(err, req, res, next) {
  const kod = Number(err && (err.status || err.statusCode));
  const durum = kod >= 400 && kod < 500 ? kod : 500;
  // İstemci hatasında yığın izi loga yazılmaz (bozuk istek göndermek log doldurmasın)
  if (durum === 500) console.error(err);
  else console.warn(`İstek reddedildi (${durum}) ${req.method} ${req.path}: ${err.type || err.name}`);
  if (res.headersSent) return next(err); // yanıt yarıda: Express bağlantıyı kapatır

  const [baslik, metin] = durum === 500 ? [null, null] : (METINLER[durum] || ISTEMCI);
  if (jsonIster(req)) return res.status(durum).json({ hata: baslik || 'Bir sorun oluştu.' });

  // Hata, ortak görünüm değişkenleri atanmadan önce de gelebilir (gövde ayrıştırıcı, oturum deposu)
  res.locals.firma = res.locals.firma || require('../config/firma');
  if (res.locals.demo === undefined) res.locals.demo = process.env.SITE_DEMO === 'true';
  if (res.locals.yol === undefined) res.locals.yol = req.path;
  res.status(durum).render('hata', { baslik: baslik ? baslik.replace(/\.$/, '') : 'Bir sorun oluştu', hataBaslik: baslik, hataMetni: metin },
    (cizimHatasi, html) => {
      if (!cizimHatasi) return res.send(html);
      console.error('Hata sayfası çizilemedi:', cizimHatasi.message);
      res.type('text/plain').send('Bir sorun oluştu.');
    });
}

module.exports = hataYakala;
