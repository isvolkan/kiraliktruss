// Ziyaretçiye açık sayfalar: ana sayfa, çalışmalar, hakkımızda, iletişim, teklif formu.
// Her rota kendi sorgusunu yapar ve görünümünü doğrudan çizer (görünümler views/, varlıklar public/).
const express = require('express');
const rateLimit = require('express-rate-limit');
const { validationResult, matchedData } = require('express-validator');
const pool = require('../db/pool');
const { teklifKurallari, ETKINLIK_TURLERI, TELEFON_DESENI, TELEFON_HTML_DESENI } = require('../validators');
const bildirim = require('../lib/bildirim');
const istemciIp = require('../lib/istemci-ip');
const vitrin = require('../lib/vitrin');
const gorselUrl = require('../lib/gorsel-url');
const olay = require('../lib/olay');
const { haritaHazirla } = require('../lib/harita'); // çalışmalar il haritası
const suzgec = require('../lib/calismalar-suzgec'); // çalışmalar süzgeci: yıl kirişi ve tür kelimeleri (veriden, sabit değil)
const turler = require('../lib/turler'); // tür adları turler tablosundan (res.locals.turAdlari / turAdi)
const onizleme = require('../lib/calismalar-onizleme'); // /calismalar?onizleme=1|2: bellekte sahte veri (DB'ye yazmaz)
const { benzer } = require('../lib/yonetim-yardim'); // ILIKE joker kaçışı (yönetim aramalarıyla ortak)
// Sorgu parametresi yardımcıları (tek: ilk değer düz metin, sayi: geçerli pozitif tam sayı ya da null) ve site adresi: app.js ile ortak
const { tek, sayi, siteAdresi } = require('../lib/girdi');
const { genelPost } = require('../lib/hiz-siniri');
const { yalnizAyniKaynak } = require('../lib/ayni-kaynak');

const router = express.Router();
const SAYFA_BOYU = 24;

// Görsel sürümü: projenin güncelleme anı (epoch ms). Adreste ?v= olarak taşınır; fotoğraf değişince adres de değişir,
// böylece tarayıcı yıllarca önbellekte tutabilir (bkz. /gorsel/:id). Sorgulara bu sütun eklenir.
const SURUM = 'floor(extract(epoch FROM guncelleme) * 1000)::bigint AS v';

// ---------- Eski adresler (kalıcı yönlendirme) ----------

// Geliştirme sürümleri /v2 … /v6 altında yayındaydı: /v6/teklif?x=1 → /teklif?x=1
router.use((req, res, next) => {
  const m = req.url.match(/^\/v[2-6](?=[/?]|$)(.*)$/);
  if (!m) return next();
  // Baştaki fazla / ve \ atılır: "/v6//baska-site.com" başka siteye yönlenmesin
  res.redirect(301, '/' + m[1].replace(/^[/\\]+/, ''));
});

// Her ziyaretçi sayfasında kullanılabilen ortak değişkenler
router.use((req, res, next) => {
  res.locals.siteUrl = siteAdresi(req);
  res.locals.yol = req.path;
  // Görsel adresi: gorselUrl(proje) tam boy, gorselUrl(proje, true) küçük boy; proje.v varsa sürüm parametresi eklenir.
  // Yönetim önizlemesiyle ortak (lib/gorsel-url.js): sitede ve önizlemede aynı adres üretilir.
  res.locals.gorselUrl = gorselUrl;
  next();
});
router.use(turler.yerelYaz); // her sayfada tür adları (kısa süre bellekte; yönetimden değişince temizlenir)

// Eski sitenin çalışmalar sayfası (kiraliktruss.com/ornek-calismalar, sayfalı alt adresleriyle)
router.get('/ornek-calismalar{/*kalan}', (req, res) => res.redirect(301, '/calismalar'));

// Eski sitenin .html adresleri (arama motoru sonuçları ve dış bağlantılar kopmasın)
router.get('/hakkimizda.html', (req, res) => res.redirect(301, '/hakkimizda'));
router.get('/iletisim.html', (req, res) => res.redirect(301, '/iletisim'));
router.get('/index.html', (req, res) => res.redirect(301, '/'));

