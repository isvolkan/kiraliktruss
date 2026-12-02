// Vitrin listeleri: sitede hangi çalışmaların hangi sırayla görüneceği (vitrin_listeleri tablosu, yönetim: /yonetim/vitrin).
// Dört bölüm: hero (ana sayfa açılışının 5 sabit fotoğraf yuvası), serit (ana sayfa "Son kurulumlardan"), musteriler (ana sayfa
// "Kurulum yaptığımız işlerden"), hakkimizda (Hakkımızda fotoğraf gösterisi). Son üçü listedir; hero liste değildir: yuva
// seçimi vitrin_ayarlari tablosunda (anahtar hero_yuvalari, JSON) durur, boş yuvada site hazır fotoğrafını gösterir.
// Hiçbir işlev ana sayfayı çökertmez: sonuç boş olabilir, şablon boş listede ilgili bölümü basmaz.
const pool = require('../db/pool');
const taninan = require('./taninan-musteriler');
const gorselUrl = require('./gorsel-url');

const SURUM = 'floor(extract(epoch FROM guncelleme) * 1000)::bigint AS v';
const ENFAZLA_ID = 2147483647;
const SINIR_ENAZ = 1;
const SINIR_ENCOK = 30;
const SECIM_ENCOK = 60;

// Modlar, yönetimde gösterildiği sırayla (tasarim-yonu-son.md §2 Vitrin). Etiket işlem günlüğüne de yazılır.
const MODLAR = {
  yeni: 'En yeniler',
  eski: 'En eskiler',
  rastgele: 'Karışık',
  elle: 'Kendim seçerim',
};
// Modun tek cümlelik açıklaması (yönetimde seçimin altında)
const MOD_ACIKLAMA = {
  yeni: 'Yıla ve eklenme tarihine göre en yeni işler gösterilir.',
  eski: 'Yıla ve eklenme tarihine göre en eski işler gösterilir.',
  rastgele: 'Sayfa her açıldığında işler karışık seçilir ve sıralanır.',
  elle: 'Hangi işlerin hangi sırayla görüneceğini siz belirlersiniz.',
};

// Açılış yuvaları: sitedeki "Ne için?" sahneleri, aynı sırayla. Hazır fotoğraf, metin ve düğme yazıları views/parca/hero.ejs'tedir
// (test/hero-yonetim.test.js iki listenin eşleştiğini denetler). x: hazır fotoğrafın yatay odağı, yuvanın varsayılanı (0–100).
const YUVALAR = [
  { k: 'fuar', kelime: 'Fuar', x: 50, dosya: 'hisarlar', hazirAd: 'Hisarlar' },
  { k: 'stand', kelime: 'Stand', x: 60, dosya: 'tarz-i-hayal', hazirAd: 'Tarz-ı Hayal' },
  { k: 'toplanti', kelime: 'Toplantı', x: 50, dosya: 'mali-musavirler', hazirAd: 'Mali Müşavirler Toplantısı' },
  { k: 'tanitim', kelime: 'Tanıtım', x: 55, dosya: 'akmina', hazirAd: 'Akmina' },
  { k: 'etkinlik', kelime: 'Etkinlik', x: 40, dosya: 'fethi', hazirAd: "İstanbul'un Fethi Etkinlikleri" },
];
const ILK_YUVA = 'etkinlik'; // sayfanın açıldığı sahne (parca/hero.ejs `varsayilan`)
const YUVA_ANAHTARI = 'hero_yuvalari';

// Teklif ve Teşekkürler sayfalarındaki etkinlik türü döşeme fotoğrafları (validators/index.js ETKINLIK_TURLERI ile aynı sıra).
// Boş bırakılan tür sitede varsayılanına düşer (TUR_FOTO; Düğün / Diğer için varsayılan yok → truss çizimi).
const TEKLIF_TURLERI = [
  { k: 'fuar', ad: 'Fuar standı', varsayilan: ['Interni', 'Sırha Fuarı'] },
  { k: 'konser', ad: 'Konser / sahne', varsayilan: ['Sabah', 'Yeni Yayın Dönemi'] },
  { k: 'kongre', ad: 'Kongre / toplantı', varsayilan: ['Mali Müşavirler Toplantısı', ''] },
  { k: 'lansman', ad: 'Lansman / tanıtım', varsayilan: ['Harley Davidson', 'Motoshow'] },
  { k: 'dugun', ad: 'Düğün / özel gün', varsayilan: null },
  { k: 'diger', ad: 'Diğer', varsayilan: null },
];
const TEKLIF_TUR_ANAHTARI = 'teklif_tur_fotolari';
const TEKLIF_TUR_BASLIK = 'Teklif türleri';

