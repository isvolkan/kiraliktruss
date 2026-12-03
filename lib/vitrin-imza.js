// Alt bilgi imzası ayarı: footer'daki dev "kiralık truss" yazısının fotoğraf dolgusu modu (vitrin_ayarlari tablosu, anahtar imza_mod).
// Site geneldir: bütün ziyaretçiler aynı modu görür. Yönetim: /yonetim/vitrin?liste=imza. Mod kısa süre bellekte tutulur;
// kaydet() önbelleği hemen güncellediği için kayıttan sonra site anında yeni modla çizilir. Okuma hatası sayfayı çökertmez: varsayılan mod.
const pool = require('../db/pool');
const varsayilanSecki = require('../config/footer-fotolar'); // yönetimde seçilmeyen yuvaların yedeği
const { numaralarla } = require('./vitrin'); // seçilen çalışmaların yönetimde gösterilecek özeti

const ANAHTAR = 'imza_mod';
const VARSAYILAN = 'harf'; // göç öncesi sitenin varsayılanı
const MODLAR = { harf: 'Harf başına', tek: 'Tek fotoğraf' };
const MOD_ACIKLAMA = {
  harf: 'Yazının her harfi kendi fotoğrafıyla dolar: harfin üstüne gelince o harfte bir çalışma fotoğrafı görünür.',
  tek: 'Yazının üstüne gelince bütün yazı tek bir büyük fotoğrafla dolar; her harf fotoğrafın kendine düşen parçasını gösterir.',
};
const BASLIK = 'Alt bilgi imzası';

// Bilinmeyen / bozuk değer → varsayılan
const temizle = (v) => (typeof v === 'string' && Object.hasOwn(MODLAR, v) ? v : VARSAYILAN);

// Kısa süreli bellek önbelleği + eşzamanlı çağrı birleştirme (her GET/POST'ta, 404/429 dahil, DB'ye gidilmesin).
// Yönetimden kaydet() çağrılınca önbellek anında güncellenir. ONBELLEK.ttlMs testlerce geçici olarak değiştirilebilir.
const ONBELLEK = { ttlMs: 15_000 };
let onbellek = null; // { deger, son }
let suren = null;    // Promise<string> | null
let nesil = 0;       // kaydet / onbellekTemizle ile uçuşta okuma yarışı olmasın

function onbellekTemizle() {
  nesil++;
  onbellek = null;
  suren = null;
}

async function oku() {
  if (onbellek && Date.now() < onbellek.son) return onbellek.deger;
  if (suren) return suren;
  const buNesil = nesil;
  const is = (async () => {
    try {
      const { rows } = await pool.query('SELECT deger FROM vitrin_ayarlari WHERE anahtar = $1', [ANAHTAR]);
      const deger = rows[0] ? temizle(rows[0].deger) : VARSAYILAN;
      if (buNesil === nesil) onbellek = { deger, son: Date.now() + ONBELLEK.ttlMs };
      return deger;
    } catch (err) {
      console.error('Alt bilgi imzası ayarı okunamadı:', err.message);
      return VARSAYILAN;
    } finally {
      if (suren === is) suren = null;
    }
  })();
  suren = is;
  return is;
}

// Kaydeder; dönüş: temizlenmiş mod. Önbelleği hemen günceller (kayıt anında geçerli).
async function kaydet(mod) {
  const m = temizle(Array.isArray(mod) ? mod[mod.length - 1] : mod);
  await pool.query(
    `INSERT INTO vitrin_ayarlari (anahtar, deger, guncelleme) VALUES ($1, $2, now())
     ON CONFLICT (anahtar) DO UPDATE SET deger = $2, guncelleme = now()`, [ANAHTAR, m]);
  nesil++;
  suren = null;
  onbellek = { deger: m, son: Date.now() + ONBELLEK.ttlMs };
  return m;
}