// Olay işaretçisi (arama / WhatsApp / e-posta / harita tıklaması, sayfa sayacı): POST /olay
router.use(require('./olay'));

// ---------- Sayfalar ----------

// Ana sayfa: hero fotoğrafları, "Son kurulumlardan" şeridi, sayılar, müşteri adları listesi, hero'daki satır içi teklif formu.
// Açılış yuvaları ve iki liste yönetimden belirlenir (/yonetim/vitrin, lib/vitrin.js); boş liste → şablon bölümü basmaz.
router.get('/', async (req, res) => {
  const [sayilar, v] = await Promise.all([
    pool.query(`SELECT count(*)::int AS proje,
                       count(DISTINCT etkinlik) FILTER (WHERE tur = 'fuar' AND etkinlik <> '')::int AS fuar FROM projeler`),
    vitrin.anasayfa(),
  ]);
  res.render('anasayfa', {
    baslik: 'Truss kiralama',
    sayilar: sayilar.rows[0],
    heroFotolar: v.hero,
    seritProjeler: v.serit,
    musteriler: v.musteriler,
    turler: ETKINLIK_TURLERI, // hero'daki satır içi teklif formunun "Ne için?" listesi (parca/hero.ejs)
  });
});

router.get('/hakkimizda', async (req, res) => {
  // Dönen fotoğraf gösterisi: içerik ve sıra yönetimden belirlenir (/yonetim/vitrin, lib/vitrin.js). Varsayılan: müşteri başına bir
  // fotoğraf, 12 kare, her açılışta karışık sıra, eski sitedeki iş (Maschio Gaspardo, Bursa Tarım) sabit. Liste boşsa sayfa fotoğrafsız çizilir.
  res.render('hakkimizda', { baslik: 'Hakkımızda', gosteri: await vitrin.hakkimizda() });
});

router.get('/iletisim', (req, res) => res.render('iletisim', { baslik: 'İletişim' }));