// Listeler, sitede yukarıdan aşağı göründükleri sırayla (yönetimdeki sekme sırası; ilki varsayılan sekme).
// baslik: sekme adı ve işlem günlüğü; kisa: çalışmalar listesindeki "Sitede: …" rozeti; yer: hangi sayfada.
// Varsayılanlar göç öncesi sitenin davranışıdır.
const LISTELER = {
  hero: {
    baslik: 'Açılış fotoğrafları', kisa: 'Açılış', yer: 'Ana sayfa', sayfa: '/',
    aciklama: 'Ana sayfanın en üstündeki “Ne için?” düğmelerinin fotoğrafları. Boş bıraktığınız yuvada hazır fotoğraf görünür.',
    yuvali: true, // liste değil: 5 sabit yuva (YUVALAR)
  },
  serit: {
    baslik: 'Son kurulumlar', kisa: 'Şerit', yer: 'Ana sayfa', sayfa: '/',
    aciklama: 'Ana sayfada açılışın altında kendiliğinden akan şerit. Açılış fotoğraflarındaki işler otomatik modlarda burada tekrarlanmaz.',
    varsayilan: { mod: 'yeni', sinir: 12, tekil: true, secili: [], sabit: [] },
  },
  musteriler: {
    baslik: 'Kurulum yaptığımız işler', kisa: 'Kimler', yer: 'Ana sayfa', sayfa: '/',
    aciklama: 'Ana sayfada müşteri adlarının listesi. Ziyaretçi adın üstüne gelince çalışmanın fotoğrafı görünür.',
    varsayilan: { mod: 'elle', sinir: 8, tekil: true, secili: [], sabit: [] },
  },
  hakkimizda: {
    baslik: 'Hakkımızda gösterisi', kisa: 'Hakkımızda', yer: 'Hakkımızda', sayfa: '/hakkimizda',
    aciklama: 'Hakkımızda sayfasında metnin yanında dönen fotoğraflar.',
    varsayilan: { mod: 'rastgele', sinir: 12, tekil: true, secili: [], sabit: [] },
  },
};
const ADLAR = Object.keys(LISTELER);
const LISTE_ADLARI = ADLAR.filter((ad) => !LISTELER[ad].yuvali); // vitrin_listeleri tablosunda satırı olanlar

// ---------- Ayarları okuma / doğrulama ----------

function idDizisi(v) {
  const goruldu = new Set();
  const cikti = [];
  for (const x of Array.isArray(v) ? v : [v]) {
    const n = /^\d{1,10}$/.test(String(x == null ? '' : x).trim()) ? Number(x) : 0;
    if (n >= 1 && n <= ENFAZLA_ID && !goruldu.has(n)) { goruldu.add(n); cikti.push(n); }
    if (cikti.length >= SECIM_ENCOK) break;
  }
  return cikti;
}

const numara = (v) => {
  const s = typeof v === 'string' ? v.trim() : (typeof v === 'number' ? String(v) : '');
  const n = /^\d{1,10}$/.test(s) ? Number(s) : 0;
  return n >= 1 && n <= ENFAZLA_ID ? n : 0;
};
// Yatay odak: 0–100 tam sayı; değilse null
const odak = (v) => {
  const s = typeof v === 'string' ? v.trim() : (typeof v === 'number' ? String(v) : '');
  return /^\d{1,3}$/.test(s) && Number(s) <= 100 ? Number(s) : null;
};
// Yuva ayarı: { yuvalar: { <anahtar>: { id, x } } } — yalnız dolu yuvalar. al(yuva) → [ham numara, ham odak]
function yuvaAyari(al) {
  const yuvalar = {};
  for (const y of YUVALAR) {
    const [hamId, hamX] = al(y);
    const id = numara(hamId);
    if (id) yuvalar[y.k] = { id, x: odak(hamX) ?? y.x };
  }
  return { yuvalar };
}

