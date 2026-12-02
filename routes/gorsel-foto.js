// [coklu-foto] Galeri fotoğrafı: GET /gorsel/foto/:id (tam boy) ve ?boy=kucuk (≤600 px). Oturumsuz uç: app.js
// express-session'dan ÖNCE bağlar (/gorsel/:id gibi). Galeri satırının baytları hiç değişmez (kapak değişince satır silinip
// yenisi eklenir); ETag yalnız kimlik + boydan oluşur. Baytlar sunucu belleğinde tutulur (lib/gorsel-onbellek.js: LRU +
// tek uçuş; anahtar yalnız kimlik + boy, diğer sorgu parametreleri etkisiz). Ama fotoğraf SİLİNEBİLİR: tarayıcı önbelleği
// bir gün (immutable değil), sunucudaki galeri kayıtları ise yönetimde çalışma / fotoğraf değiştiren her gönderide atılır.
const express = require('express');
const pool = require('../db/pool');
const onbellek = require('../lib/gorsel-onbellek');
const { gorselSiniri } = require('../lib/hiz-siniri');
const { tek, sayi } = require('../lib/girdi');

const router = express.Router();

// Silme / kapak değiştirme / çalışma silme /yonetim/projeler altındaki POST'lardır. Bu yönlendirici onlardan önce bağlandığı
// için yanıt gönderilmeden hemen önce (veritabanı yazıldıktan sonra) galeri kayıtları atılır. Reddedilen (4xx) ve girişe
// yönlenen istekler saymaz: girişsiz biri önbelleği boşaltamaz.
router.use('/yonetim/projeler', (req, res, next) => {
  if (req.method !== 'POST') return next();
  const bitir = res.end;
  res.end = function (...a) {
    if (res.statusCode < 400 && res.getHeader('Location') !== '/yonetim/giris') onbellek.grupSil('f');
    return bitir.apply(this, a);
  };
  next();
});

// Yalnız veritabanına gidecek istekler sayılır (önbellekten sunulanlar serbest): galeri gezen ziyaretçi sınıra takılmaz,
// olmayan / rastgele kimlik tarayan takılır.
const iskaSiniri = gorselSiniri('GALERI_ISKA_SINIRI', 300, {
  skip: (req) => {
    const id = sayi(req.params.id);
    return !id || onbellek.varMi('f' + id, tek(req.query.boy) === 'kucuk');
  },
});

router.get('/gorsel/foto/:id', iskaSiniri, async (req, res, next) => {
  const id = sayi(req.params.id);
  if (!id) return next();
  if (process.env.SITE_DEMO === 'true') res.set('X-Robots-Tag', 'noindex, nofollow');
  const kucuk = tek(req.query.boy) === 'kucuk';
  const foto = await onbellek.getir('f' + id, kucuk, async () => {
    const { rows } = await pool.query(
      `SELECT ${kucuk ? 'gorsel_kucuk' : 'gorsel'} AS veri, gorsel_tip FROM proje_fotolar WHERE id = $1`, [id]);
    return rows[0] ? { tur: kucuk ? 'image/webp' : (rows[0].gorsel_tip || 'image/webp'), veri: rows[0].veri } : null;
  });
  if (!foto) {
    res.set('Cache-Control', 'no-cache');
    return res.redirect('/img/gorsel-yok.svg');
  }
  res.set('ETag', `"f${id}-${kucuk ? 'k' : 't'}"`);
  res.set('Cache-Control', 'public, max-age=86400');
  if (req.fresh) return res.status(304).end();
  res.type(foto.tur);
  res.send(foto.veri);
});

module.exports = router;
