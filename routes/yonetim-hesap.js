// Yönetim: hesap (şifre değiştir, ziyaretçi kayıtlarının saklama süresi). routes/yonetim.js içine bağlanır;
// giriş koruması ve CSRF oradan gelir.
const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const pool = require('../db/pool');
const kayit = require('../lib/kayit'); // işlem günlüğü
const olay = require('../lib/olay'); // ziyaretçi olay günlüğü
const istemciIp = require('../lib/istemci-ip');
const { hataNesnesi, bildir, oturumYenile, oturumKaydet } = require('../lib/yonetim-yardim');
const { sifreKurallari } = require('../validators');

const router = express.Router();

// Şifre değiştirme denemesi: adres başına 15 dakikada 10. Aşılınca hesap sayfası Türkçe uyarıyla 429 döner.
const sifreSiniri = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, keyGenerator: istemciIp.anahtar,
  handler: (req, res) => hesapCiz(res, 429, { hatalar: { mevcut: 'Kısa sürede çok fazla şifre denemesi yapıldı. Lütfen bir süre sonra tekrar deneyin.' } }),
});

// Son giriş denemeleri (başarılı + başarısız; güvenlik için Hesap'ta görünür). Mesajlarda e-posta maskelidir.
async function sonGirisler() {
  const { rows } = await pool.query(
    `SELECT tur, mesaj, olusturuldu FROM islem_kayitlari WHERE tur IN ('giris', 'giris_basarisiz', 'cikis')
     ORDER BY olusturuldu DESC, id DESC LIMIT 12`);
  return rows;
}

async function hesapCiz(res, durum, { hatalar = {}, saklamaOnay = null } = {}) {
  const [saklama, girisler] = await Promise.all([olay.saklamaGun(), sonGirisler()]);
  return res.status(durum).render('yonetim/hesap', {
    baslik: 'Hesap',
    ekCss: ['y-hesap'],
    hatalar,
    saklama,
    SAKLAMA: [olay.SAKLAMA_ENAZ, olay.SAKLAMA_ENCOK],
    saklamaOnay,
    girisler,
  });
}

router.get('/hesap', async (req, res) => hesapCiz(res, 200));
// Form adresleri yalnız POST: hatalı gönderimden sonra adres yeniden açılırsa 404 yerine hesap sayfası
router.get(['/hesap/sifre', '/hesap/saklama'], (req, res) => res.redirect('/yonetim/hesap'));

router.post('/hesap/sifre', sifreSiniri, sifreKurallari, async (req, res) => {
  const hatalar = hataNesnesi(req);
  const kullanici = req.session.kullanici;
  if (!hatalar.mevcut) {
    const { rows } = await pool.query('SELECT sifre_hash FROM kullanicilar WHERE id = $1', [kullanici.id]);
    if (!rows[0] || !(await bcrypt.compare(String(req.body.mevcut), rows[0].sifre_hash))) hatalar.mevcut = 'Mevcut şifre yanlış.';
  }
  if (Object.keys(hatalar).length) return hesapCiz(res, 422, { hatalar });

  const ozet = await bcrypt.hash(req.body.yeni, 12);
  await pool.query('UPDATE kullanicilar SET sifre_hash = $1 WHERE id = $2', [ozet, kullanici.id]);
  await kayit.kaydet({ tur: 'sifre_degisti', mesaj: 'Yönetici şifresi değiştirildi', kullanici_id: kullanici.id });
  // Bu kullanıcının başka cihazlardaki oturumları kapanır (şifre çalındıysa eski oturum da düşsün)
  await pool.query(`DELETE FROM oturumlar WHERE sid <> $1 AND sess->'kullanici'->>'id' = $2`, [req.sessionID, String(kullanici.id)]);
  // Bu oturumun kimliği de yenilenir; yenileme ve kayıt beklenir, sonra yönlendirilir (hata async yakalamayla hata sayfasına)
  await oturumYenile(req);
  req.session.kullanici = kullanici;
  bildir(req, 'Şifreniz değiştirildi. Diğer cihazlardaki oturumlar kapatıldı.');
  await oturumKaydet(req);
  res.redirect('/yonetim/hesap');
});

// Saklama süresi: iki adımlı sunucu onayı. İlk POST kaç kaydın silineceğini sayar; silinecek kayıt varsa onay olmadan
// kaydetmez ve silmez. İkinci POST (onay=evet) süreyi yazar ve eski kayıtları temizler.
router.post('/hesap/saklama', async (req, res) => {
  // Alan hiç gelmediyse (boş / eksik gövde) süre varsayılana çekilmez, kayıt silinmez: 400
  const girilen = req.body.saklama_gun;
  if (typeof girilen !== 'string' || !girilen.trim()) {
    return hesapCiz(res, 400, { hatalar: { saklama_gun: 'Saklama süresini gün olarak yazın.' } });
  }
  const hedefGun = Math.min(Math.max(parseInt(req.body.saklama_gun, 10) || olay.SAKLAMA_VARSAYILAN, olay.SAKLAMA_ENAZ), olay.SAKLAMA_ENCOK);
  const { rows } = await pool.query(
    'SELECT count(*)::int AS n FROM olay_kayitlari WHERE olusturuldu < now() - make_interval(days => $1)',
    [hedefGun]);
  const silinecek = rows[0].n;

  if (req.body.onay !== 'evet' && silinecek > 0) {
    return hesapCiz(res, 200, { saklamaOnay: { gun: hedefGun, silinecek } });
  }

  const gun = await olay.saklamaGunYaz(hedefGun);
  const silinen = await olay.temizle();
  await kayit.kaydet({
    tur: 'olay_ayari',
    mesaj: `Olay kayıtları ${gun} gün saklanacak${silinen ? ` (${silinen} eski kayıt silindi)` : ''}`,
    kullanici_id: req.session.kullanici.id,
  });
  bildir(req, `Saklama süresi ${gun} gün olarak kaydedildi${silinen ? `; ${silinen} eski kayıt silindi` : ''}.`);
  res.redirect('/yonetim/hesap');
});

module.exports = router;
