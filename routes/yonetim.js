// Yönetim paneli: ortak ara katmanlar, giriş / çıkış ve sayfa yönlendiricilerinin bağlanması. Sayfalar ayrı dosyalarda:
// yonetim-pano, yonetim-teklif, yonetim-calisma, yonetim-tur, yonetim-vitrin, yonetim-planlayici, yonetim-hareket, yonetim-hesap, yonetim-onizleme.
// Giriş yapmayan kullanıcı /yonetim/giris'e yönlenir. Her POST formu CSRF jetonu taşır (lib/csrf.js).
const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const pool = require('../db/pool');
const csrf = require('../lib/csrf');
const kayit = require('../lib/kayit'); // işlem günlüğü
const olay = require('../lib/olay'); // ziyaretçi olay günlüğü
const gorselUrl = require('../lib/gorsel-url');
const istemciIp = require('../lib/istemci-ip');
const { metin, bosBaytTemizle, cokParcaliyiCoz, yt, oturumYenile, oturumKaydet } = require('../lib/yonetim-yardim');

const router = express.Router();

// ---- Ortak ara katmanlar ----
router.use((req, res, next) => {
  // no-store: tarayıcı/vekil önbelleğine yazılmasın. no-transform: BREACH saldırısına karşı gizli CSRF jetonu ve
  // yönetici verisi taşıyan yanıtlar ne uygulama (lib/sikistir.js) ne de aradaki vekil tarafından sıkıştırılsın.
  res.set('Cache-Control', 'no-store, no-transform');
  res.set('X-Robots-Tag', 'noindex, nofollow');
  next();
});
// Menüde etkin sayfa: alt router'da req.path öneksizdir; tam yol baseUrl ile birleşir (/yonetim/projeler)
router.use((req, res, next) => { res.locals.yol = req.baseUrl + req.path; next(); });
// Görünümlerin ortak yardımcıları: günlük etiketleri, çalışma fotoğrafı adresi (sitedekiyle aynı biçim)
router.use((req, res, next) => { res.locals.kayit = kayit; res.locals.olay = olay; res.locals.gorselUrl = gorselUrl; res.locals.yt = yt; next(); });
router.use(csrf.hazirla);      // res.locals.csrf: formlardaki gizli alan
router.use(cokParcaliyiCoz);   // multipart gövdeyi çöz (yalnız girişliyken)
// Gövdesiz ya da form olmayan (text/plain, JSON) istekte req.body tanımsız kalır: rotalar boş form görsün (500 olmasın)
router.use((req, res, next) => { req.body = req.body || {}; next(); });
router.use(csrf.dogrula);      // her POST: gövdedeki _csrf oturumdakiyle aynı mı? değilse 403
router.use((req, res, next) => { bosBaytTemizle(req.body); next(); }); // form alanlarındaki \0 sorguyu patlatmasın

