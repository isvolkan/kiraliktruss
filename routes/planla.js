// 3D Truss Planlayıcı: /planla sayfası, plan kaydı (/planla/kaydet), planın küçük görüntüsü,
// teklif sayfasına plan / örnek iş verisi ve her sayfaya res.locals.planlayiciAcik.
// app.js'te ziyaretçi ve yönetim yönlendiricilerinden ÖNCE bağlanır. Planlayıcı kapalıysa /planla 404 olur
// (ziyaretçi yönlendiricisinin 404'üne düşer) ve planlayiciAcik false olduğu için bütün bağlantılar gizlenir.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const rateLimit = require('express-rate-limit');
const pool = require('../db/pool');
const istemciIp = require('../lib/istemci-ip');
const P = require('../lib/planlayici');
const gorselUrl = require('../lib/gorsel-url');
const { genelPost, turkce429, gorselSiniri } = require('../lib/hiz-siniri');
const { yalnizAyniKaynak } = require('../lib/ayni-kaynak');

const router = express.Router();
const H = P.H;

// three.js: sabit sürümün yerel kopyası, yalnız bu sayfada (importmap + modül). Dış kaynaktan betik yüklenmez; CSP'ye bu sayfada
// yalnız satır içi importmap için nonce eklenir. Klasör adı sürümü taşır (public/vendor/three-0.160.0/, kaynak ve lisans notu dosya
// başlarında): /vendor bir yıl immutable sunulur, sürüm yükseltilince adres de değişir (eski kopya önbellekte kalmaz). OrbitControls
// aynı klasörün addons/ altındadır. Küçültülmüş modül (three.module.min.js) klasöre konursa o kullanılır; şimdilik yalnız tam sürüm var.
const THREE_SURUM = '0.160.0';
const THREE_KLASOR = `/vendor/three-${THREE_SURUM}`;
const THREE_MODUL = `${THREE_KLASOR}/${fs.existsSync(path.join(__dirname, '..', 'public', 'vendor', `three-${THREE_SURUM}`, 'three.module.min.js'))
  ? 'three.module.min.js' : 'three.module.js'}`;
const IMPORTMAP = {
  imports: {
    three: THREE_MODUL,
    'three/addons/': `${THREE_KLASOR}/addons/`,
  },
};

const tek = (v) => (Array.isArray(v) ? v[0] : v);
const metin = (v) => (typeof tek(v) === 'string' ? tek(v) : '');

// Her istekte: planlayıcı açık mı (menü / ana sayfa / teklif bağlantıları bunu okur)
router.use(async (req, res, next) => {
  res.locals.planlayiciAcik = false;
  res.locals.planlaHesap = H; // teklif sayfası plan kartı ve tanıtım çizimi için
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'POST') return next();
  try {
    const a = await P.ayarlar();
    res.locals.planlayiciAcik = a.acik;
    res.locals.planlaKaliplar = P.acikKaliplar(a); // teklif sayfasındaki metretül önayarları yalnız açık kalıplardan
  } catch (err) { console.error('Planlayıcı ayarı okunamadı:', err.message); }
  next();
});

// Kapalıyken /planla altındaki her şey ziyaretçi yönlendiricisinin 404'üne düşer
function acikMi(req, res, next) { return res.locals.planlayiciAcik ? next() : next('router'); }

// Bu sayfanın CSP'si: helmet'in başlığına yalnız nonce (satır içi importmap için) eklenir; geri kalan kurallar aynı kalır
function cspGenislet(res) {
  const nonce = crypto.randomBytes(16).toString('base64');
  const eski = String(res.getHeader('Content-Security-Policy') || '');
  if (eski) res.setHeader('Content-Security-Policy', eski.replace(/script-src 'self'/, `script-src 'self' 'nonce-${nonce}'`));
  return nonce;
}