// ---------- Fotoğraf yuvaları (altbilgi_fotolar tablosu, db/goc/010-altbilgi-foto.sql) ----------
// 12 harf yuvası (h1..h12, "Harf başına" modunda soldan sağa) + 1 tekil yuva (tek, "Tek fotoğraf" modu). Her yuvada bir çalışma
// ve dikey odak (0 üst … 1 alt). Seçilmeyen yuva config/footer-fotolar.js'teki varsayılana düşer; çalışma silinirse ya da
// fotoğrafı kalmazsa yuva yine varsayılana döner (site hiçbir zaman boş harf göstermez). Okuma her istekte yapılır (önbellek yok).
const HARF_SAYISI = 12;
const HARF_YUVALARI = Array.from({ length: HARF_SAYISI }, (_, i) => 'h' + (i + 1));
const YUVALAR = [...HARF_YUVALARI, 'tek'];
const HARF_DIZGESI = 'kiralıktruss'; // yazıdaki 12 harf (boşluk sayılmaz), views/parca/son.ejs ile aynı sıra
const ODAK_VARSAYILAN = 0.5;
const ENFAZLA_ID = 2147483647;

const odakYuvarla = (n) => Math.round(n * 1000) / 1000;
const yuvaEtiketi = (y) => (y === 'tek' ? 'Tek fotoğraf' : `${y.slice(1)}. harf · ${HARF_DIZGESI[Number(y.slice(1)) - 1].toLocaleUpperCase('tr')}`);

// Yedek seçki: { h1: { id, odak }, …, tek: { id, odak } } (config/footer-fotolar.js)
function varsayilanlar() {
  const sonuc = {};
  HARF_YUVALARI.forEach((y, i) => { sonuc[y] = { id: varsayilanSecki.harfler[i] || null, odak: ODAK_VARSAYILAN }; });
  sonuc.tek = { id: varsayilanSecki.tek.id, odak: varsayilanSecki.tek.odak };
  return sonuc;
}

// Kayıtlı yuva satırları: Map<yuva, { proje_id, odak, foto }>; foto: seçilen çalışmanın fotoğrafı hâlâ var mı. Hata → boş (yedek seçki).
async function satirlariOku() {
  try {
    const { rows } = await pool.query(
      `SELECT a.yuva, a.proje_id, a.odak::float8 AS odak, (p.gorsel IS NOT NULL) AS foto
         FROM altbilgi_fotolar a LEFT JOIN projeler p ON p.id = a.proje_id`);
    return new Map(rows.map((r) => [r.yuva, r]));
  } catch (err) {
    console.error('Alt bilgi fotoğrafları okunamadı:', err.message);
    return new Map();
  }
}

// Sitede geçerli seçki: { harfler: [{ id, odak } × 12], tek: { id, odak } }. Boş / geçersiz yuva yedek seçkiye düşer.
async function secki() {
  const yedek = varsayilanlar();
  const satirlar = await satirlariOku();
  const yuva = (y) => {
    const s = satirlar.get(y);
    if (!s) return yedek[y];
    return { id: s.proje_id && s.foto ? s.proje_id : yedek[y].id, odak: Number.isFinite(s.odak) ? s.odak : yedek[y].odak };
  };
  return { harfler: HARF_YUVALARI.map(yuva), tek: yuva('tek') };
}

// Yönetim sayfası için yuvalar: seçili ve varsayılan çalışmanın özetiyle. govde: hatalı gönderimde formdan gelen
// (biçimi fotolariKaydet'te denetlenmiş) değerler kayıtlıların yerine geçer, değişiklikler kaybolmaz.
async function yuvalar(govde = {}) {
  const yedek = varsayilanlar();
  const satirlar = await satirlariOku();
  for (const y of YUVALAR) {
    const foto = govde['foto_' + y], odak = govde['odak_' + y];
    if (foto === undefined && odak === undefined) continue;
    satirlar.set(y, { proje_id: Number(foto) || null, odak: String(odak || '').trim() ? Number(String(odak).replace(',', '.')) : yedek[y].odak });
  }
  const idler = [...new Set([...YUVALAR.map((y) => yedek[y].id), ...[...satirlar.values()].map((s) => s.proje_id)].filter(Boolean))];
  const ozet = new Map((await numaralarla(idler)).map((r) => [r.id, r]));
  return YUVALAR.map((y) => {
    const s = satirlar.get(y);
    return {
      yuva: y, etiket: yuvaEtiketi(y), tek: y === 'tek',
      secili: s && s.proje_id && ozet.get(s.proje_id) ? ozet.get(s.proje_id) : null,
      varsayilan: yedek[y].id ? ozet.get(yedek[y].id) || null : null,
      odak: s ? s.odak : yedek[y].odak, varsayilanOdak: yedek[y].odak,
    };
  });
}

