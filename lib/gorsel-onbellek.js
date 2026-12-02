// /gorsel/:id yanıtları için sunucu belleğinde LRU önbellek (kütüphanesiz).
// Her (proje, boy) için tek kayıt tutulur: { guncelleme, etag, tur, veri, zaman }.
// Sürüm (guncelleme) kayıtta saklanır; önbellek anahtarı yalnız (id, boy) olur (?v farklıysa DB'ye dönülmez, kısa ömürlü sunulur).
// Eşleşen ?v dışındaki isteklerde kayıt en fazla SURUMSUZ_OMUR_MS yaşlı olabilir.
const SINIR_BAYT = (Number(process.env.GORSEL_ONBELLEK_MB) || 64) * 1024 * 1024;
const SURUMSUZ_OMUR_MS = 60 * 1000;

const harita = new Map(); // Map ekleme sırasını korur: ilk anahtar en eski kullanılan
const nesil = new Map(); // id → sil() sayısı; yükleme sürerken silindiyse eski veri önbelleğe yazılmasın
let toplam = 0;
const sayac = { isabet: 0, iska: 0 };

const anahtar = (id, kucuk) => `${id}:${kucuk ? 'k' : 't'}`;

function cikar(k) {
  const e = harita.get(k);
  if (!e) return;
  toplam -= e.veri.length;
  harita.delete(k);
}

// Geçerli kayıt ya da null. Anahtar yalnız (id, kucuk); surum yalnız gerçek sürümle eşleşirse yaş sınırını aşar.
function al(id, kucuk, surum = '') {
  const k = anahtar(id, kucuk);
  const e = harita.get(k);
  const gecerli = e && ((surum && String(e.guncelleme) === surum) || Date.now() - e.zaman < SURUMSUZ_OMUR_MS);
  if (!gecerli) { sayac.iska++; return null; }
  harita.delete(k); harita.set(k, e); // en son kullanılana taşı
  sayac.isabet++;
  return e;
}

function yaz(id, kucuk, kayit, baslangicNesli) {
  if (mevcutNesil(id) !== (baslangicNesli || 0)) return; // yükleme sırasında silindi
  if (kayit.veri.length > SINIR_BAYT) return;
  const k = anahtar(id, kucuk);
  cikar(k);
  harita.set(k, { ...kayit, zaman: Date.now() });
  toplam += kayit.veri.length;
  while (toplam > SINIR_BAYT && harita.size) cikar(harita.keys().next().value); // en eski çıkar
}

// Fotoğraf güncellenince / silinince projenin tüm boyları atılır
function sil(id) {
  nesil.set(id, (nesil.get(id) || 0) + 1);
  cikar(anahtar(id, false));
  cikar(anahtar(id, true));
}

// Aynı önbelleği paylaşan diğer görseller dize kimlik kullanır; ilk harf gruptur: 'f<id>' galeri fotoğrafı, 'p<id>' plan
// görüntüsü (proje kapakları sayı kimlikli, grupsuz). Grup topluca geçersizleştirilebilir.
const grupNesli = new Map();
const grup = (id) => (typeof id === 'string' ? id[0] : '');
function grupSil(g) {
  grupNesli.set(g, (grupNesli.get(g) || 0) + 1);
  for (const k of [...harita.keys()]) if (k.startsWith(g)) cikar(k);
}

const mevcutNesil = (id) => (nesil.get(id) || 0) + (grupNesli.get(grup(id)) || 0);
const bilgi = () => ({ ...sayac, kayit: harita.size, bayt: toplam, sinir: SINIR_BAYT });
function temizle() { harita.clear(); nesil.clear(); grupNesli.clear(); ucuslar.clear(); toplam = 0; sayac.isabet = 0; sayac.iska = 0; }

// Sayaçlara dokunmadan: geçerli (yaşı dolmamış) kayıt var mı? (hız sınırı yalnız veritabanına gidecek istekleri saysın)
function varMi(id, kucuk) {
  const e = harita.get(anahtar(id, kucuk));
  return !!e && Date.now() - e.zaman < SURUMSUZ_OMUR_MS;
}

// Önbellekten ya da tek uçuşla yükler: aynı kayda eşzamanlı istekler tek veritabanı okumasını bekler.
// yukleyici: { tur, veri } ya da null (kayıt yok; null önbelleğe alınmaz). Anahtar yalnız (id, kucuk): sorgu dizesi girmez.
const ucuslar = new Map();
function getir(id, kucuk, yukleyici) {
  const e = al(id, kucuk);
  if (e) return Promise.resolve(e);
  const n = mevcutNesil(id);
  const ak = `${anahtar(id, kucuk)}:${n}`; // geçersizleştirmeden sonraki istek eski yüklemeye katılmaz
  let is = ucuslar.get(ak);
  if (!is) {
    is = (async () => {
      const s = await yukleyici();
      if (s) yaz(id, kucuk, { guncelleme: 0, ...s }, n);
      return s;
    })().finally(() => ucuslar.delete(ak));
    ucuslar.set(ak, is);
  }
  return is;
}

