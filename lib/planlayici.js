// 3D Truss Planlayıcı: ayarlar (yönetimden), plan kaydı, teklife bağlama, kalıba uyan çalışmalar.
// Hesap ve 2D çizim public/js/planla-hesap.js'te (tarayıcıyla ortak); burada yalnız veritabanı işleri ve doğrulama var.
const crypto = require('crypto');
const sharp = require('sharp');
const pool = require('../db/pool');
const H = require('../public/js/planla-hesap.js');
const gorselOnbellek = require('./gorsel-onbellek');

const PLAN_OMRU_GUN = 2;                  // teklife bağlanmayan plan bu kadar gün sonra silinir
const GORSEL_EN_COK = 200 * 1024;          // tarayıcıdan kabul edilen PNG en çok 200 KB
const GORSEL_SAKLAMA_EN_COK = 60 * 1024;   // yeniden kodlandıktan sonra saklanan görüntü en çok 60 KB
// Girişsiz (teklife bağlanmamış) planlar için genel tavan: hız sınırı IP başınadır, çok sayıda adresten gelen kayıt da
// veritabanını dolduramasın. Aşılınca en eskiler gider. Testler bu nesneyi geçici olarak küçültür.
const SINIRLAR = {
  planSayisi: 2000,                        // en çok bu kadar bağlanmamış plan satırı
  gorselToplamBayt: 20 * 1024 * 1024,      // bağlanmamış planların görüntüleri toplamda en çok 20 MB
};
const PNG_IMZA = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// ---- Ayarlar ----
// Her sayfada okunur (menü bağlantılarını gizlemek için); 10 sn bellekte tutulur, kaydedince hemen tazelenir.
let onbellek = null;
let onbellekZaman = 0;
const SURE_MS = 10 * 1000;

// ---- Kalıplar (yönetimde görünürlük ve sıra; tanımları H.KALIPLAR) ----
// Sitedeki ve yönetimdeki kalıp listesinin TEK kaynağı: kayıttaki [{ kod, acik }] sırası + H.KALIPLAR. Bilinmeyen / yinelenen kod
// atılır; kayıtta olmayan (koda yeni eklenmiş) kalıp sona açık olarak eklenir, böylece site ile yönetim hiç ayrışmaz.
// Hiçbiri açık değilse (bozuk kayıt) hepsi açık sayılır: planlayıcı açıkken kalıpsız sayfa olmaz.
function kalipListesi(kayit) {
  const gorulen = new Set();
  const liste = [];
  for (const k of Array.isArray(kayit) ? kayit : []) {
    if (!k || typeof k !== 'object' || typeof k.kod !== 'string') continue;
    if (!Object.hasOwn(H.KALIPLAR, k.kod) || gorulen.has(k.kod)) continue;
    gorulen.add(k.kod);
    liste.push({ kod: k.kod, acik: k.acik !== false });
  }
  for (const kod of Object.keys(H.KALIPLAR)) if (!gorulen.has(kod)) liste.push({ kod, acik: true });
  if (!liste.some((k) => k.acik)) liste.forEach((k) => { k.acik = true; });
  return liste.map((k) => ({ ...k, ad: H.KALIPLAR[k.kod].ad, kisa: H.KALIPLAR[k.kod].kisa }));
}
// Sitede görünen kalıp kodları, sitedeki sırayla
function acikKaliplar(a) {
  return (a.kaliplar || kalipListesi([])).filter((k) => k.acik).map((k) => k.kod);
}
// İstenen kalıp sitede açıksa o; değilse varsayılan (kale) açıksa o, yoksa ilk açık kalıp
function kalipSecAcik(a, k) {
  const acik = acikKaliplar(a);
  if (typeof k === 'string' && acik.includes(k)) return k;
  const v = H.kalipSec('');
  return acik.includes(v) ? v : acik[0];
}

function satiriCevir(r) {
  const sayi = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
  return {
    acik: r.acik,
    profiller: Array.isArray(r.profiller) ? r.profiller : [],
    boylar: H.boylariDuzenle(r.boylar),
    stok: sayi(r.stok_metretul),
    metretulFiyat: sayi(r.metretul_fiyat),
    kurulumUcreti: sayi(r.kurulum_ucreti),
    paraNotu: r.para_notu || '',
    kaliplar: kalipListesi(r.kaliplar),
    varsayilan: r.varsayilan,
    guncelleme: r.guncelleme,
  };
}