// İlk görünüm durumu: adresteki değerler (?kalip=kale&en=6…) ya da kayıtlı plan (?plan=ID, "Planı düzenle")
async function baslangic(req, a) {
  const q = req.query;
  let g = { kalip: metin(q.kalip), cap: metin(q.cap), en: metin(q.en), boy: metin(q.boy), yukseklik: metin(q.yukseklik), tip: metin(q.tip),
    profil: metin(q.profil), orta: metin(q.orta), gun: metin(q.gun) };
  const plan = metin(q.plan) ? await P.planGetir(metin(q.plan)) : null;
  if (plan) {
    const pi = P.profilListesi(a).findIndex((p) => p.ad === (plan.profil && plan.profil.ad));
    g = { kalip: plan.kalip, cap: String(plan.olculer.cap ?? ''), en: String(plan.olculer.en), boy: String(plan.olculer.boy),
      yukseklik: String(plan.olculer.yukseklik), tip: plan.tip || '',
      profil: String(Math.max(0, pi)), orta: plan.orta ? 'on' : '', gun: String(plan.gun || '') };
  }
  // Seçilmeyen kalıbın ölçüleri varsayılanından başlar; adreste yalnız geçerli olanlar alınır.
  // Yönetimde kapatılan kalıp (adresten ya da eski plandan) varsayılan açık kalıba düşer.
  g.kalip = P.kalipSecAcik(a, g.kalip);
  return g;
}

router.get('/planla', acikMi, async (req, res) => {
  const a = await P.ayarlar();
  const g = await baslangic(req, a);
  const { h, profil, gun } = P.planHesapla(g, a); // gun: 1–60 arasına çekilmiş ya da null
  const profiller = P.profilListesi(a);
  // Sitede açık kalıplar, yönetimdeki sırayla (lib/planlayici.js kalipListesi: yönetimle aynı kaynak).
  // Kalıplara uyan gerçek işler (her kalıp için ayrı; JS kalıp değişince ilgili grubu gösterir)
  const kaliplar = P.acikKaliplar(a);
  const bulunan = await Promise.all(kaliplar.map((k) => P.benzerCalismalar(k, 3)));
  const benzer = Object.fromEntries(kaliplar.map((k, i) => [k, bulunan[i]]));
  const nonce = cspGenislet(res);
  res.render('planla', {
    baslik: 'Kurulumunu planla',
    aciklama: 'Truss kurulumunuzu 3D olarak planlayın: kalıbı seçin, ölçüleri girin; metretülü ve parça listesini anında görün, bu planla teklif isteyin.',
    h, profil, profiller, profilSecili: profiller.indexOf(profil), gun: gun || 1,
    ayar: a, benzer, H, nonce, kaliplar, varsayilanKalip: P.kalipSecAcik(a, ''),
    // Proje kartı (parca/kart.ejs) için görsel adresi; ziyaretçi yönlendiricisiyle ortak
    gorselUrl,
    importmap: JSON.stringify(IMPORTMAP).replace(/</g, '\\u003c'),
    threeModul: THREE_MODUL, // <link rel="modulepreload">: importmap'teki adresle birebir aynı (tek indirme)
    // Tarayıcıya giden ayarlar: yalnız hesap için gerekenler (ham fiyat girdisi değil, yalnız hesap girdisi)
    istemciAyar: JSON.stringify({
      boylar: a.boylar, stok: a.stok, metretulFiyat: a.metretulFiyat, kurulumUcreti: a.kurulumUcreti,
    }).replace(/</g, '\\u003c'),
  });
});