// ETag'i rota ve ısıtma ORTAK üretir: küçük boy tam boydan türediği için ikisi de tam boyun boyutundan ve güncelleme anından oluşur.
const etagUret = (id, kucuk, guncellemeMs, tamBoyut) => `"${id}-${kucuk ? 'k' : 't'}-${guncellemeMs}-${tamBoyut}"`;

// Açılışta önbelleği doldurur: önce küçük boylar, sonra tam boylar; DB'den küçük gruplar hâlinde okur.
// Küçük boyu DB'de olmayan kayıtlar atlanır (sharp ile üretmek ücretsiz planın 0.1 CPU'sunu boğar; rota ilk istekte üretir).
// Bayt sınırı aşılmaz: sığmayan kayıt atlanır. Dönüş: { adet, bayt, ms } ya da kapalıysa null.
async function isit({ grup = 10, log = true } = {}) {
  if (process.env.ISIT_GORSEL === 'false') return null;
  const pool = require('../db/pool');
  const t0 = Date.now();
  let adet = 0, bayt = 0;
  const idler = (await pool.query('SELECT id FROM projeler WHERE gorsel IS NOT NULL ORDER BY id')).rows.map((r) => r.id);
  for (const kucuk of [true, false]) {
    const sutun = kucuk ? 'gorsel_kucuk' : 'gorsel';
    for (let i = 0; i < idler.length; i += grup) {
      const dilim = idler.slice(i, i + grup);
      const nesiller = new Map(dilim.map((id) => [id, mevcutNesil(id)]));
      const { rows } = await pool.query(
        `SELECT id, ${sutun} AS veri, gorsel_tip, guncelleme, octet_length(gorsel) AS boyut
           FROM projeler WHERE id = ANY($1::int[]) AND ${sutun} IS NOT NULL ORDER BY id`, [dilim]);
      for (const r of rows) {
        if (toplam + r.veri.length > SINIR_BAYT) continue; // sınırı aşma
        const ms = r.guncelleme.getTime();
        yaz(r.id, kucuk, {
          guncelleme: ms, etag: etagUret(r.id, kucuk, ms, r.boyut),
          tur: kucuk ? 'image/webp' : (r.gorsel_tip || 'image/jpeg'), veri: r.veri,
        }, nesiller.get(r.id));
        if (harita.has(anahtar(r.id, kucuk))) { adet++; bayt += r.veri.length; }
      }
    }
  }
  const sonuc = { adet, bayt, ms: Date.now() - t0 };
  if (log) console.log(`Görsel ısıtma: ${adet} görsel, ${(bayt / 1048576).toFixed(1)} MB, ${sonuc.ms} ms`);
  return sonuc;
}

// Küçük boyu DB'de eksik kayıtları id sırasıyla TEK TEK üretir (0.1 CPU'yu boğmamak için aralarda nefes),
// DB'ye yazar ve önbelleğe koyar. Hatalı kayıt loglanıp atlanır. Dönüş: { adet, ms } ya da kapalıysa null.
async function eksikleriUret({ nefesMs = 50, log = true } = {}) {
  if (process.env.ISIT_GORSEL === 'false') return null;
  const pool = require('../db/pool');
  const { kucukUret } = require('./gorsel-uret');
  const t0 = Date.now();
  const { rows } = await pool.query('SELECT id FROM projeler WHERE gorsel IS NOT NULL AND gorsel_kucuk IS NULL ORDER BY id');
  let adet = 0;
  for (const { id } of rows) {
    try {
      const nesilBasi = mevcutNesil(id);
      const veri = await kucukUret(id);
      if (!veri) continue;
      const r = (await pool.query('SELECT guncelleme, octet_length(gorsel) AS boyut FROM projeler WHERE id = $1', [id])).rows[0];
      if (r) {
        const ms = r.guncelleme.getTime();
        yaz(id, true, { guncelleme: ms, etag: etagUret(id, true, ms, r.boyut), tur: 'image/webp', veri }, nesilBasi);
      }
      adet++;
    } catch (err) {
      console.error(`Küçük boy üretilemedi (proje ${id}):`, err.message);
    }
    await new Promise((res) => setTimeout(res, nefesMs));
  }
  const sonuc = { adet, ms: Date.now() - t0 };
  if (log) console.log(`Eksik küçük boy üretimi: ${adet} görsel, ${sonuc.ms} ms`);
  return sonuc;
}

// Açılış: önce ısıtma, sonra eksik küçük boyların arka planda üretimi
async function aciliset(secenek) {
  const sonuc = await isit(secenek);
  if (sonuc) await eksikleriUret(secenek);
  return sonuc;
}

module.exports = { al, yaz, sil, grupSil, varMi, getir, mevcutNesil,bilgi, temizle, etagUret, isit, eksikleriUret, aciliset, SINIR_BAYT };