// Formdan gelen yuvaları doğrular ve kaydeder. Gövde: foto_<yuva> (çalışma numarası; boş = varsayılan), odak_<yuva> (0–1).
// Gövdede hiç yuva alanı yoksa ya da bir değer geçersizse (var olmayan / fotoğrafsız çalışma, aralık dışı odak, metin olmayan alan)
// hiçbir şey kaydedilmez: dönüş { hata } (silinmiş / fotoğrafsız çalışmada ayrıca eksik: { foto_<yuva>: mesaj }). Başarıda { degisen: yuva sayısı, ozel: varsayılandan farklı yuva sayısı }.
async function fotolariKaydet(govde) {
  const yedek = varsayilanlar();
  const istek = [];
  for (const y of YUVALAR) {
    const ham = { foto: govde['foto_' + y], odak: govde['odak_' + y] };
    if (ham.foto === undefined && ham.odak === undefined) continue; // bu yuva gönderilmedi: olduğu gibi kalır
    if ((ham.foto !== undefined && typeof ham.foto !== 'string') || (ham.odak !== undefined && typeof ham.odak !== 'string')) return { hata: `${yuvaEtiketi(y)}: geçersiz değer` };
    const foto = (ham.foto || '').trim();
    const odakMetin = (ham.odak || '').trim().replace(',', '.');
    let id = null;
    if (foto) {
      if (!/^\d{1,10}$/.test(foto) || Number(foto) < 1 || Number(foto) > ENFAZLA_ID) return { hata: `${yuvaEtiketi(y)}: geçersiz çalışma` };
      id = Number(foto);
    }
    let odak = yedek[y].odak;
    if (odakMetin) {
      if (!/^\d(\.\d{1,6})?$/.test(odakMetin) || Number(odakMetin) > 1) return { hata: `${yuvaEtiketi(y)}: odak 0 ile 1 arasında olmalı` };
      odak = odakYuvarla(Number(odakMetin));
    }
    istek.push({ yuva: y, id, odak });
  }
  if (!istek.length) return { hata: 'yuva alanı yok' };
  const idler = [...new Set(istek.map((i) => i.id).filter(Boolean))];
  if (idler.length) {
    const { rows } = await pool.query('SELECT id FROM projeler WHERE id = ANY($1::int[]) AND gorsel IS NOT NULL', [idler]);
    const varOlan = new Set(rows.map((r) => r.id));
    const yoklar = istek.filter((i) => i.id && !varOlan.has(i.id));
    if (yoklar.length) {
      return {
        hata: `${yuvaEtiketi(yoklar[0].yuva)}: ${yoklar[0].id} numaralı çalışma yok ya da fotoğrafı yok`,
        eksik: Object.fromEntries(yoklar.map((i) => ['foto_' + i.yuva,
          `${yuvaEtiketi(i.yuva)}: ${i.id} numaralı çalışma silinmiş ya da fotoğrafsız. Yuva boşaltıldı; başka fotoğraf seçin ya da böyle kaydedin.`])),
      };
    }
  }
  const baglanti = await pool.connect();
  try {
    await baglanti.query('BEGIN');
    for (const i of istek) {
      if (!i.id && i.odak === yedek[i.yuva].odak) {
        await baglanti.query('DELETE FROM altbilgi_fotolar WHERE yuva = $1', [i.yuva]);
      } else {
        await baglanti.query(
          `INSERT INTO altbilgi_fotolar (yuva, proje_id, odak, guncelleme) VALUES ($1, $2, $3, now())
           ON CONFLICT (yuva) DO UPDATE SET proje_id = $2, odak = $3, guncelleme = now()`, [i.yuva, i.id, i.odak]);
      }
    }
    await baglanti.query('COMMIT');
  } catch (err) {
    await baglanti.query('ROLLBACK').catch(() => {});
    throw err;
  } finally { baglanti.release(); }
  return { degisen: istek.length, ozel: istek.filter((i) => i.id || i.odak !== yedek[i.yuva].odak).length };
}

module.exports = {
  ANAHTAR, VARSAYILAN, MODLAR, MOD_ACIKLAMA, BASLIK, ONBELLEK, temizle, oku, kaydet, onbellekTemizle,
  YUVALAR, HARF_YUVALARI, ODAK_VARSAYILAN, yuvaEtiketi, varsayilanlar, secki, yuvalar, fotolariKaydet,
};