// Örnek çalışmalar: tür / şehir / yıl süzgeci, arama, ızgara-liste görünümü, sayfalama
router.get('/calismalar', async (req, res) => {
  const tur = tek(req.query.tur).slice(0, 60), sehir = tek(req.query.sehir).slice(0, 60);
  const q = tek(req.query.q).slice(0, 100);
  const gorunum = tek(req.query.gorunum) === 'liste' ? 'liste' : 'izgara';
  const istenenSayfa = sayi(req.query.sayfa, 100000) || 1;
  // Yıl aralığı (yalnız adresle; arayüzde aralık düğümü yok, kiriş yatay kayar): ?yil_min=2009&yil_max=2014. Tek yıl seçiliyse aralık yok sayılır.
  const yilDegeri = (v) => (suzgec.yilMi(v) ? v : '');
  const yil = yilDegeri(tek(req.query.yil)); // geçersiz ya da 1900–2100 dışı yıl yok sayılır, aralığı ezmez
  let yilMin = yil ? '' : yilDegeri(tek(req.query.yil_min)), yilMax = yil ? '' : yilDegeri(tek(req.query.yil_max));
  if (yilMin && yilMax && +yilMin > +yilMax) [yilMin, yilMax] = [yilMax, yilMin];

  // Önizleme (yalnız yönetici oturumu ya da NODE_ENV !== production): gerçek projeler yalnız okunur, sahte projeler bellekte eklenir
  const onz = onizleme.seviye(req, tek(req.query.onizleme));
  if (onz) {
    const [gercek, fotolar] = await Promise.all([
      pool.query(`SELECT id, musteri, etkinlik, sehir, yil, tur, ${SURUM} FROM projeler`),
      pool.query(`SELECT id, ${SURUM} FROM projeler WHERE gorsel IS NOT NULL ORDER BY id LIMIT 40`),
    ]);
    const d = onizleme.hazirla({
      sev: onz, gercek: gercek.rows, fotolar: fotolar.rows, filtre: { tur, sehir, yil, yilMin, yilMax, q },
      istenenSayfa, sayfaBoyu: SAYFA_BOYU, adlar: res.locals.turAdlari,
    });
    res.set('X-Robots-Tag', 'noindex, nofollow');
    res.set('Cache-Control', 'no-store');
    return res.render('calismalar', {
      baslik: 'Örnek çalışmalar (önizleme)', projeler: d.projeler, sonCalismalar: d.sonCalismalar, toplam: d.toplam, sayfa: d.sayfa,
      sayfaSayisi: d.sayfaSayisi, filtre: { tur, sehir, yil, yilMin, yilMax, q, gorunum }, sehirler: d.sehirler, yillar: d.yillar,
      turSayilari: d.turSayilari, turAdlari: d.turAdlari, yilSayilari: d.yilSayilari, sehirBilgi: d.sehirBilgi, sehirOrnek: d.sehirOrnek,
      haritaHazirla, suzgec, onizleme: onz,
    });
  }

  // Türler kodda sabit değil: tür sayımı (levhalardaki sayılar) önce gelir; süzgeç yalnız veritabanında gerçekten olan türü kabul eder
  // (bilinmeyen ?tur= eskisi gibi yok sayılır). Yönetimden yeni tür eklenince kod değişmeden süzülür.
  const turIs = pool.query('SELECT tur, count(*)::int AS n FROM projeler GROUP BY tur');

  // Parametreli sorgu: kullanıcı girdisi SQL'e doğrudan eklenmez (SQL injection koruması)
  const listeIs = turIs.then(async (turler) => {
    const kosullar = [];
    const degerler = [];
    if (tur && turler.rows.some((r) => r.tur === tur)) { degerler.push(tur); kosullar.push(`tur = $${degerler.length}`); }
    if (sehir) { degerler.push(sehir); kosullar.push(`sehir = $${degerler.length}`); }
    if (yil) { degerler.push(+yil); kosullar.push(`yil = $${degerler.length}`); }
    if (yilMin) { degerler.push(+yilMin); kosullar.push(`yil >= $${degerler.length}`); }
    if (yilMax) { degerler.push(+yilMax); kosullar.push(`yil <= $${degerler.length}`); }
    // benzer(): aramadaki % _ \ karakterleri joker sayılmaz, yazıldığı gibi aranır
    if (q.trim()) { degerler.push(benzer(q.trim())); kosullar.push(`(musteri ILIKE $${degerler.length} OR etkinlik ILIKE $${degerler.length})`); }
    const where = kosullar.length ? 'WHERE ' + kosullar.join(' AND ') : '';

    // Liste sorgusu yalnız toplamı bekler (taşan ?sayfa=999 son sayfaya çekilir); süzgeçten bağımsız sorgular bu arada koşar.
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM projeler ${where}`, degerler);
    const sayfaSayisi = Math.max(1, Math.ceil(rows[0].n / SAYFA_BOYU));
    const sayfa = Math.min(istenenSayfa, sayfaSayisi);
    const liste = await pool.query(`SELECT id, musteri, etkinlik, sehir, yil, tur, ${SURUM} FROM projeler ${where}
                ORDER BY yil DESC NULLS LAST, id DESC LIMIT ${SAYFA_BOYU} OFFSET ${(sayfa - 1) * SAYFA_BOYU}`, degerler);
    return { liste, toplam: rows[0].n, sayfa, sayfaSayisi };
  });

  const [{ liste, toplam, sayfa, sayfaSayisi }, secenekler, turler, sehirGruplari, sehirOrnekleri, yilGruplari] = await Promise.all([
    listeIs,
    pool.query(`SELECT array_agg(DISTINCT sehir) FILTER (WHERE sehir IS NOT NULL) AS sehirler,
                       array_agg(DISTINCT yil) FILTER (WHERE yil IS NOT NULL) AS yillar FROM projeler`),
    turIs, // tür levhalarındaki sayılar
    pool.query('SELECT sehir, count(*)::int AS n, min(yil) AS ilk, max(yil) AS son FROM projeler WHERE sehir IS NOT NULL GROUP BY sehir'), // harita: şehir sayıları ve yıl aralığı
    // harita önizlemesi: her şehrin en yeni 12 gerçek çalışması (ad + küçük fotoğraf)
    pool.query(`SELECT id, musteri, etkinlik, sehir, yil, v FROM (
                  SELECT id, musteri, etkinlik, sehir, yil, ${SURUM},
                         row_number() OVER (PARTITION BY sehir ORDER BY yil DESC NULLS LAST, id DESC) AS sira
                  FROM projeler WHERE sehir IS NOT NULL) t WHERE sira <= 12`),
    pool.query('SELECT yil, count(*)::int AS n FROM projeler WHERE yil IS NOT NULL GROUP BY yil'), // süzgeçteki yıl kirişi: yıl başına gerçek sayım
  ]);
  const s = secenekler.rows[0];
  const turSayilari = { tumu: 0 }; // { tumu, <tür>: sayı } — türler veritabanındaki gerçek değerler
  for (const r of turler.rows) { if (!r.tur) continue; turSayilari[r.tur] = r.n; turSayilari.tumu += r.n; }
  const sehirBilgi = Object.fromEntries(sehirGruplari.rows.map((r) => [r.sehir, { n: r.n, ilk: r.ilk, son: r.son }]));
  const sehirOrnek = Object.create(null); // harita önizlemesi; şehir adı serbest metin ("toString"): prototipsiz
  for (const r of sehirOrnekleri.rows) (sehirOrnek[r.sehir] = sehirOrnek[r.sehir] || []).push(r);
  // Sonuç yoksa gerçek "Son çalışmalar" (en yeni 4 kayıt; sayaç/uydurma yok) gösterilir
  const sonCalismalar = liste.rows.length ? [] : (await pool.query(
    `SELECT id, musteri, etkinlik, sehir, yil, tur, ${SURUM} FROM projeler ORDER BY yil DESC NULLS LAST, id DESC LIMIT 4`)).rows;
  res.render('calismalar', {
    baslik: 'Örnek çalışmalar',
    projeler: liste.rows,
    sonCalismalar,
    toplam,
    sayfa,
    sayfaSayisi,
    filtre: { tur, sehir, yil, yilMin, yilMax, q, gorunum },
    sehirler: (s.sehirler || []).sort((a, b) => a.localeCompare(b, 'tr')),
    yillar: (s.yillar || []).sort((a, b) => b - a),
    turSayilari,
    yilSayilari: Object.fromEntries(yilGruplari.rows.map((r) => [r.yil, r.n])),
    sehirBilgi, sehirOrnek, haritaHazirla, // il haritası verisi (lib/harita.js)
    suzgec, // yıl kirişi ve tür kelimeleri modeli (lib/calismalar-suzgec.js)
  });
});

router.get('/calismalar/:id', async (req, res, next) => {
  const id = sayi(req.params.id);
  if (!id) return next(); // 404
  const { rows } = await pool.query(`SELECT id, musteri, etkinlik, sehir, yil, tur, aciklama, ${SURUM} FROM projeler WHERE id = $1`, [id]);
  if (!rows[0]) return next();
  const [yakin, fotolar] = await Promise.all([
    pool.query(
      `SELECT id, musteri, etkinlik, sehir, yil, tur, ${SURUM} FROM projeler WHERE id <> $1 AND (tur = $2 OR sehir = $3)
       ORDER BY yil DESC NULLS LAST LIMIT 4`, [id, rows[0].tur, rows[0].sehir]),
    require('../lib/proje-foto').liste(id), // kapak dışındaki galeri fotoğrafları (views/parca/calisma-ust.ejs)
  ]);
  res.render('calisma', { baslik: rows[0].etkinlik ? `${rows[0].musteri} — ${rows[0].etkinlik}` : rows[0].musteri, p: rows[0], benzer: yakin.rows, fotolar });
});

// ---------- Teklif formu ----------

// Projenin türü (projeler.tur) → formdaki etkinlik türü; eşleşmeyen tür boş kalır
const PROJE_TURU_ESLEMESI = { fuar: 'Fuar standı' };

// Etkinlik türü döşemelerindeki fotoğraflar: yalnız o türe gerçekten uyan işler, [müşteri, etkinlik] adıyla (kimlik veritabanına göre
// değişebilir). Kayıt silinir ya da fotoğrafsız kalırsa döşeme yazıyla çizilir. "Düğün / özel gün" ve "Diğer" için uyan iş yok.
const TUR_FOTO = {
  'Fuar standı': ['Interni', 'Sırha Fuarı'],
  'Konser / sahne': ['Sabah', 'Yeni Yayın Dönemi'],
  'Kongre / toplantı': ['Mali Müşavirler Toplantısı', ''],
  'Lansman / tanıtım': ['Harley Davidson', 'Motoshow'],
};

// { 'Fuar standı': { id, v, musteri, etkinlik }, … }. Yönetimdeki seçim (vitrin_ayarlari: teklif_tur_fotolari) önceliklidir;
// boş, silinmiş ya da fotoğrafsız çalışma TUR_FOTO varsayılanına düşer. Önbellek yok: yönetimden kayıt anında siteye yansır.
// Fotoğraflar süs: sorgu hata verirse form yine açılır (yazılı döşemeler).
async function turFotolari() {
  return (await turFotolariOku()) || {};
}
turFotolari.temizle = () => {};
async function turFotolariOku() {
  try {
    const secili = await vitrin.teklifTurOku();
    const seciliIdler = [...new Set(Object.values(secili))];
    const [seciliSatirlar, varsayilanSatirlar] = await Promise.all([
      seciliIdler.length
        ? pool.query(
            `SELECT id, musteri, coalesce(etkinlik, '') AS etkinlik, ${SURUM} FROM projeler
             WHERE gorsel IS NOT NULL AND id = ANY($1::int[])`, [seciliIdler])
        : Promise.resolve({ rows: [] }),
      pool.query(
        `SELECT id, musteri, coalesce(etkinlik, '') AS etkinlik, ${SURUM} FROM projeler
         WHERE gorsel IS NOT NULL AND musteri = ANY($1) ORDER BY id`, [Object.values(TUR_FOTO).map((a) => a[0])]),
    ]);
    const seciliHarita = new Map(seciliSatirlar.rows.map((r) => [r.id, r]));
    const sonuc = {};
    for (const t of vitrin.TEKLIF_TURLERI) {
      const id = secili[t.k];
      if (id && seciliHarita.has(id)) {
        sonuc[t.ad] = seciliHarita.get(id);
        continue;
      }
      const v = TUR_FOTO[t.ad];
      if (v) {
        const r = varsayilanSatirlar.rows.find((x) => x.musteri === v[0] && x.etkinlik === v[1]);
        if (r) sonuc[t.ad] = r;
      }
    }
    return sonuc;
  } catch (err) {
    console.error('Teklif döşeme fotoğrafları okunamadı:', err.message);
    return null;
  }
}

// Teklif formunu çizer (ilk açılış, 422, 429 aynı yoldan). Hata sonrası yeniden çizimde örnek iş kartı da korunur (gizli ref_id).
async function teklifCiz(req, res, durum, yerel) {
  const refId = sayi(req.body && req.body.ref_id);
  if (!res.locals.refIs && refId) {
    const { rows } = await pool.query(
      `SELECT id, musteri, etkinlik, sehir, yil, gorsel IS NOT NULL AS foto, ${SURUM} FROM projeler WHERE id = $1`, [refId]);
    res.locals.refIs = rows[0] || null;
  }
  res.status(durum).render('teklif', {
    baslik: 'Teklif iste', turler: ETKINLIK_TURLERI, telefonDeseni: TELEFON_HTML_DESENI, turFoto: await turFotolari(),
    telefonKurali: TELEFON_DESENI.source, // tarayıcıdaki doğrulama sunucuyla aynı kuralı kullanır
    uzunTarih, hatalar: {}, ...yerel,
  });
}

// Form; adresteki etkinlik_turu / tarih / sehir ya da bir çalışmadan (?ref=id) gelen değerlerle ön doldurulur.
// Yalnız geçerli görünen değerler alınır, geri kalanı sessizce yok sayılır.
router.get('/teklif', async (req, res) => {
  const q = req.query;
  const tur = tek(q.etkinlik_turu), tarih = tek(q.tarih);
  const deger = {
    metretul: sayi(q.metretul, 5000) || '',
    gun_sayisi: 1,
    kurulum: 'on',
    etkinlik_turu: ETKINLIK_TURLERI.includes(tur) ? tur : '',
    tarih: /^\d{4}-\d{2}-\d{2}$/.test(tarih) ? tarih : '',
    sehir: tek(q.sehir).trim().slice(0, 60),
    mesaj: '',
  };
  const ref = sayi(q.ref);
  if (ref) {
    // routes/planla.js aynı satırı örnek iş kartı için okuduysa yeniden sorgulanmaz
    const ornek = res.locals.refIs !== undefined ? res.locals.refIs
      : (await pool.query('SELECT musteri, etkinlik, sehir, tur FROM projeler WHERE id = $1', [ref])).rows[0];
    if (ornek) {
      deger.mesaj = 'Örnek gösterdiğim iş: ' + ornek.musteri + (ornek.etkinlik ? ' — ' + ornek.etkinlik : '');
      // Projeden ön seçim; adreste açıkça verilen etkinlik_turu / sehir (yukarıda dolduruldu) her zaman önceliklidir.
      // Yalnız kesin eşleşme: proje türü 'fuar' → "Fuar standı". 'etkinlik' / 'kurumsal' birden çok seçeneğe düşer, boş kalır.
      if (!deger.etkinlik_turu && PROJE_TURU_ESLEMESI[ornek.tur]) deger.etkinlik_turu = PROJE_TURU_ESLEMESI[ornek.tur];
      if (!deger.sehir && ornek.sehir) deger.sehir = String(ornek.sehir).trim().slice(0, 60);
    }
  }
  await teklifCiz(req, res, 200, { deger });
});

// Hız sınırı: aynı istemciden 15 dakikada en fazla 5 GEÇERLİ teklif. Sayaç anahtarı lib/istemci-ip.js'ten gelir
// (CF_IP_GUVEN=true ise Cloudflare'in CF-Connecting-IP başlığı; yoksa req.ip). Limiter yalnız doğrulamayı geçen gönderime uygulanır: doğrulama hatası (422)
// ve bal küpü yanıtı limiter'dan ÖNCE döner, sayaca girmez; hatasını düzeltip yeniden gönderen gerçek kullanıcı cezalandırılmaz.
// skipFailedRequests KULLANILMAZ: geçerli gönderim, istemci bağlantıyı kessin ya da yanıt hata olsun, her zaman sayılır.
const SINIR_PENCERE_MS = 15 * 60 * 1000;
const teklifSiniri = rateLimit({
  windowMs: SINIR_PENCERE_MS, limit: 5, standardHeaders: true, legacyHeaders: false, keyGenerator: istemciIp.anahtar,
  handler: async (req, res) => {
    const reset = req.rateLimit && req.rateLimit.resetTime ? req.rateLimit.resetTime.getTime() : Date.now() + SINIR_PENCERE_MS;
    const dakika = Math.max(1, Math.ceil((reset - Date.now()) / 60000));
    await teklifCiz(req, res, 429, {
      deger: req.girdi || {},
      hatalar: { genel: `Çok fazla teklif gönderildi. Yaklaşık ${dakika} dakika sonra tekrar deneyebilir ya da bizi hemen arayabilirsiniz:` },
      aramaLinki: true,
    });
  },
});

// Form alanı tekrarlanırsa (a=1&a=2) ilk değer alınır; doğrulayıcılar düz metin bekler.
// Kullanıcının yazdığı değerler ayrıca req.girdi'ye kopyalanır: express-validator sadeleştiricileri (telefondan boşluk atma,
// e-posta küçültme…) req.body'yi yerinde değiştirir; hata sayfasında alanlar kullanıcının yazdığı hâliyle (kırpılmış) geri basılır.
function formuDuzlestir(req, res, next) {
  req.body = req.body || {}; // form dışı gövde (text/plain, JSON) ayrıştırılmaz; boş nesne say
  for (const k of Object.keys(req.body)) if (Array.isArray(req.body[k])) req.body[k] = tek(req.body[k]);
  req.girdi = {};
  for (const [k, v] of Object.entries(req.body)) req.girdi[k] = typeof v === 'string' ? v.trim() : v;
  next();
}

// Sıra: genel POST sınırı + aynı kaynak (routes/planla.js'te geçtiyse sınır bir kez sayılır) → düzleştir → doğrula
// → (bal küpü / 422 burada döner) → hız sınırı → kaydet
async function teklifiDogrula(req, res, next) {
  // Bal küpü (honeypot): insanlar bu gizli alanı görmez; doluysa gönderen bir bottur (veritabanına yazılmaz).
  if (req.body.web_sitesi) return res.redirect('/teklif/tesekkurler');

  const sonuc = validationResult(req);
  if (!sonuc.isEmpty()) {
    const hatalar = {};
    for (const h of sonuc.array()) if (!hatalar[h.path]) hatalar[h.path] = h.msg;
    return teklifCiz(req, res, 422, { hatalar, deger: req.girdi });
  }
  next();
}

// Günlük tavanlar (girişsiz formun kötüye kullanımına karşı): (1) IP bloğu başına (IPv4 /24, IPv6 /56) günde 20 teklif: kayıt şişmesine karşı, dolunca 429 kutusu +
// telefon; TEKLIF_BLOK_TAVAN ile ayarlanır. (2) Son 24 saatte toplam TEKLIF_GUNLUK_TAVAN (200): teklifi REDDETMEZ, yalnız yönetici e-postasını
// durdurur (teklif panelde görünür; saatlik e-posta tavanı lib/bildirim.js'te). Çok adresli saldırgan gerçek müşteriyi engelleyemesin.
// Her ikisi de her istekte okunur.
const TEKLIF_GUNLUK_TAVAN = 200;
function gunlukTavan() {
  const n = Number(process.env.TEKLIF_GUNLUK_TAVAN);
  return Number.isInteger(n) && n > 0 ? n : TEKLIF_GUNLUK_TAVAN;
}
function blokTavani() {
  const n = Number(process.env.TEKLIF_BLOK_TAVAN);
  return Number.isInteger(n) && n > 0 ? n : 20;
}

router.post('/teklif', genelPost, yalnizAyniKaynak, formuDuzlestir, teklifKurallari, teklifiDogrula, teklifSiniri, async (req, res) => {
  const v = matchedData(req);
  if (!istemciIp.blokPayiAl(req, blokTavani())) {
    return teklifCiz(req, res, 429, {
      deger: req.girdi || {},
      hatalar: { genel: 'Bu adresten kısa sürede çok fazla teklif geldi. Lütfen daha sonra tekrar deneyin ya da bizi hemen arayabilirsiniz:' },
      aramaLinki: true,
    });
  }
  const kayit = await pool.query(
    `INSERT INTO teklifler (ad_soyad, firma, telefon, eposta, etkinlik_turu, sehir, tarih, gun_sayisi, metretul, kurulum, mesaj, kvkk_onay)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, true) RETURNING *`,
    [v.ad_soyad, v.firma || null, v.telefon, v.eposta, v.etkinlik_turu, v.sehir, v.tarih,
     v.gun_sayisi || 1, v.metretul || null, req.body.kurulum === 'on', v.mesaj || null]
  );
  const t = kayit.rows[0];
  await require('../lib/planlayici').teklifeBagla(t.id, req.body.plan_id).catch((e) => console.error('Plan teklife bağlanamadı:', e.message));
  // Yöneticiye e-posta: beklenmez (ziyaretçi hemen yönlenir); hata olursa yalnız loglanır
  bildirimGonder(t);
  islemGunlugunaYaz(t);
  olay.teklifGeldi(req, t.id).catch(() => {}); // ziyaretçi olay günlüğü: "Teklif geldi" (yönetici gönderimi sayılmaz)
  // Teşekkür sayfası özeti: kişisel veri (ad, telefon, e-posta) yok; yalnız bu oturumda tutulur, adreste taşınmaz, bir kez gösterilir
  req.session.teklifOzet = { tur: t.etkinlik_turu, tarih: v.tarih, sehir: t.sehir };
  // Oturum yazıldıktan SONRA yönlendir: express-session yönlendirme başlıklarını kayıt bitmeden gönderebiliyor, tarayıcı
  // teşekkür sayfasını özet daha veritabanında yokken istiyordu (özet boş kalıyordu). Kayıt hata verirse teklif yine alınmıştır.
  await new Promise((ok) => req.session.save((err) => {
    if (err) console.error('Teklif özeti oturuma yazılamadı:', err.message);
    ok();
  }));
  res.redirect('/teklif/tesekkurler');
});

// Yöneticiye e-posta: son 24 saatte (bu teklif dahil) toplam tavan aşıldıysa gönderilmez; teklif yine kayıtlıdır. Sayım hata verirse e-posta gider.
// Tavanın ilk aşıldığı teklifte tek log satırı yazılır. Beklenmez; hata yalnız loglanır.
async function bildirimGonder(t) {
  try {
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM teklifler WHERE olusturma > now() - interval '24 hours' AND id <> $1`, [t.id]);
    if (rows[0].n >= gunlukTavan()) {
      if (rows[0].n === gunlukTavan()) console.log(`[teklif] Günlük teklif tavanı (${gunlukTavan()}) aşıldı; yönetici e-postası gönderilmiyor (teklifler panelde).`);
      return;
    }
  } catch (err) { console.error('Günlük teklif sayımı yapılamadı:', err.message); }
  bildirim.yeniTeklif(t).catch((err) => console.error('Teklif bildirimi gönderilemedi:', err.message));
}

