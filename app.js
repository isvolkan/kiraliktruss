// Express uygulaması. Sunucuyu başlatmaz (server.js başlatır); testler bu dosyayı doğrudan kullanır.
require('dotenv').config();
const path = require('path');
const express = require('express');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const helmet = require('helmet');
const pool = require('./db/pool');
const { tek, sayi, siteAdresi, siteUrlDogrula } = require('./lib/girdi');
const varlik = require('./lib/varlik');
const sikistir = require('./lib/sikistir');

const app = express();
const uretim = process.env.NODE_ENV === 'production';

// Canlıda oturum anahtarı zorunlu: yoksa uygulama hiç başlamasın (tahmin edilebilir anahtarla çalışmasın)
if (uretim && !process.env.SESSION_SECRET) throw new Error('SESSION_SECRET tanımlı değil');
// Canlıda site adresi de zorunlu: canonical, sitemap, robots ve e-posta bağlantıları isteğin Host başlığından üretilmesin
// (sahte Host ile başka siteyi gösteremesin). Geliştirmede tanımsızsa istek adresi kullanılır (lib/girdi.js siteAdresi).
if (uretim && !process.env.SITE_URL) {
  throw new Error('SITE_URL tanımlı değil: canlıda sitenin kök adresi zorunlu (ör. SITE_URL=https://kiraliktruss.com; Render panelinden girin)');
}
if (process.env.SITE_URL) siteUrlDogrula(process.env.SITE_URL); // bozuk değer açılışta anlaşılır hatayla durur
// Geliştirmede anahtar yoksa her açılışta rastgele üretilir (sabit, tahmin edilebilir anahtar olmasın);
// bedeli: sunucu yeniden başlayınca oturumlar düşer. Kalıcı olsun istiyorsanız .env'e SESSION_SECRET yazın.
let oturumAnahtari = process.env.SESSION_SECRET;
if (!oturumAnahtari) {
  oturumAnahtari = require('crypto').randomBytes(32).toString('hex');
  console.warn('UYARI: SESSION_SECRET tanımlı değil; geçici rastgele anahtar kullanılıyor (.env dosyasına ekleyin).');
}

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.locals.kac = require('./lib/yonetim-yardim').kac;
// Yerel CSS / JS adresi içerik özetiyle: varlik('/css/site.css') → '/css/site.css?v=<özet>' (lib/varlik.js; bir yıl immutable)
app.locals.varlik = varlik.varlik;
// "trust proxy 1": yalnız en yakın vekile güvenilir (HTTPS'i önden o karşılar; req.protocol ve secure çerez için gerekir).
// CF_IP_GUVEN kapalıyken hız sınırı anahtarı req.ip'dir (lib/istemci-ip.js), yani bu sayı ÖNEMLİDİR: X-Forwarded-For'un
// sağdan ilk girdisi alınır; istemcinin soluna yazdığı sahte girdiler sayılmaz. Sayı gerçek vekil sayısından büyükse
// sahte başlıkla sınır aşılır, küçükse req.ip bir vekil adresi olur. Canlıdaki sayı doğrulanmadı (IP_TESHIS=true ile
// bakın); ölçmeden artırmayın. TRUST_PROXY ortam değişkeniyle kod değiştirmeden ezilir.
const istemciIp = require('./lib/istemci-ip');
app.set('trust proxy', istemciIp.vekilSayisi(process.env.TRUST_PROXY));
// Geçici canlı teşhis: IP_TESHIS=true iken ilk 20 istekte (POST /teklif, /saglik, GET /; iç sağlık kontrolü hariç) adres zincirini loglar (varsayılan kapalı)
app.use(istemciIp.teshis);