// Tablo henüz yoksa (göç çalışmadıysa) planlayıcı kapalı sayılır; site çalışmaya devam eder
async function ayarlar({ taze = false } = {}) {
  if (!taze && onbellek && Date.now() - onbellekZaman < SURE_MS) return onbellek;
  try {
    const { rows } = await pool.query('SELECT * FROM planlayici_ayarlar WHERE id = 1');
    onbellek = rows[0] ? satiriCevir(rows[0]) : { acik: false, profiller: [], boylar: [], stok: null, metretulFiyat: null, kurulumUcreti: null, paraNotu: '', kaliplar: kalipListesi([]), varsayilan: true };
  } catch (err) {
    if (err.code !== '42P01') throw err; // 42P01: tablo yok
    onbellek = { acik: false, profiller: [], boylar: [], stok: null, metretulFiyat: null, kurulumUcreti: null, paraNotu: '', kaliplar: kalipListesi([]), varsayilan: true };
  }
  onbellekZaman = Date.now();
  return onbellek;
}
function onbellegiTemizle() { onbellek = null; }

// Yönetim formundan gelen düz metin alanları doğrular. Dönüş: { hatalar, deger } (deger veritabanına yazılacak hâl)
// Alanlar: acik (on), profil_ad[] / profil_kesit[] (satır satır), boylar ("3; 2,5; 2"), stok, metretul_fiyat, kurulum_ucreti, para_notu
function ayarDogrula(govde) {
  const g = govde || {};
  const dizi = (v) => (Array.isArray(v) ? v : v === undefined ? [] : [v]).map((x) => (typeof x === 'string' ? x.trim() : ''));
  const hatalar = {};
  const profiller = [];
  const adlar = dizi(g.profil_ad), kesitler = dizi(g.profil_kesit);
  for (let i = 0; i < Math.max(adlar.length, kesitler.length) && i < 20; i++) {
    const ad = (adlar[i] || '').slice(0, 60);
    const ks = kesitler[i] || '';
    if (!ad && !ks) continue;
    const kn = H.sayiOku(ks);
    if (!ad) { hatalar.profiller = `${i + 1}. satırda profil adı boş.`; continue; }
    if (!(kn >= 15 && kn <= 100)) { hatalar.profiller = `“${ad}” için kesit 15–100 cm arasında bir sayı olmalı.`; continue; }
    profiller.push({ ad, kesit: kn });
  }
  const boyMetni = typeof g.boylar === 'string' ? g.boylar : '';
  const parcalar = boyMetni.split(/[;\s]+/).filter(Boolean);
  // Boy 0,1 m (10 cm) ile 12 m arası; daha kısası parça sayılmaz (H.boylariDuzenle de 10 cm altını atar)
  const bozuk = parcalar.filter((p) => !(H.sayiOku(p) >= 0.1 && H.sayiOku(p) <= 12));
  if (bozuk.length) hatalar.boylar = `Anlaşılamayan boy: ${bozuk.slice(0, 3).join(', ')}. Boyları metre olarak (0,1–12 m), noktalı virgülle ayırın (ör. 3; 2,5; 2).`;
  const boylar = H.boylariDuzenle(parcalar);

  // Boş bırakılabilen sayı alanı: '' → null; geçersizse hata
  // (H.sayiOku 8 tam basamağa kadar okur; buradaki üst sınırların hepsi bunun içinde)
  function sayiAlan(ad, enCok, yazi) {
    // Nokta yalnız tam binlik biçimindeyse (1.250 / 12.500 / 1.250.000, isteğe bağlı ,kuruş) ayırıcıdır ve atılır; başka her yerde
    // ondalık sayılır (12.5 → 12,5). Baştaki 0 binlik sayılmaz: 0.500 yarım, 500 değil.
    let v = typeof g[ad] === 'string' ? g[ad].trim().replace(/\s/g, '') : '';
    if (/^[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(v)) v = v.replace(/\./g, '');
    if (!v) return null;
    const n = H.sayiOku(v);
    if (!(n >= 0 && n <= enCok)) { hatalar[ad] = `${yazi} 0 ile ${enCok.toLocaleString('tr-TR')} arasında bir sayı olmalı (ya da boş).`; return null; }
    return n;
  }
  // Kalıplar: kalip_kod[] (formdaki satır sırası), kalip_sira[] (aynı sırada 1–n), kalip_acik[] (işaretli kodlar).
  // Formda kalıp alanı hiç yoksa (eski istemci / betik) kalıp ayarı değişmez (deger.kaliplar undefined).
  let kaliplar;
  const kodlar = dizi(g.kalip_kod);
  if (kodlar.length) {
    const siralar = dizi(g.kalip_sira), aciklar = new Set(dizi(g.kalip_acik));
    const gorulen = new Set();
    const satirlar = [];
    kodlar.slice(0, 20).forEach((kod, i) => {
      if (!Object.hasOwn(H.KALIPLAR, kod) || gorulen.has(kod)) return;
      gorulen.add(kod);
      const s = siralar[i] === undefined || siralar[i] === '' ? i + 1 : Number(siralar[i]);
      if (!Number.isInteger(s) || s < 1 || s > 99) hatalar.kaliplar = `“${H.KALIPLAR[kod].ad}” için sıra 1–99 arasında bir tam sayı olmalı.`;
      satirlar.push({ kod, acik: aciklar.has(kod), sira: Number.isInteger(s) ? s : i + 1, i });
    });
    satirlar.sort((x, y) => x.sira - y.sira || x.i - y.i);
    kaliplar = satirlar.map(({ kod, acik }) => ({ kod, acik }));
    if (!kaliplar.some((k) => k.acik)) hatalar.kaliplar = 'En az bir kalıp sitede açık kalmalı.';
  }
  const deger = {
    kaliplar,
    acik: g.acik === 'on',
    profiller,
    boylar,
    stok: sayiAlan('stok', 1000000, 'Stok'),
    metretulFiyat: sayiAlan('metretul_fiyat', 1000000, 'Metretül fiyatı'),
    kurulumUcreti: sayiAlan('kurulum_ucreti', 10000000, 'Kurulum ücreti'),
    paraNotu: (typeof g.para_notu === 'string' ? g.para_notu.trim() : '').slice(0, 200),
  };
  return { hatalar, deger };
}

// d.kaliplar verilmezse kalıp ayarı olduğu gibi kalır
async function ayarKaydet(d) {
  const kaliplar = Array.isArray(d.kaliplar) ? JSON.stringify(d.kaliplar.map((k) => ({ kod: k.kod, acik: k.acik !== false }))) : null;
  await pool.query(
    `UPDATE planlayici_ayarlar SET acik = $1, profiller = $2, boylar = $3, stok_metretul = $4, metretul_fiyat = $5,
       kurulum_ucreti = $6, para_notu = $7, kaliplar = coalesce($8::jsonb, kaliplar), varsayilan = false, guncelleme = now() WHERE id = 1`,
    [d.acik, JSON.stringify(d.profiller), JSON.stringify(d.boylar), d.stok, d.metretulFiyat, d.kurulumUcreti, d.paraNotu, kaliplar]);
  onbellegiTemizle();
}

// Ziyaretçiye gösterilecek profil listesi; yönetimde boşsa tek seçenek "Standart truss" (kesit 30 cm varsayılır, çizim için)
function profilListesi(a) {
  return a.profiller.length ? a.profiller : [{ ad: 'Standart truss', kesit: 30 }];
}

// ---- Plan ----
function gunOku(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 1 ? Math.min(60, Math.round(n)) : null;
}

// Tarayıcıdan gelen girdiden planı SUNUCUDA yeniden hesaplar (tarayıcının hesabına güvenilmez).
// Sitede kapalı kalıp istenirse varsayılan açık kalıba düşer; yönetim önizlemesi (hepsi: true) her kalıbı çizer.
function planHesapla(girdi, a, { hepsi = false } = {}) {
  const g = girdi || {};
  const istenen = typeof g.kalip === 'string' ? g.kalip : '';
  const kalip = hepsi ? H.kalipSec(istenen) : kalipSecAcik(a, istenen);
  const profiller = profilListesi(a);
  const pi = Number.isInteger(Number(g.profil)) ? Number(g.profil) : 0;
  const profil = profiller[pi >= 0 && pi < profiller.length ? pi : 0];
  const olc = { cap: String(g.cap ?? ''), en: String(g.en ?? ''), boy: String(g.boy ?? ''), yukseklik: String(g.yukseklik ?? '') };
  const h = H.hesapla(kalip, olc, a, {
    orta: g.orta === true || g.orta === 'on' || g.orta === '1', gun: g.gun, tip: typeof g.tip === 'string' ? g.tip : '',
  });
  const gun = h.fiyat ? h.fiyat.gun : gunOku(g.gun);
  return { h, profil, gun };
}

// Kaydedilen veri: ekranda gösterilecek her şey (yapı/geometri hariç; o kalıp + ölçüden yeniden üretilir)
function planVerisi(h, profil, gun) {
  return {
    kalip: h.kalip, kalipAdi: h.kalipAdi, olculer: h.olculer, orta: h.orta,
    ...(h.tip ? { tip: h.tip, dilim: h.dilim } : {}), // yalnız daire: yapı tipi ve halkadaki yay sayısı
    profil: { ad: profil.ad, kesit: profil.kesit },
    metretul: h.metretul, metretulTam: h.metretulTam,
    parcalar: h.parcalar, parcaSayisi: h.parcaSayisi, boyTanimsiz: h.boyTanimsiz, ekYeri: h.ekYeri,
    koseBlok: h.koseBlok, ayakPlakasi: h.ayakPlakasi, kule: h.kule,
    gun: gun != null ? gun : (h.fiyat ? h.fiyat.gun : null),
    ozet: H.ozet(h),
  };
}

// data:image/png;base64,... → Buffer (geçerli küçük PNG değilse null).
// [inceleme] Boyut da denetlenir (IHDR): tarayıcı 480×320 üretir; daha büyüğü kabul edilmez (depolamayı şişirmesin).
const GORSEL_EN = 480, GORSEL_BOY = 320;
function pngCoz(v) {
  if (typeof v !== 'string' || !v.startsWith('data:image/png;base64,')) return null;
  const b = Buffer.from(v.slice(22), 'base64');
  if (b.length < 64 || b.length > GORSEL_EN_COK || !b.subarray(0, 8).equals(PNG_IMZA)) return null;
  if (b.toString('latin1', 12, 16) !== 'IHDR') return null;
  const en = b.readUInt32BE(16), boy = b.readUInt32BE(20);
  if (!en || !boy || en > GORSEL_EN || boy > GORSEL_BOY) return null;
  return b;
}

// Gelen görüntü olduğu gibi SAKLANMAZ: sharp ile çözülüp küçük bir PNG olarak yeniden kodlanır. Böylece dosyanın
// sonuna eklenmiş / içine gizlenmiş baytlar atılır; resim olmayan veri hiç yazılmaz. Büyük kalırsa renk sayısı azaltılır,
// yine sığmazsa plan görüntüsüz kaydedilir (2D çizim her zaman vardır). Dönüş: Buffer ya da null.
async function gorselHazirla(v) {
  const ham = pngCoz(v);
  if (!ham) return null;
  try {
    for (const renk of [256, 64]) {
      const cikti = await sharp(ham, { limitInputPixels: GORSEL_EN * GORSEL_BOY })
        .png({ palette: true, colours: renk, compressionLevel: 9, effort: 7 }).toBuffer();
      if (cikti.length <= GORSEL_SAKLAMA_EN_COK) return cikti;
    }
  } catch { /* çözülemeyen veri: görüntü yok */ }
  return null;
}

// Teklife bağlanmamış planların süresini ve genel tavanlarını uygular (seyrek: planKaydet'te en çok 10 dakikada bir ya da 25 kayıtta
// bir; ayrıca günlük zamanlanmış temizlikte, lib/temizlik.js).
// Dönüş: silinen plan sayısı
async function eskiPlanlariTemizle() {
  const sure = await pool.query(
    `DELETE FROM planlayici_planlar WHERE teklif_id IS NULL AND olusturma < now() - interval '${PLAN_OMRU_GUN} days'`);
  const fazla = await pool.query(
    `DELETE FROM planlayici_planlar WHERE teklif_id IS NULL AND id IN (
       SELECT id FROM planlayici_planlar WHERE teklif_id IS NULL ORDER BY olusturma DESC, id DESC OFFSET $1)`,
    [SINIRLAR.planSayisi]);
  // Görüntü bütçesi: yeniden eskiye toplanır; bütçeyi aşan eski planların yalnız görüntüsü silinir
  const butce = await pool.query(
    `UPDATE planlayici_planlar SET gorsel = NULL WHERE teklif_id IS NULL AND id IN (
       SELECT id FROM (
         SELECT id, sum(octet_length(gorsel)) OVER (ORDER BY olusturma DESC, id DESC) AS toplam
         FROM planlayici_planlar WHERE teklif_id IS NULL AND gorsel IS NOT NULL) t
       WHERE toplam > $1)`,
    [SINIRLAR.gorselToplamBayt]);
  if (sure.rowCount || fazla.rowCount || butce.rowCount) gorselOnbellek.grupSil('p');
  return sure.rowCount + fazla.rowCount;
}

// Plan temizliği her kayıtta değil seyrek çalışır (lib/olay.js temizlikGerekirse gibi): son temizlikten bu yana 10 dakika geçtiyse ya da
// 25 kayıt biriktiyse. Beklenmez, hatası kaydı bozmaz. Tavan aşımı en çok 25 kayıt sürer (genel tavan 2000 satır).
const PLAN_TEMIZLIK_ARALIK_MS = 10 * 60 * 1000;
const PLAN_TEMIZLIK_KAYIT = 25;
let sonPlanTemizligi = 0;
let temizliksizKayit = 0;
function planTemizligiGerekirse(simdi = Date.now()) {
  temizliksizKayit++;
  if (simdi - sonPlanTemizligi < PLAN_TEMIZLIK_ARALIK_MS && temizliksizKayit < PLAN_TEMIZLIK_KAYIT) return false;
  sonPlanTemizligi = simdi;
  temizliksizKayit = 0;
  eskiPlanlariTemizle().catch((err) => console.error('Eski planlar silinemedi:', err.message));
  return true;
}

// Planı kaydeder; { id, metretulTam } döner. Süre ve tavan temizliği seyrek (planTemizligiGerekirse).
async function planKaydet(girdi) {
  const a = await ayarlar();
  const { h, profil, gun } = planHesapla(girdi, a);
  const id = crypto.randomBytes(8).toString('base64url').replace(/[-_]/g, '').slice(0, 10).padEnd(10, 'x');
  const gorsel = await gorselHazirla(girdi && girdi.gorsel);
  const veri = planVerisi(h, profil, gun);
  await pool.query('INSERT INTO planlayici_planlar (id, kalip, veri, gorsel) VALUES ($1, $2, $3, $4)',
    [id, h.kalip, JSON.stringify(veri), gorsel]);
  planTemizligiGerekirse();
  return { id, metretulTam: veri.metretulTam };
}

const ID_DESENI = /^[A-Za-z0-9]{10}$/;

// Plan ve 2D çizimi (svg) ya da null. Çizim kaydedilen kalıp + ölçülerden yeniden üretilir.
async function planGetir(id) {
  if (typeof id !== 'string' || !ID_DESENI.test(id)) return null;
  let rows;
  try {
    ({ rows } = await pool.query('SELECT id, veri, gorsel IS NOT NULL AS gorsel_var, teklif_id, olusturma FROM planlayici_planlar WHERE id = $1', [id]));
  } catch (err) { if (err.code === '42P01') return null; throw err; }
  if (!rows[0]) return null;
  return planNesnesi(rows[0]);
}

function planNesnesi(r) {
  const v = r.veri;
  // Düz parça yoksa (yalnız halka) boy listesi yine de doludur: yay boyları geçilir, ek çizgisi kaybolmaz.
  // Boy listesi gerçekten boşsa (boyTanimsiz) boş geçilir.
  const duz = (v.parcalar || []).filter((p) => !p.yay).map((p) => p.boy);
  const boylar = duz.length || v.boyTanimsiz ? duz : (v.parcalar || []).map((p) => p.boy);
  const h = H.hesapla(v.kalip, v.olculer, { boylar },
    { orta: v.orta, tip: v.tip, dilim: v.dilim });
  // Parça çizgileri kayıttaki boylarla çizilsin diye parça listesinden yeniden bölünür (aynı sonuç)
  return { id: r.id, ...v, gorselVar: r.gorsel_var, teklifId: r.teklif_id, olusturma: r.olusturma,
    svg: H.svgCiz(h, { kesit: (v.profil && v.profil.kesit || 30) / 100, genislik: 480, yukseklik: 320, kenar: 40 }) };
}

// Görüntü baytları ortak görsel önbelleğinden (LRU + tek uçuş) gelir; temizlik silince 'p' grubu atılır
async function planGorseli(id) {
  if (typeof id !== 'string' || !ID_DESENI.test(id)) return null;
  const kayit = await gorselOnbellek.getir('p' + id, false, async () => {
    const { rows } = await pool.query('SELECT gorsel FROM planlayici_planlar WHERE id = $1', [id]);
    return rows[0] && rows[0].gorsel ? { tur: 'image/png', veri: rows[0].gorsel } : null;
  });
  return kayit ? kayit.veri : null;
}

// Teklif kaydedilince formdaki plan kimliği teklife bağlanır (routes/site.js POST /teklif çağırır).
// Hatalı / bilinmeyen / başka teklife bağlı plan sessizce yok sayılır; teklif akışı hiç etkilenmez.
async function teklifeBagla(teklifId, planId) {
  const id = Array.isArray(planId) ? planId[0] : planId;
  if (!Number.isInteger(teklifId) || typeof id !== 'string' || !ID_DESENI.test(id)) return false;
  const { rowCount } = await pool.query('UPDATE planlayici_planlar SET teklif_id = $1 WHERE id = $2 AND teklif_id IS NULL', [teklifId, id]);
  return rowCount > 0;
}

// Yönetimde teklif ayrıntısı için: teklife bağlı plan ya da null
async function teklifPlani(teklifId) {
  let rows;
  try {
    ({ rows } = await pool.query(
      'SELECT id, veri, gorsel IS NOT NULL AS gorsel_var, teklif_id, olusturma FROM planlayici_planlar WHERE teklif_id = $1 ORDER BY olusturma DESC LIMIT 1', [teklifId]));
  } catch (err) { if (err.code === '42P01') return null; throw err; }
  return rows[0] ? planNesnesi(rows[0]) : null;
}

// ---- Kalıba uyan gerçek çalışmalar ----
// Yalnız veritabanındaki tür / ad / açıklamada açık karşılığı olan işler. Eşleşme yoksa boş liste (bölüm gizlenir).
// Çerçeve kalıbı "fuar standı" demektir → tür = fuar. Diğerleri yalnız ad/açıklamada geçen anahtar kelimeyle.
const ESLESME = {
  cerceve: { tur: 'fuar' },
  sahne: { kelimeler: ['sahne', 'konser', 'ground support', 'çatı'] },
  kale: { kelimeler: ['kale', 'giriş kapısı', 'kapı truss', 'karşılama'] },
  duz: { kelimeler: ['düz kiriş', 'asma truss'] },
  // tek başına "daire" aranmaz ("Daire Başkanlığı" gibi müşteri adlarıyla eşleşmesin)
  daire: { kelimeler: ['dairesel', 'daire truss', 'yuvarlak truss', 'silindir truss', 'çember truss'] },
};
async function benzerCalismalar(kalip, adet = 3) {
  const e = ESLESME[H.kalipSec(kalip)];
  const kosul = [];
  const deger = [];
  if (e.tur) { deger.push(e.tur); kosul.push(`tur = $${deger.length}`); }
  if (e.kelimeler) {
    const k = e.kelimeler.map((w) => { deger.push(`%${w}%`); const n = deger.length; return `(etkinlik ILIKE $${n} OR aciklama ILIKE $${n})`; });
    kosul.push('(' + k.join(' OR ') + ')');
  }
  deger.push(adet);
  const { rows } = await pool.query(
    `SELECT id, musteri, etkinlik, sehir, yil, tur, v FROM (
       SELECT DISTINCT ON (musteri) id, musteri, etkinlik, sehir, yil, tur,
              floor(extract(epoch FROM guncelleme) * 1000)::bigint AS v, olusturma
       FROM projeler WHERE gorsel IS NOT NULL AND ${kosul.join(' AND ')}
       ORDER BY musteri, yil DESC NULLS LAST, id DESC) t
     ORDER BY yil DESC NULLS LAST, olusturma DESC, id DESC LIMIT $${deger.length}`, deger);
  return rows;
}

module.exports = {
  H, ayarlar, onbellegiTemizle, kalipListesi, acikKaliplar, kalipSecAcik, ayarDogrula, ayarKaydet, profilListesi,
  planHesapla, planVerisi, planKaydet, planGetir, planGorseli, teklifeBagla, teklifPlani, benzerCalismalar,
  ID_DESENI, planNesnesi, pngCoz, gorselHazirla, eskiPlanlariTemizle, planTemizligiGerekirse, SINIRLAR, PLAN_OMRU_GUN, GORSEL_SAKLAMA_EN_COK,
};