// Formdan / dışarıdan gelen ayarı temiz hâle getirir (bilinmeyen mod → varsayılan, sınır aralığa çekilir).
// hero için gövde yuva formudur: yuva_<anahtar> (çalışma numarası), odak_<anahtar> (0–100).
function temizle(ad, ham) {
  if (LISTELER[ad].yuvali) return yuvaAyari((y) => [(ham || {})['yuva_' + y.k], (ham || {})['odak_' + y.k]]);
  const v = LISTELER[ad].varsayilan;
  const h = ham || {};
  const sinir = parseInt(h.sinir, 10);
  return {
    mod: typeof h.mod === 'string' && Object.hasOwn(MODLAR, h.mod) ? h.mod : v.mod,
    sinir: Number.isFinite(sinir) ? Math.min(Math.max(sinir, SINIR_ENAZ), SINIR_ENCOK) : v.sinir,
    // Formda gizli "0" + onay kutusu ("on") birlikte gelir (dizi): sonuncusu geçerli
    tekil: h.tekil === undefined ? v.tekil : [].concat(h.tekil).pop() !== '0' && [].concat(h.tekil).pop() !== false,
    secili: idDizisi(h.secili === undefined ? [] : h.secili),
    sabit: idDizisi(h.sabit === undefined ? [] : h.sabit),
  };
}

// Eksik varsayılan satırları ekler. Sitenin göç öncesi görünümünü korur:
//   serit: en yeni 12 (müşteri başına en yeni iş); hakkimizda: rastgele 12, Maschio Gaspardo / Bursa Tarım sabit;
//   musteriler: lib/taninan-musteriler.js'teki 8 ad, o günkü eşleşmeyle proje numaralarına çevrilir ("Elle seçim").
// Eşleşme çözülemiyorsa (ör. boş veritabanı) o liste eklenmez; sonraki okumada yeniden denenir.
async function tohumla() {
  const s = LISTELER.serit.varsayilan;
  await pool.query(`INSERT INTO vitrin_listeleri (ad, mod, sinir, tekil) VALUES ('serit', $1, $2, $3) ON CONFLICT (ad) DO NOTHING`,
    [s.mod, s.sinir, s.tekil]);
  const var_ = new Set((await pool.query('SELECT ad FROM vitrin_listeleri')).rows.map((r) => r.ad));

  if (!var_.has('hakkimizda')) {
    const m = await pool.query(
      `SELECT id FROM projeler WHERE musteri = 'Maschio Gaspardo' AND etkinlik = 'Bursa Tarım' AND gorsel IS NOT NULL ORDER BY id LIMIT 1`);
    if (m.rows[0]) {
      const v = LISTELER.hakkimizda.varsayilan;
      await pool.query(`INSERT INTO vitrin_listeleri (ad, mod, sinir, tekil, sabit) VALUES ('hakkimizda', $1, $2, $3, $4) ON CONFLICT (ad) DO NOTHING`,
        [v.mod, v.sinir, v.tekil, [m.rows[0].id]]);
    }
  }

  if (!var_.has('musteriler')) {
    // Eski mantığın birebir aynısı: hero + şerit müşterileri elenir, normalleştirilmiş adla eşleşen en yeni iş seçilir
    const [isler, musteriler] = await Promise.all([
      pool.query(`SELECT musteri FROM (
                    SELECT DISTINCT ON (musteri) musteri, yil, olusturma, id FROM projeler
                    WHERE gorsel IS NOT NULL ORDER BY musteri, yil DESC NULLS LAST, olusturma DESC, id DESC) tekil
                  ORDER BY yil DESC NULLS LAST, olusturma DESC, id DESC LIMIT 18`),
      pool.query(`SELECT musteri AS ad, id, yil FROM (
                    SELECT DISTINCT ON (musteri) musteri, id, yil FROM projeler
                    WHERE gorsel IS NOT NULL ORDER BY musteri, yil DESC NULLS LAST, id DESC) tekil
                  ORDER BY yil DESC NULLS LAST, id DESC`),
    ]);
    const secilen = taninan.sec(musteriler.rows, taninan.ADLAR, isler.rows.map((r) => r.musteri), 8);
    if (secilen.length) {
      const v = LISTELER.musteriler.varsayilan;
      await pool.query(`INSERT INTO vitrin_listeleri (ad, mod, sinir, tekil, secili) VALUES ('musteriler', $1, $2, $3, $4) ON CONFLICT (ad) DO NOTHING`,
        [v.mod, v.sinir, v.tekil, secilen.map((r) => r.id)]);
    }
  }
}