// Güvenlik başlıkları. Harita için Google Haritalar iframe'ine, yönetim önizlemesi için kendi iframe'imize izin veriyoruz; yazı tipleri yereldir.
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      'default-src': ["'self'"],
      'img-src': ["'self'", 'data:'],
      'style-src': ["'self'", "'unsafe-inline'"],
      'font-src': ["'self'"],
      'script-src': ["'self'"],
      // 'self': yönetimdeki canlı önizleme aynı kaynaklı bir iframe'dir (/yonetim/onizleme/kabuk/...)
      'frame-src': ["'self'", 'https://www.google.com', 'https://maps.google.com'],
      'form-action': ["'self'"],
      'upgrade-insecure-requests': uretim ? [] : null,
    },
  },
}));
app.use((req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

// Geliştirmede dosya değişince sayfayı kendiliğinden yenile (yalnız CANLI_YENILE=1 iken)
if (!uretim && process.env.CANLI_YENILE === '1') require('./dev/canli-yenile')(app, __dirname);

// Sıkıştırma (lib/sikistir.js): dinamik yanıtlar res.send'de, CSS / JS / SVG / JSON dosyaları bellekteki sıkıştırılmış kopyadan
app.use(sikistir.dinamik);
app.use(express.urlencoded({ extended: false, limit: '100kb' }));
app.use(sikistir.statik);
// Yazı tipleri ve üçüncü taraf kitaplıklar değişmez dosyalar (değişirse adı/sürüm klasörü değişir: /vendor/three-0.160.0/): bir yıl, immutable.
// Diğer dosyalar canlıda 7 gün; CSS / JS ise lib/varlik.js'e göre: ?v=<güncel özet> bir yıl immutable, ?v'siz no-cache.
const statikAyar = (ek) => ({ redirect: false, setHeaders: varlik.statikBasliklar, ...ek });
app.use('/fonts', express.static(path.join(__dirname, 'public', 'fonts'), statikAyar({ maxAge: '365d', immutable: true })));
app.use('/vendor', express.static(path.join(__dirname, 'public', 'vendor'), statikAyar({ maxAge: '365d', immutable: true })));
app.use(express.static(path.join(__dirname, 'public'), statikAyar({ maxAge: uretim ? '7d' : 0 })));

// Oturum gerektirmeyen uçlar (P2): express-session'dan ÖNCE bağlanır; böylece oturumlu kullanıcıda /gorsel/:id, /saglik,
// /robots.txt ve /sitemap.xml istekleri oturumlar tablosuna SELECT/UPDATE atmaz.
{
  const gorselOnbellek = require('./lib/gorsel-onbellek');
  const gorselUret = require('./lib/gorsel-uret');
  const planlayici = require('./lib/planlayici');
  const yuklemeler = new Map();
  const demoBaslik = (res) => { if (process.env.SITE_DEMO === 'true') res.set('X-Robots-Tag', 'noindex, nofollow'); };

  async function gorselYukle(id, kucuk) {
    const { rows } = await pool.query('SELECT gorsel, gorsel_tip, gorsel_kucuk FROM projeler WHERE id = $1', [id]);
    const r = rows[0];
    if (!r || !r.gorsel) return null;
    if (!kucuk) return { tur: r.gorsel_tip || 'image/jpeg', veri: r.gorsel };
    if (r.gorsel_kucuk) return { tur: 'image/webp', veri: r.gorsel_kucuk };
    try {
      const uretilen = await gorselUret.kucukUret(id, r.gorsel);
      if (!uretilen) return null;
      return { tur: 'image/webp', veri: uretilen };
    } catch (err) {
      console.error(`Küçük boy üretilemedi (proje ${id}):`, err.message);
      return { tur: r.gorsel_tip || 'image/jpeg', veri: r.gorsel, gecici: true };
    }
  }

  app.use(require('./routes/gorsel-foto')); // [coklu-foto] galeri fotoğrafları: /gorsel/foto/:id

  app.get('/gorsel/:id', async (req, res, next) => {
    const id = sayi(req.params.id);
    if (!id) return next();
    demoBaslik(res);
    const kucuk = tek(req.query.boy) === 'kucuk';
    const surum = tek(req.query.v);
    const surumlu = /^\d{1,16}$/.test(surum);
    const cc = (guncellemeMs) => (surumlu
      ? (surum === String(guncellemeMs) ? 'public, max-age=31536000, immutable' : 'public, max-age=60')
      : 'no-cache');

    const onceki = gorselOnbellek.al(id, kucuk, surumlu ? surum : '');
    if (onceki) {
      res.set('ETag', onceki.etag);
      res.set('Cache-Control', cc(onceki.guncelleme));
      if (req.fresh) return res.status(304).end();
      res.type(onceki.tur);
      return res.send(onceki.veri);
    }

    const bilgi = await pool.query(
      'SELECT gorsel IS NOT NULL AS var, octet_length(gorsel) AS boyut, guncelleme FROM projeler WHERE id = $1', [id]);
    const b = bilgi.rows[0];
    if (!b || !b.var) return res.redirect('/img/gorsel-yok.svg');

    const etag = gorselOnbellek.etagUret(id, kucuk, b.guncelleme.getTime(), b.boyut);
    res.set('ETag', etag);
    res.set('Cache-Control', cc(b.guncelleme.getTime()));
    if (req.fresh) return res.status(304).end();

    const ak = `${id}:${kucuk}:${b.guncelleme.getTime()}`;
    let is = yuklemeler.get(ak);
    if (!is) {
      const nesil = gorselOnbellek.mevcutNesil(id);
      is = gorselYukle(id, kucuk).then((s) => {
        if (s && !s.gecici) gorselOnbellek.yaz(id, kucuk, { guncelleme: b.guncelleme.getTime(), etag, tur: s.tur, veri: s.veri }, nesil);
        return s;
      }).finally(() => yuklemeler.delete(ak));
      yuklemeler.set(ak, is);
    }
    const s = await is;
    if (!s) return res.redirect('/img/gorsel-yok.svg');
    if (s.gecici) {
      res.removeHeader('ETag');
      res.set('Cache-Control', 'no-cache');
    }
    res.type(s.tur);
    return res.send(s.veri);
  });

  // Footer imzasının fotoğraf listesi (public/js/footer-imza.js yalnız fareli geniş ekranda ister)
  const footerFoto = require('./lib/footer-foto');
  app.get('/footer-foto.json', async (req, res) => {
    demoBaslik(res);
    res.set('Cache-Control', 'public, max-age=300');
    res.json(await footerFoto());
  });

  app.get('/saglik', (req, res) => {
    demoBaslik(res);
    res.set('Cache-Control', 'no-store');
    res.type('text/plain').send('ok');
  });

  app.get('/robots.txt', (req, res) => {
    demoBaslik(res);
    const satirlar = process.env.SITE_DEMO === 'true'
      ? ['User-agent: *', 'Disallow: /']
      : ['User-agent: *', 'Allow: /', 'Disallow: /yonetim', '', `Sitemap: ${siteAdresi(req)}/sitemap.xml`];
    res.type('text/plain').send(satirlar.join('\n') + '\n');
  });

  app.get('/sitemap.xml', async (req, res) => {
    demoBaslik(res);
    const taban = siteAdresi(req);
    const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const gun = (d) => d.toISOString().slice(0, 10);
    const [{ rows }, planlayiciAcik] = await Promise.all([
      pool.query('SELECT id, guncelleme FROM projeler ORDER BY id'),
      planlayici.ayarlar().then((a) => !!a.acik).catch(() => false),
    ]);
    const enYeni = rows.reduce((m, r) => (r.guncelleme > m ? r.guncelleme : m), new Date(0));
    const sayfalar = [
      ['/', null], ['/calismalar', rows.length ? gun(enYeni) : null], ['/hakkimizda', null],
      ['/iletisim', null], ['/teklif', null], ['/kvkk', null],
      ...(planlayiciAcik ? [['/planla', null]] : []),
      ...rows.map((r) => ['/calismalar/' + r.id, gun(r.guncelleme)]),
    ];
    const govde = sayfalar.map(([yol, tarih]) =>
      `  <url><loc>${xml(taban + yol)}</loc>${tarih ? `<lastmod>${tarih}</lastmod>` : ''}</url>`).join('\n');
    res.type('application/xml').send(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${govde}\n</urlset>\n`);
  });
}

// Oturum: yönetici girişi için. Oturumlar veritabanında tutulur (sunucu yeniden başlasa da düşmez).
// Canlıda __Host- öneki (Secure, Path=/, Domain yok): alt alan adı çerez gölgelemesine karşı tarayıcı garantisi; yerelde HTTP uyumlu.
app.use(session({
  name: uretim ? '__Host-sid' : 'connect.sid',
  store: new PgSession({ pool, tableName: 'oturumlar', createTableIfMissing: true }),
  secret: oturumAnahtari,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: uretim, path: '/', maxAge: 1000 * 60 * 60 * 8 },
}));

// Footer imzasının fotoğraf modu (yönetim: Vitrin · Alt bilgi): site geneli, kısa süreli önbellekten okunur (kayıtta anında güncellenir).
// Yönetim sayfaları footer çizmez; okuma hatasında lib/vitrin-imza.js varsayılan modu döndürür.
const vitrinImza = require('./lib/vitrin-imza');
app.use(async (req, res, next) => {
  try {
    // POST da dahil: POST /teklif doğrulama hatasında (422) ve 429'da sayfa yeniden çizilir. Statik dosyalar bu noktaya gelmez.
    if ((req.method === 'GET' || req.method === 'POST') && !req.path.startsWith('/yonetim')) res.locals.imzaModu = await vitrinImza.oku();
    next();
  } catch (err) { next(err); }
});

// Her görünümde kullanılan ortak değişkenler
app.use((req, res, next) => {
  res.locals.yol = req.path;
  res.locals.yonetici = req.session.kullanici || null;
  // Bir kez gösterilen bildirim: yalnız onu ekrana basan şablon (views/yonetim/_ust.ejs) okuyunca silinir. Her istekte
  // silinseydi araya giren görsel / canlı önizleme / arama isteği, sayfa çizilmeden mesajı yutardı.
  res.locals.bildirimAl = () => {
    const mesaj = (req.session && req.session.bildirim) || null;
    if (mesaj) delete req.session.bildirim;
    return mesaj;
  };
  res.locals.firma = require('./config/firma');
  // Ders projesi önizlemesi: arama motorlarına kapalı + sayfada not (Hakan Bey alan adına taşımaya karar verene kadar)
  res.locals.demo = process.env.SITE_DEMO === 'true';
  if (res.locals.demo) res.set('X-Robots-Tag', 'noindex, nofollow');
  next();
});

// Rotalar. Yönetim önce bağlanır: ziyaretçi router'ı en sonda 404 sayfasını da çizer (routes/site.js).
app.use(require('./routes/planla')); // [planlayici] /planla, plan kaydı, res.locals.planlayiciAcik (yönetim ve site yönlendiricilerinden önce)
app.use('/yonetim', require('./routes/yonetim'));
app.use('/', require('./routes/site'));

// Genel hata yakalayıcı EN SONDA ve uygulama düzeyinde: yukarıdaki her ara katman ve yönlendiricinin hatası buraya gelir
app.use(sikistir.hataKoruma); // yanıt sıkıştırılırken gelen hata ikinci yanıt göndermesin
app.use(require('./lib/hata'));

module.exports = app;