// ---- Giriş ----
const PENCERE_MS = 15 * 60 * 1000;
const envSayi = (ad, varsayilan) => { const n = Number(process.env[ad]); return Number.isInteger(n) && n > 0 ? n : varsayilan; };
// Sınır aşılınca giriş formu Türkçe mesajla 429 döner (e-posta alanı korunur)
const girisReddi = (mesaj) => (req, res) => {
  res.set('Retry-After', String(Math.max(1, Math.ceil(((req.rateLimit && req.rateLimit.resetTime ? req.rateLimit.resetTime.getTime() : Date.now() + PENCERE_MS) - Date.now()) / 1000))));
  res.status(429).render('yonetim/giris', { baslik: 'Yönetim girişi', hata: mesaj, eposta: metin(req.body && req.body.eposta).toLowerCase() });
};
// Birinci sınır: adres başına 15 dakikada 30 giriş isteği (başarılı ya da başarısız; GIRIS_IP_SINIRI). Aşağıdaki hesap sınırından
// (e-posta + adres, 10 BAŞARISIZ) bilerek geniş: o sınır önce dolar ve doğru mesajı ("bu hesap için") verir; bu yalnız sel kesicidir.
const girisSiniri = rateLimit({
  windowMs: PENCERE_MS, standardHeaders: true, legacyHeaders: false, keyGenerator: istemciIp.anahtar,
  limit: () => envSayi('GIRIS_IP_SINIRI', 30),
  handler: girisReddi('Bu adresten çok fazla giriş denemesi yapıldı. Lütfen bir süre sonra tekrar deneyin.'),
});
// IP'den bağımsız e-posta sınırı: çok adresli saldırgan aynı hesabı adres değiştirerek deneyemesin. 15 dakikada o e-postaya gelen
// BAŞARISIZ denemeler sayılır (başarılı giriş sıfırlar). Eşik (HESAP_GECIKME_ESIGI, 10) aşılınca her yeni deneme kademeli bekletilir
// (deneme başına +250 ms, en çok 3 sn; bcrypt kapısından ÖNCE, CPU tutmadan); HESAP_GENEL_SINIRI (100) aşılınca 429. Sert kilit
// yüksek tutuldu: düşük olsaydı saldırgan yöneticiyi her adresten kilitleyebilirdi.
const epostaAnahtari = (req) => 'eposta:' + (metin(req.body && req.body.eposta).toLowerCase().slice(0, 100) || '-');
const epostaSiniri = rateLimit({
  windowMs: PENCERE_MS, standardHeaders: false, legacyHeaders: false, skipSuccessfulRequests: true,
  // 503 (girisKapisi dolu) şifre denemesi değildir: başarısız sayılmaz
  requestWasSuccessful: (req, res) => res.statusCode < 400 || res.statusCode === 503,
  limit: () => envSayi('HESAP_GENEL_SINIRI', 100),
  keyGenerator: epostaAnahtari,
  requestPropertyName: 'epostaSiniri',
  handler: (req, res) => {
    res.locals.epostaReddi = true; // genel sınırın reddi hesap (e-posta + adres) sayacına yazılmaz
    req.rateLimit = req.epostaSiniri;
    girisReddi('Bu hesap için çok fazla deneme yapıldı. Lütfen bir süre sonra tekrar deneyin.')(req, res);
  },
});
function epostaGecikmesi(req, res, next) {
  const kullanilan = req.epostaSiniri ? req.epostaSiniri.used : 0;
  const fazla = kullanilan - envSayi('HESAP_GECIKME_ESIGI', 10);
  if (fazla <= 0) return next();
  if (res.closed || res.destroyed) return; // bağlantı zaten kopmuş: 'close' bir daha gelmez
  // Beklerken bağlantı koparsa zamanlayıcı iptal edilir: ölü istek giriş kapısına ve bcrypt'e ulaşmaz
  const iptal = () => clearTimeout(zaman);
  const zaman = setTimeout(() => { res.off('close', iptal); next(); }, Math.min(3000, fazla * 250));
  res.once('close', iptal);
}
// İkinci sınır: anahtar = normalize e-posta + istemci adresi (IPv6 /56). Kilit yalnız saldırganın kendi adresine uygular; yönetici
// doğru şifreyle başka adresten girebilir (hesap düzeyinde sert kilit yok). 15 dakikada 10 BAŞARISIZ deneme (HESAP_GIRIS_SINIRI ile
// ayarlanır, her istekte okunur); başarılı giriş o anahtarın sayacını sıfırlar. bcrypt CPU'su ayrıca girisKapisi ile korunur.
const hesapAnahtari = (req) => 'hesap:' + (metin(req.body && req.body.eposta).toLowerCase().slice(0, 100) || '-') + '|' + istemciIp.anahtar(req);
const hesapSiniri = rateLimit({
  windowMs: PENCERE_MS, standardHeaders: true, legacyHeaders: false, skipSuccessfulRequests: true,
  // Dolu giriş kapısının 503'ü ve e-posta genel sınırının 429'u şifre denemesi değildir
  requestWasSuccessful: (req, res) => res.statusCode < 400 || res.statusCode === 503 || res.locals.epostaReddi === true,
  limit: () => envSayi('HESAP_GIRIS_SINIRI', 10),
  keyGenerator: hesapAnahtari,
  handler: girisReddi('Bu hesap için çok fazla deneme yapıldı. Lütfen bir süre sonra tekrar deneyin.'),
});
// bcrypt (maliyet 12) CPU'su için süreç içi eşzamanlılık tavanı: aynı anda en çok 2 giriş işlenir (BCRYPT_ESZAMANLI ile ayarlanır).
// Fazlası kısa bir 503 + "birazdan tekrar deneyin" alır; e-posta değiştirerek gelen sel de olsa CPU doymaz ve kimse kilitlenmez.
// Reddedilen (503) istek iki hesap sayacına da başarısız deneme olarak yazılmaz (requestWasSuccessful).
let aktifGiris = 0;
function girisKapisi(req, res, next) {
  // Kapanmış yanıtta 'close' bir daha gelmez: sayaç artırılırsa hiç azalmaz (birkaç kesik istek bütün girişleri 503 yapardı)
  if (res.closed || res.destroyed) return;
  const n = Number(process.env.BCRYPT_ESZAMANLI);
  if (aktifGiris >= (Number.isInteger(n) && n > 0 ? n : 2)) {
    res.set('Retry-After', '2');
    return res.status(503).render('yonetim/giris', {
      baslik: 'Yönetim girişi', hata: 'Şu anda çok fazla giriş isteği var. Birazdan tekrar deneyin.',
      eposta: metin(req.body && req.body.eposta).toLowerCase(),
    });
  }
  aktifGiris++;
  let birakildi = false;
  const birak = () => { if (!birakildi) { birakildi = true; aktifGiris--; } };
  res.on('close', birak); // yanıt bitince ya da bağlantı kopunca
  next();
}
// Kullanıcı yoksa da bcrypt çalışsın diye sahte özet: yanıt süresinden "bu e-posta kayıtlı mı" anlaşılmasın
const SAHTE_OZET = '$2b$12$.Y2GGOtG4FjMxXZv2JwjSeYCOB2wj6gN/MtVLjAnK06kjeN9pNTxK';