// Kayıtlı açılış yuvaları. Satır yoksa, bozuksa ya da okunamazsa bütün yuvalar boş sayılır (site hazır fotoğraflarla çizilir).
async function yuvaOku() {
  try {
    const { rows } = await pool.query('SELECT deger FROM vitrin_ayarlari WHERE anahtar = $1', [YUVA_ANAHTARI]);
    const kayitli = (rows[0] && JSON.parse(rows[0].deger)) || {};
    return yuvaAyari((y) => [kayitli[y.k]?.id, kayitli[y.k]?.x]);
  } catch (err) {
    console.error('Açılış fotoğrafı yuvaları okunamadı:', err.message);
    return { yuvalar: {} };
  }
}

let sonTohum = 0; // eksik liste çözülemiyorsa her istekte değil, en çok dakikada bir denenir
async function oku() {
  const yuvaIs = yuvaOku();
  let rows = (await pool.query('SELECT ad, mod, sinir, secili, sabit, tekil FROM vitrin_listeleri')).rows;
  if (LISTE_ADLARI.some((ad) => !rows.some((r) => r.ad === ad)) && Date.now() - sonTohum > 60000) {
    sonTohum = Date.now();
    try {
      await tohumla();
      rows = (await pool.query('SELECT ad, mod, sinir, secili, sabit, tekil FROM vitrin_listeleri')).rows;
    } catch (err) { console.error('Vitrin varsayılanları yazılamadı:', err.message); }
  }
  const harita = Object.fromEntries(rows.map((r) => [r.ad, r]));
  const ayarlar = { hero: await yuvaIs };
  for (const ad of LISTE_ADLARI) {
    const v = LISTELER[ad].varsayilan;
    ayarlar[ad] = harita[ad] ? temizle(ad, harita[ad]) : { ...v, secili: [...v.secili], sabit: [...v.sabit] };
  }
  return ayarlar;
}

// Listeyi kaydeder (site anında güncellenir: sayfa her istekte okunur, ayrıca bellek önbelleği yok). Dönüş: temizlenmiş ayar
async function kaydet(ad, ham) {
  if (!Object.hasOwn(LISTELER, ad)) throw new Error('bilinmeyen liste: ' + ad);
  const a = temizle(ad, ham);
  if (LISTELER[ad].yuvali) {
    await pool.query(
      `INSERT INTO vitrin_ayarlari (anahtar, deger, guncelleme) VALUES ($1, $2, now())
       ON CONFLICT (anahtar) DO UPDATE SET deger = $2, guncelleme = now()`, [YUVA_ANAHTARI, JSON.stringify(a.yuvalar)]);
    return a;
  }
  await pool.query(
    `INSERT INTO vitrin_listeleri (ad, mod, sinir, secili, sabit, tekil, guncelleme) VALUES ($1, $2, $3, $4, $5, $6, now())
     ON CONFLICT (ad) DO UPDATE SET mod = $2, sinir = $3, secili = $4, sabit = $5, tekil = $6, guncelleme = now()`,
    [ad, a.mod, a.sinir, a.secili, a.sabit, a.tekil]);
  return a;
}

// Yuva formunun kayıttan önceki sıkı denetimi. Dönüş:
//   { bozuk: true }              formdan gelemeyecek gövde (odak alanı eksik, dizi / nesne, sayı olmayan, 0–100 dışı) → 400
//   { hatalar: { yuva_k: … } }   seçilen çalışma yok ya da fotoğrafsız (ör. bu arada silindi); boş nesne: kaydedilebilir
async function yuvaDenetle(govde) {
  const g = govde || {};
  const secilen = [];
  for (const y of YUVALAR) {
    const x = g['odak_' + y.k], id = g['yuva_' + y.k];
    if (typeof x !== 'string' || odak(x) === null) return { bozuk: true };
    if (id === undefined || id === '') continue; // boş yuva
    if (typeof id !== 'string' || !numara(id)) return { bozuk: true };
    secilen.push([y, numara(id)]);
  }
  const olan = new Set((await numaralarla(secilen.map(([, id]) => id))).map((r) => r.id));
  return { hatalar: Object.fromEntries(secilen.filter(([, id]) => !olan.has(id))
    .map(([y, id]) => ['yuva_' + y.k, `${y.kelime} yuvasındaki çalışma (No. ${id}) bulunamadı ya da fotoğrafı yok.`])) };
}