// İşlem günlüğü (lib/kayit.js, yönetim paneli): modül yoksa ya da hata verirse teklif akışı etkilenmez
function islemGunlugunaYaz(t) {
  let kayit;
  try { kayit = require('../lib/kayit'); } catch (err) {
    if (err.code !== 'MODULE_NOT_FOUND') console.error('İşlem günlüğü yüklenemedi:', err.message);
    return;
  }
  Promise.resolve()
    .then(() => kayit.kaydet({ tur: 'teklif_geldi', teklif_id: t.id, mesaj: `${t.ad_soyad} — ${t.etkinlik_turu}, ${t.sehir}` }))
    .catch((err) => console.error('İşlem günlüğüne yazılamadı:', err.message));
}

// "15 Mart 2027" (ISO tarih dizgesinden; saat dilimi kaymasın diye UTC)
function uzunTarih(iso) {
  const d = new Date(iso + 'T00:00:00Z');
  return isNaN(d) ? '' : d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

router.get('/teklif/tesekkurler', async (req, res) => {
  const o = req.session.teklifOzet;
  delete req.session.teklifOzet; // bir kez gösterilir
  const ozet = o ? { tur: o.tur, tarih: uzunTarih(o.tarih), sehir: o.sehir } : null;
  const turFoto = ozet ? (await turFotolari())[ozet.tur] || null : null;
  res.render('tesekkurler', { baslik: 'Talebiniz alındı', ozet, turFoto });
});

// ---------- KVKK, arama motoru dosyaları ----------

router.get('/kvkk', (req, res) => res.render('kvkk', { baslik: 'KVKK Aydınlatma Metni' }));

// ---------- Bulunamadı (yönetim dışındaki tüm sitenin son durağı; hatalar app.js'teki genel yakalayıcıya gider: lib/hata.js) ----------

router.use((req, res) => res.status(404).render('404', { baslik: 'Sayfa bulunamadı' }));

module.exports = router;
module.exports.turFotolari = turFotolari; // testler turFotolari.temizle çağırır (önbellek olmadığı için boş işlev)