router.get('/giris', (req, res) => {
  if (req.session.kullanici) return res.redirect('/yonetim');
  res.render('yonetim/giris', { baslik: 'Yönetim girişi', hata: null, eposta: '' });
});

// Sıra önemli: hesapSiniri, epostaSiniri'nden ÖNCE. Kendi adres sınırına takılan istek e-posta genel sayacını artırmaz
// (yoksa birkaç adres, kilitli olduğu halde istek yağdırarak yöneticiyi her adresten kilitlerdi).
router.post('/giris', girisSiniri, hesapSiniri, epostaSiniri, epostaGecikmesi, girisKapisi, async (req, res) => {
  const eposta = metin(req.body.eposta).toLowerCase();
  const sifre = typeof req.body.sifre === 'string' ? req.body.sifre : '';
  const { rows } = await pool.query('SELECT id, eposta, sifre_hash FROM kullanicilar WHERE eposta = $1', [eposta]);
  const dogru = await bcrypt.compare(sifre, rows[0] ? rows[0].sifre_hash : SAHTE_OZET);
  if (!rows[0] || !dogru) {
    // Günlüğe yalnız maskeli e-posta yazılır (k***@admin.com); şifre asla
    await kayit.kaydet({ tur: 'giris_basarisiz', mesaj: `${kayit.epostaMaskele(eposta)} ile giriş denendi` });
    return res.status(401).render('yonetim/giris', { baslik: 'Yönetim girişi', hata: 'E-posta ya da şifre hatalı.', eposta });
  }
  // Başarılı giriş: bu e-posta + adres ve e-posta genel sayaçlarında birikmiş başarısız sayısı silinir
  await Promise.all([hesapSiniri.resetKey(hesapAnahtari(req)), epostaSiniri.resetKey(epostaAnahtari(req))]);
  // Giriş öncesi istenen yönetim sayfasına dön (yalnız göreli /yonetim altı, en çok 200 karakter: lib/csrf.js donusAl)
  const donus = csrf.donusAl(req, res);
  // Oturum sabitleme saldırısına karşı oturum kimliği yenilenir. Yenileme ve kayıt beklenir, SONRA yönlendirilir (tarayıcı
  // yeni sayfayı oturum yazılmadan istemesin); hata Express 5'in async yakalamasıyla hata sayfasına gider (süreç çökmez).
  await oturumYenile(req);
  req.session.kullanici = { id: rows[0].id, eposta: rows[0].eposta };
  await kayit.kaydet({ tur: 'giris', mesaj: 'Yönetim paneline giriş yapıldı', kullanici_id: rows[0].id });
  await oturumKaydet(req);
  csrf.girisCereziniSil(res);
  res.redirect(donus);
});