// ---------- Teklif türleri fotoğrafları (vitrin_ayarlari, anahtar: teklif_tur_fotolari) ----------

function teklifTurTemizle(ham) {
  const g = ham || {};
  const secili = {};
  for (const t of TEKLIF_TURLERI) {
    const id = numara(g['tur_' + t.k]);
    if (id) secili[t.k] = id;
  }
  return secili;
}

// Kayıtlı teklif türü fotoğrafları: { fuar: id, ... } (yalnız dolu yuvalar). Satır yoksa / bozuksa boş nesne.
async function teklifTurOku() {
  try {
    const { rows } = await pool.query('SELECT deger FROM vitrin_ayarlari WHERE anahtar = $1', [TEKLIF_TUR_ANAHTARI]);
    const kayitli = rows[0] ? JSON.parse(rows[0].deger) : null;
    if (!kayitli || typeof kayitli !== 'object' || Array.isArray(kayitli)) return {};
    const secili = {};
    for (const t of TEKLIF_TURLERI) {
      const id = numara(kayitli[t.k]);
      if (id) secili[t.k] = id;
    }
    return secili;
  } catch (err) {
    console.error('Teklif türü fotoğrafları okunamadı:', err.message);
    return {};
  }
}

async function teklifTurKaydet(ham) {
  const secili = teklifTurTemizle(ham);
  await pool.query(
    `INSERT INTO vitrin_ayarlari (anahtar, deger, guncelleme) VALUES ($1, $2, now())
     ON CONFLICT (anahtar) DO UPDATE SET deger = $2, guncelleme = now()`,
    [TEKLIF_TUR_ANAHTARI, JSON.stringify(secili)]);
  return secili;
}

// Teklif türleri formunun kayıttan önceki sıkı denetimi (hero yuvaDenetle ile aynı kalıp).
async function teklifTurDenetle(govde) {
  const g = govde || {};
  // Form boş yuvaya alan göndermez; işaretçi tür listesini taşır (eksik / eski / bozuk işaretçi ayara dokunmaz)
  if (g.teklif_turleri !== TEKLIF_TURLERI.map((t) => t.k).join(',')) return { bozuk: true };
  const secilen = [];
  for (const t of TEKLIF_TURLERI) {
    const id = g['tur_' + t.k];
    if (id === undefined || id === '') continue; // boş yuva (varsayılana düşer)
    if (typeof id !== 'string' || !numara(id)) return { bozuk: true };
    secilen.push([t, numara(id)]);
  }
  const olan = new Set((await numaralarla(secilen.map(([, id]) => id))).map((r) => r.id));
  return { hatalar: Object.fromEntries(secilen.filter(([, id]) => !olan.has(id))
    .map(([t, id]) => ['tur_' + t.k, `${t.ad} türündeki çalışma (No. ${id}) bulunamadı ya da fotoğrafı yok.`])) };
}

// ---------- Seçim ----------

const SECIM = `id, musteri, etkinlik, sehir, yil, olusturma, ${SURUM}`;

// Verilen numaralara ait fotoğraflı çalışmalar, numaraların sırasıyla. Silinmiş / fotoğrafsız olanlar sessizce düşer.
async function numaralarla(idler) {
  if (!idler.length) return [];
  const { rows } = await pool.query(`SELECT ${SECIM} FROM projeler WHERE id = ANY($1::int[]) AND gorsel IS NOT NULL`, [idler]);
  const harita = new Map(rows.map((r) => [r.id, r]));
  return idler.map((i) => harita.get(i)).filter(Boolean);
}