// Plan kaydı. JS'li sayfa JSON gönderir (küçük PNG ile) ve { id, adres } alır; JS'siz form POST'u doğrudan teklif sayfasına yönlenir.
// Girişsiz yazma ucu olduğu için sıkı sınır: istemci başına 15 dakikada 10 kayıt; depolama ayrıca lib/planlayici.js'te sınırlı.
// Sınır aşılınca ortak Türkçe 429 (lib/hiz-siniri.js): Retry-After + hata sayfası, betiğe { hata } JSON
const KAYIT_PENCERE_MS = 15 * 60 * 1000;
const kayitSiniri = rateLimit({
  windowMs: KAYIT_PENCERE_MS, limit: 10, standardHeaders: true, legacyHeaders: false, keyGenerator: istemciIp.anahtar,
  handler: turkce429(KAYIT_PENCERE_MS),
});
// Gövde sınırı: en büyük kabul edilen görüntünün base64 hâli (~270 KB) + form alanları
// Sıra: genel POST sınırı → aynı kaynak (başka siteden gönderim 403) → kayıt sınırı → gövde → kayıt
router.post('/planla/kaydet', acikMi, genelPost, yalnizAyniKaynak, kayitSiniri, express.json({ limit: '300kb' }), async (req, res) => {
  const g = req.body && typeof req.body === 'object' ? req.body : {};
  const { id, metretulTam } = await P.planKaydet({
    kalip: metin(g.kalip), en: metin(g.en) || tek(g.en), boy: metin(g.boy) || tek(g.boy), yukseklik: metin(g.yukseklik) || tek(g.yukseklik),
    cap: metin(g.cap) || tek(g.cap), tip: metin(g.tip),
    profil: metin(g.profil) || tek(g.profil), orta: g.orta === true ? 'on' : metin(g.orta), gun: tek(g.gun), gorsel: g.gorsel,
  });
  const adres = `/teklif?plan=${id}&metretul=${metretulTam}`;
  if (req.is('application/json')) return res.status(201).json({ id, adres });
  res.redirect(303, adres);
});

// Planın 3D küçük görüntüsü (yönetimde teklif ayrıntısında). Kimlik tahmin edilemez; arama motorlarına kapalı.
// Girişsiz ve veritabanından bayt okur: istemci başına dakikada 60 istek; baytlar lib/planlayici.js'te önbellekli.
const planGorselSiniri = gorselSiniri('PLAN_GORSEL_SINIRI', 60);
router.get('/planla/plan/:id.png', planGorselSiniri, async (req, res, next) => {
  const b = await P.planGorseli(req.params.id);
  if (!b) return next('router');
  res.set('Cache-Control', 'private, max-age=86400');
  res.set('X-Robots-Tag', 'noindex');
  res.type('image/png').send(b);
});

// Teklif sayfası: planlayıcıdan gelindiyse plan, bir çalışmadan gelindiyse (?ref) o işin fotoğrafı için gereken alanlar.
// Formun kendisi routes/site.js'te çizilir; burada yalnız res.locals doldurulur (views/teklif.ejs sağ kolonu okur).
router.get('/teklif', async (req, res, next) => {
  const pid = metin(req.query.plan);
  if (pid) {
    res.locals.plan = await P.planGetir(pid);
    res.locals.planIlkDolum = !!res.locals.plan; // ilk açılışta formu plandan doldur (hata sonrası yeniden çizimde değil)
  }
  const ref = /^\d{1,9}$/.test(metin(req.query.ref)) ? Number(metin(req.query.ref)) : 0;
  if (ref) {
    const { rows } = await pool.query(
      `SELECT id, musteri, etkinlik, sehir, yil, tur, gorsel IS NOT NULL AS foto,
              floor(extract(epoch FROM guncelleme) * 1000)::bigint AS v FROM projeler WHERE id = $1`, [ref]);
    res.locals.refIs = rows[0] || null; // form ön doldurması da bunu kullanır (routes/site.js): satır bir kez okunur
  }
  next();
});
// Doğrulama hatasıyla form yeniden çizilirse plan kartı kaybolmasın (gizli alandaki plan_id). Plan okunmadan (veritabanına
// gitmeden) önce genel POST sınırı ve aynı kaynak denetimi: routes/site.js'teki POST /teklif aynı sayacı bir daha saymaz.
router.post('/teklif', genelPost, yalnizAyniKaynak, async (req, res, next) => {
  const pid = req.body && metin(req.body.plan_id);
  if (pid) res.locals.plan = await P.planGetir(pid);
  next();
});

module.exports = router;