// Buradan sonraki her sayfa giriş ister. GET isteğinde adres kısa ömürlü çerezde saklanır (oturum açılmaz), girişten sonra
// oraya dönülür.
router.use((req, res, next) => {
  if (req.session.kullanici) return next();
  if (req.method === 'GET') csrf.donusYaz(req, res);
  res.redirect('/yonetim/giris');
});

// Menüdeki "okunmamış teklif" rozeti (H2: yeni teklif panelde fark edilsin)
// Menü çizmeyen yanıtlarda (önizleme kabuğu / JSON, vitrin araması, CSV) sayım yapılmaz. Kabuk adresi bulunamazsa yönetim
// 404'ü menülü çizildiği için değer her durumda tanımlıdır.
const MENUSUZ = /^\/(onizleme\/(vitrin|calisma|kabuk\/(hero|serit|musteriler|hakkimizda|calisma|plan))|vitrin\/ara|teklifler\/\d+\/okundu|teklifler\.csv|gunluk\.csv)\/?$/;
router.use(async (req, res, next) => {
  res.locals.okunmamis = 0;
  if (MENUSUZ.test(req.path)) return next();
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM teklifler WHERE NOT okundu');
  res.locals.okunmamis = rows[0].n;
  next();
});

router.post('/cikis', async (req, res) => {
  await kayit.kaydet({ tur: 'cikis', mesaj: 'Çıkış yapıldı', kullanici_id: req.session.kullanici.id });
  await new Promise((ok, ret) => req.session.destroy((err) => (err ? ret(err) : ok())));
  res.redirect('/');
});

// ---- Sayfalar (her dosyanın tek sahibi var; bkz. docs/yonetim-elestiri/tasarim-yonu-son.md §4) ----
router.use(require('./yonetim-pano'));                       // /yonetim
router.use(require('./yonetim-teklif'));                     // /yonetim/teklifler…
router.use(require('../lib/turler').yerelYaz);               // tür adları (res.locals.turAdlari / turAdi): liste, form, önizleme
router.use(require('./yonetim-calisma'));                    // /yonetim/projeler… (menüde "Çalışmalar")
router.use(require('./yonetim-tur'));                        // /yonetim/turler… (Çalışmalar altında)
router.use(require('./yonetim-iceaktar'));                   // [coklu-foto] /yonetim/iceaktar… toplu içe aktarma (Çalışmalar altında)
router.use(require('./yonetim-altbilgi'));                    // /yonetim/vitrin/altbilgi (alt bilgi fotoğrafları; vitrin sayfasından ÖNCE: Alt bilgi sekmesine yuva verisini ekler)
router.use(require('./yonetim-vitrin'));                     // /yonetim/vitrin…
router.use(require('./yonetim-hareket'));                    // /yonetim/gunluk…, /yonetim/islemler
router.use(require('./yonetim-hesap'));                      // /yonetim/hesap…
router.use('/onizleme', require('./yonetim-onizleme'));      // canlı önizleme uçları
router.use('/planlayici', require('./yonetim-planlayici'));  // [planlayici] ayar sayfası

// Yönetimde bulunamayan sayfa: yönetim görünümüyle 404
router.use((req, res) => res.status(404).render('yonetim/bulunamadi', { baslik: 'Sayfa bulunamadı' }));

module.exports = router;