// Otomatik modlar için aday havuzu: bütün fotoğraflı çalışmalar, modun sırasıyla. Müşteri başına teke indirme (tekil)
// burada değil sec() içinde, dışlananlar elendikten SONRA yapılır.
async function havuz(mod) {
  const sira = mod === 'eski' ? 'yil ASC NULLS LAST, olusturma ASC, id ASC' : 'yil DESC NULLS LAST, olusturma DESC, id DESC';
  return (await pool.query(`SELECT ${SECIM} FROM projeler WHERE gorsel IS NOT NULL AND musteri <> '' ORDER BY ${sira}`)).rows;
}

// Aynı istek içinde eşdeğer havuz sorgularını paylaşır ('yeni' ve 'rastgele' aynı SQL'i üretir).
const havuzAnahtari = (mod) => (mod === 'eski' ? 'eski' : 'yeni');
async function havuzAl(mod, havuzlar) {
  const anahtar = havuzAnahtari(mod);
  if (havuzlar && havuzlar.has(anahtar)) return havuzlar.get(anahtar);
  const satirlar = await havuz(mod);
  if (havuzlar) havuzlar.set(anahtar, satirlar);
  return satirlar;
}

function karistir(dizi) { // Fisher–Yates
  const a = dizi.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Sıralama için: yıl (boş en sonda), eklenme, numara
function karsilastir(mod) {
  const yon = mod === 'eski' ? 1 : -1;
  return (a, b) => {
    const ya = a.yil == null ? null : a.yil, yb = b.yil == null ? null : b.yil;
    if (ya !== yb) {
      if (ya == null) return 1;
      if (yb == null) return -1;
      return (ya - yb) * yon;
    }
    const ta = new Date(a.olusturma).getTime(), tb = new Date(b.olusturma).getTime();
    if (ta !== tb) return (ta - tb) * yon;
    return (a.id - b.id) * yon;
  };
}

// Bir listenin gösterilecek çalışmaları. haric: { idler: Set, musteriler: Set } — yalnız OTOMATİK modlarda elenir
// (elle seçimde yönetici ne seçtiyse o görünür). Dönüş: [{ id, musteri, etkinlik, sehir, yil, olusturma, v }]
// numaralar (isteğe bağlı): onYukle'nin önceden okuduğu { id → çalışma } haritası; verilirse numaralı çalışmalar için sorgu atılmaz.
async function sec(ayar, haric = {}, havuzlar = null, numaralar = null) {
  const numarali = async (idler) => (numaralar ? idler.map((i) => numaralar.get(i)).filter(Boolean) : numaralarla(idler));
  if (ayar.mod === 'elle') return (await numarali(ayar.secili)).slice(0, ayar.sinir);

  const sabitler = (await numarali(ayar.sabit)).slice(0, ayar.sinir);
  const sabitId = new Set(sabitler.map((r) => r.id));
  const sabitMusteri = new Set(sabitler.map((r) => r.musteri));
  const hId = haric.idler || new Set(), hMusteri = haric.musteriler || new Set();
  // tekil: müşterinin elenmeyen ilk işi (eskiden yeniye modunda EN ESKİ, diğerlerinde en yeni)
  const goruldu = new Set(sabitMusteri);
  const aday = (await havuzAl(ayar.mod, havuzlar)).filter((r) => {
    if (sabitId.has(r.id) || hId.has(r.id) || hMusteri.has(r.musteri)) return false;
    if (!ayar.tekil) return true;
    if (goruldu.has(r.musteri)) return false;
    goruldu.add(r.musteri);
    return true;
  });
  const kalan = Math.max(0, ayar.sinir - sabitler.length);
  if (ayar.mod === 'rastgele') return karistir([...sabitler, ...karistir(aday).slice(0, kalan)]);
  return [...sabitler, ...aday.slice(0, kalan)].sort(karsilastir(ayar.mod));
}

const haricOlustur = (...listeler) => ({
  idler: new Set(listeler.flat().map((r) => r.id)),
  musteriler: new Set(listeler.flat().map((r) => r.musteri)),
});

// Açılışın dolu yuvaları, yuva sırasıyla: [{ yuva, x, id, musteri, etkinlik, sehir, yil, olusturma, v }]. Silinmiş /
// fotoğrafsız çalışmanın yuvası boş sayılır (listede yer almaz).
const yuvaNumaralari = (ayar) => Object.values(ayar.yuvalar).map((s) => s.id);
async function acilisSec(ayar, numaralar = null) {
  const harita = numaralar || new Map((await numaralarla(yuvaNumaralari(ayar))).map((r) => [r.id, r]));
  return YUVALAR.map((y) => {
    const s = ayar.yuvalar[y.k];
    const r = s && harita.get(s.id);
    return r ? { ...r, yuva: y.k, x: s.x } : null;
  }).filter(Boolean);
}

// Yönetimin film şeridi: her zaman 5 kare (dolu yuvada çalışma, boşta hazır fotoğraf). dolu: acilisSec() sonucu
const acilisKareleri = (dolu) => YUVALAR.map((y) => {
  const p = dolu.find((r) => r.yuva === y.k);
  return {
    sahne: y.k, id: p ? p.id : '', v: p && p.v != null ? String(p.v) : '',
    musteri: `${y.kelime} · ${p ? p.musteri : 'hazır'}`,
    alt: p ? [p.sehir, p.yil].filter(Boolean).join(' · ') : 'Hazır fotoğraf',
    gorsel: p ? gorselUrl(p, true) : `/img/hero/${y.dosya}.webp`,
  };
});

// Listelerin ihtiyaç duyduğu bağımsız sorgular önceden ve paralel: bütün numaralı (açılış yuvası / elle seçili / sabit) çalışmalar tek
// sorguda, gereken aday havuzları aynı anda. Dönüş: { id → çalışma } (yalnız fotoğraflılar); havuzlar haritası doldurulur.
async function onYukle(ayarlar, havuzlar, ekIdler = []) {
  const idler = [...new Set([...ekIdler, ...ayarlar.flatMap((a) => (a.mod === 'elle' ? a.secili : a.sabit))])];
  const gerekli = new Map();
  for (const a of ayarlar) {
    if (a.mod === 'elle') continue;
    const k = havuzAnahtari(a.mod);
    if (!havuzlar.has(k) && !gerekli.has(k)) gerekli.set(k, a);
  }
  const [numarali] = await Promise.all([
    numaralarla(idler),
    ...[...gerekli].map(([k, a]) => havuz(a.mod).then((satirlar) => havuzlar.set(k, satirlar))),
  ]);
  return new Map(numarali.map((r) => [r.id, r]));
}

// Ana sayfa: açılış yuvaları ve iki liste. Şerit yalnız açılışta görünen çalışmaları (aynı müşterinin diğer işleri kalır),
// müşteri listesi açılışın ve şeridin müşterilerini otomatik modlarda yinelemez.
// Seçimler sırayla (her biri öncekini dışlar) ama veritabanı sorguları önceden ve paralel yapılır (onYukle): üç ardışık tur yerine bir tur.
async function ucListe(ayar, havuzlar = new Map()) {
  const numaralar = await onYukle([ayar.serit, ayar.musteriler], havuzlar, yuvaNumaralari(ayar.hero));
  const hero = await acilisSec(ayar.hero, numaralar);
  const serit = await sec(ayar.serit, { idler: haricOlustur(hero).idler }, havuzlar, numaralar);
  const musteriler = await sec(ayar.musteriler, haricOlustur(hero, serit), havuzlar, numaralar);
  return { hero, serit, musteriler };
}

// Ana sayfanın üç bölümü (hero: yalnız dolu yuvalar). ayarlar verilmezse kayıtlı ayarlar okunur; yönetim önizlemesi kaydedilmemiş ayarı verir
// (oku() sonucunun üstüne temizle(ad, govde) yazılmış hâli). Site çağrısı parametresizdir.
async function anasayfa(ayarlar) {
  const { hero, serit, musteriler } = await ucListe(ayarlar || await oku());
  return {
    hero, serit,
    // anasayfa.ejs: { ad, id, yil, v }
    musteriler: musteriler.map((r) => ({ ad: r.musteri, id: r.id, yil: r.yil, v: r.v })),
  };
}

// Yalnız açılışta seçilen fotoğraflar (ör. yönetim panosu: şerit ve müşteri listesi hesaplanmaz)
async function hero(ayarlar) {
  const ayar = ayarlar || await oku();
  return acilisSec(ayar.hero);
}

// Yönetim önizlemesi: bir listenin şu an sitede görünecek (kaydedilmiş ayara göre) çalışmaları
async function onizleme(ad, ayar) {
  if (ad === 'hakkimizda') return sec(ayar.hakkimizda);
  if (ad === 'hero') return acilisSec(ayar.hero);
  return (await ucListe(ayar))[ad];
}

// Hakkımızda gösterisi karesi: şablonun beklediği { id, v, musteri, alt }. Künyenin ikinci satırı: etkinlik adı şehirle aynıysa yinelenmez.
const gosteriKaresi = (k) => ({
  id: k.id, v: k.v, musteri: k.musteri,
  alt: [k.etkinlik && k.etkinlik !== k.sehir ? k.etkinlik : k.sehir, k.yil].filter(Boolean).join(' · '),
});

// Hakkımızda gösterisi. ayarlar: anasayfa() ile aynı (verilmezse kayıtlı ayar).
async function hakkimizda(ayarlar) {
  const ayar = ayarlar || await oku();
  return (await sec(ayar.hakkimizda)).map(gosteriKaresi);
}

// Hangi çalışma sitede nerede görünüyor (yönetimdeki "Sitede: Açılış · Şerit" rozetleri). Dönüş: Map<id, ['Açılış', ...]>
// (kisa adlar, LISTELER sırasıyla). Karışık modda seçim her açılışta değiştiği için yalnız her zaman gösterilenler sayılır.
async function sitedekiler(ayarlar) {
  const ayar = ayarlar || await oku();
  const havuzlar = new Map();
  const { hero: heroListe, serit, musteriler } = await ucListe(ayar, havuzlar);
  const hakkimizdaListe = await sec(ayar.hakkimizda, {}, havuzlar);
  const sonuc = { hero: heroListe, serit, musteriler, hakkimizda: hakkimizdaListe };
  const harita = new Map();
  for (const ad of ADLAR) {
    const idler = ayar[ad].mod === 'rastgele'
      ? (await numaralarla(ayar[ad].sabit)).slice(0, ayar[ad].sinir).map((r) => r.id)
      : sonuc[ad].map((r) => r.id);
    for (const id of idler) {
      if (!harita.has(id)) harita.set(id, []);
      if (!harita.get(id).includes(LISTELER[ad].kisa)) harita.get(id).push(LISTELER[ad].kisa);
    }
  }
  return harita;
}

// Seçici için çalışma araması: başlık (müşteri / etkinlik), şehir, yıl. Yalnız fotoğraflı çalışmalar (fotoğrafsız zaten gösterilmez).
async function ara(q, { sinir = 24 } = {}) {
  const m = String(q || '').trim().slice(0, 80);
  const degerler = [];
  let where = 'WHERE gorsel IS NOT NULL';
  if (m) {
    degerler.push(`%${m.replace(/[\\%_]/g, '\\$&')}%`);
    where += ` AND (musteri ILIKE $1 OR etkinlik ILIKE $1 OR sehir ILIKE $1 OR yil::text ILIKE $1)`;
  }
  const { rows } = await pool.query(
    `SELECT id, musteri, etkinlik, sehir, yil, ${SURUM} FROM projeler ${where}
     ORDER BY yil DESC NULLS LAST, id DESC LIMIT ${Math.min(Math.max(sinir | 0, 1), 60)}`, degerler);
  return rows;
}

// Seçili numaraların ekranda gösterilecek özeti (silinmiş proje: yok sayılır, ayrıca sayılır)
async function ozet(idler) {
  const rows = await numaralarla(idler);
  return { satirlar: rows, dusen: idler.length - rows.length };
}

module.exports = {
  MODLAR, MOD_ACIKLAMA, LISTELER, ADLAR, SINIR_ENAZ, SINIR_ENCOK, SECIM_ENCOK,
  YUVALAR, ILK_YUVA, YUVA_ANAHTARI, yuvaDenetle, acilisKareleri,
  TEKLIF_TURLERI, TEKLIF_TUR_ANAHTARI, TEKLIF_TUR_BASLIK, teklifTurTemizle, teklifTurOku, teklifTurKaydet, teklifTurDenetle,
  temizle, tohumla, oku, kaydet, sec, ucListe, anasayfa, hero, hakkimizda, gosteriKaresi, sitedekiler, onizleme, ara, ozet, numaralarla, karsilastir,
};
