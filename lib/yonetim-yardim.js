// Yönetim yönlendiricilerinin ve görünümlerinin ortak küçük yardımcıları (routes/yonetim*.js, views/yonetim/*).
// Görünüm yardımcıları (tarih) routes/yonetim.js'te res.locals.yt olarak verilir.
const multer = require('multer');
const { validationResult } = require('express-validator');

const SAYFA_BOYU = 20;
const ENFAZLA_ID = 2147483647; // PostgreSQL integer sınırı; fazlası sorguyu 500 ile patlatır

// Sorgu parametresini güvenle metne çevirir (?q=a&q=b gibi dizi gelirse boş sayılır; boş bayt \0 PostgreSQL'i patlatır, atılır)
const metin = (v) => (typeof v === 'string' ? v.replace(/\0/g, '').trim().slice(0, 100) : '');
// Form gövdesindeki \0'ları (dizi / nesne içindekiler dahil) yerinde temizler
function bosBaytTemizle(v) {
  if (typeof v === 'string') return v.replace(/\0/g, '');
  if (v && typeof v === 'object') for (const k of Object.keys(v)) v[k] = bosBaytTemizle(v[k]);
  return v;
}
const sayi = (v) => {
  const s = typeof v === 'string' ? v.trim() : (typeof v === 'number' ? String(v) : '');
  const n = /^\d{1,10}$/.test(s) ? Number(s) : 0;
  return n >= 1 && n <= ENFAZLA_ID ? n : 0;
};
// Hatalı formu geri çizerken yalnız metin ve sonlu sayı (.toInt() ile çevrilen yıl gibi) değerleri:
// dizi / nesne gelen alan boş görünür (nesne görünümü 500 yapar)
const yalnizMetin = (govde) => Object.fromEntries(Object.entries(govde)
  .filter(([, v]) => typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v))));
// ILIKE aramasında % ve _ joker sayılmasın
const benzer = (q) => `%${q.replace(/[\\%_]/g, '\\$&')}%`;
// express-validator hatalarını { alan: ilk mesaj } nesnesine çevirir
function hataNesnesi(req) {
  const hatalar = {};
  for (const h of validationResult(req).array()) if (!hatalar[h.path]) hatalar[h.path] = h.msg;
  return hatalar;
}
// Bir sonraki sayfanın üstünde görünen "Kaydedildi" bildirimi
const bildir = (req, mesaj) => { req.session.bildirim = mesaj; };

// express-session'ın geri çağrılı regenerate / save işlevleri Promise'e sarılır: rota await eder, hata Express 5'in async
// yakalamasıyla hata sayfasına gider (geri çağrı içinde fırlayan hata süreci düşürmez, yönlendirme kayıttan önce gitmez).
const oturumYenile = (req) => new Promise((ok, ret) => req.session.regenerate((err) => (err ? ret(err) : ok())));
const oturumKaydet = (req) => new Promise((ok, ret) => req.session.save((err) => (err ? ret(err) : ok())));

// Görünümlerde elle kurulan HTML parçaları (hata satırı) için kaçış; app.js app.locals.kac ile tüm görünümlere verir
const kac = (s) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');

// CSV: Excel'in Türkçe ayarı ';' ayırıcı bekler; dosyanın başına BOM (﻿) konur (ş, ğ, İ bozulmaz)
function csvHucre(deger) {
  let s = deger === null || deger === undefined ? '' : String(deger);
  // formül enjeksiyonu: Excel "=..." ile (baştaki boşluk / sekme / satır sonu ardından da) başlayan hücreyi çalıştırmasın
  if (/^(?:[\t\r\n]|\s*[=+\-@])/.test(s)) s = "'" + s;
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// ---- Fotoğraf yükleme ----
// Bellekte tutulur, işlenip veritabanına yazılır. En fazla 3 MB. İstemcinin söylediği tür ilk eleme;
// asıl denetim dosyanın ilk baytlarına bakan imzaKontrol (lib/gorsel.js, routes/yonetim-calisma.js).
// Alanlar: gorsel (kapak, tek dosya) ve fotolar (galeri, çoklu; tek istekte en çok FOTO_EN_COK).
// [coklu-foto] Toplu içe aktarma (/yonetim/iceaktar) kendi sınırlarıyla: csv (tek dosya, türüne bakılmaz; içeriği rotada
// denetlenir) + fotolar (en çok ICEAKTAR_FOTO_EN_COK). Dosya adları UTF-8 okunur (Türkçe adlar CSV'deki adlarla eşleşsin).
const FOTO_EN_COK = 20;
const ICEAKTAR_FOTO_EN_COK = 30;
const FOTO_TURLERI = ['image/jpeg', 'image/png', 'image/webp'];
const yukleyici = (dosyaSayisi) => multer({
  storage: multer.memoryStorage(),
  defParamCharset: 'utf8',
  limits: { fileSize: 3 * 1024 * 1024, files: dosyaSayisi, fields: 20 },
  fileFilter: (req, file, cb) => {
    const uygun = file.fieldname === 'csv' || FOTO_TURLERI.includes(file.mimetype);
    if (!uygun) { req.dosyaHatasi = 'Yalnız JPEG, PNG ya da WebP fotoğraf yüklenebilir.'; req.dosyaHataAlani = file.fieldname === 'gorsel' ? 'gorsel' : 'fotolar'; }
    cb(null, uygun);
  },
});
const yukle = yukleyici(1 + FOTO_EN_COK).fields([{ name: 'gorsel', maxCount: 1 }, { name: 'fotolar', maxCount: FOTO_EN_COK }]);
const yukleIceAktar = yukleyici(1 + ICEAKTAR_FOTO_EN_COK)
  .fields([{ name: 'csv', maxCount: 1 }, { name: 'fotolar', maxCount: ICEAKTAR_FOTO_EN_COK }]);

// Fotoğraflı formlar multipart gelir; gövdeyi CSRF denetiminden önce çözeriz. Yalnız giriş yapmış kullanıcı için:
// girişsiz biri 3 MB'lık dosyayı belleğe yükletemesin. multer hataları (ör. 3 MB'ı aşan dosya) form hatasına çevrilir.
// Formlarda dosya alanları metin alanlarından SONRA gelir: multer sınırda akışı keserse metin alanları zaten okunmuş olur.
// req.dosyaHataAlani: hatanın gösterileceği alan (gorsel | fotolar | csv).
// req.file: kapak (eski tek dosyalı rotalar için), req.files.fotolar: galeri / içe aktarma fotoğrafları.
function cokParcaliyiCoz(req, res, next) {
  if (req.method !== 'POST' || !req.is('multipart/form-data') || !req.session.kullanici) return next();
  const iceAktar = req.path === '/iceaktar';
  (iceAktar ? yukleIceAktar : yukle)(req, res, (err) => {
    if (err) {
      req.files = {};
      // Hata hangi dosya alanındaysa onun altında gösterilir (err.field); alan bilinmiyorsa galeri / fotoğraflar
      const alan = err.field === 'csv' ? 'csv' : (err.field === 'gorsel' ? 'gorsel' : 'fotolar');
      req.dosyaHataAlani = alan;
      req.dosyaHatasi = err.code === 'LIMIT_FILE_SIZE'
        ? (alan === 'csv' ? 'CSV dosyası en fazla 3 MB olabilir.' : alan === 'gorsel' ? 'Fotoğraf en fazla 3 MB olabilir.' : 'Her fotoğraf en fazla 3 MB olabilir.')
        : (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE')
          ? `Bir seferde en fazla ${iceAktar ? ICEAKTAR_FOTO_EN_COK : FOTO_EN_COK} fotoğraf yüklenebilir.`
          : 'Fotoğraf yüklenemedi.';
    }
    req.files = req.files || {};
    req.file = req.files.gorsel ? req.files.gorsel[0] : undefined;
    next();
  });
}

// ---- Görünüm yardımcıları (İstanbul saatiyle) ----
const TZ = 'Europe/Istanbul';
// Bir tarihin İstanbul'daki takvim günü (UTC gece yarısı ms); gün farkı hesabı için
function istanbulGun(d) {
  const s = typeof d === 'string' && GUN_DESENI.test(d) ? d : new Date(d).toLocaleDateString('en-CA', { timeZone: TZ });
  return Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
}
// Takvim günü (DATE sütunu, db/pool.js ham 'YYYY-MM-DD' verir) saat dilimi çevrilmeden UTC gece yarısı olarak biçimlenir;
// zaman damgası (Date) İstanbul saatiyle.
const GUN_DESENI = /^\d{4}-\d{2}-\d{2}$/;
const gunBicim = (d, secenek) => (typeof d === 'string' && GUN_DESENI.test(d)
  ? new Date(d + 'T00:00:00Z').toLocaleDateString('tr-TR', { ...secenek, timeZone: 'UTC' })
  : new Date(d).toLocaleDateString('tr-TR', { ...secenek, timeZone: TZ }));
const yt = {
  // "13 Ara"
  kisa: (d) => (d ? gunBicim(d, { day: 'numeric', month: 'short' }) : ''),
  // "13 Aralık 2026"
  uzun: (d) => (d ? gunBicim(d, { day: 'numeric', month: 'long', year: 'numeric' }) : ''),
  // "13 Aralık 2026 16:40"
  tam: (d) => (d ? new Date(d).toLocaleString('tr-TR', { timeZone: TZ, day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''),
  // "ÇARŞAMBA 25 KASIM" için: "Çarşamba 25 Kasım"
  bugun: () => {
    const b = new Date();
    const gun = b.toLocaleDateString('tr-TR', { timeZone: TZ, weekday: 'long' });
    return `${gun} ${b.toLocaleDateString('tr-TR', { timeZone: TZ, day: 'numeric', month: 'long' })}`;
  },
  // Etkinliğe kalan gün: 'bugün' | 'yarın' | '18 gün' | '' (geçmiş)
  kalan: (d) => {
    if (!d) return '';
    const fark = Math.round((istanbulGun(d) - istanbulGun(new Date())) / 86400000);
    if (fark < 0) return '';
    if (fark === 0) return 'bugün';
    if (fark === 1) return 'yarın';
    return `${fark} gün`;
  },
  // Günlükteki durum değişimi "…: Yeni → Arandı" okla yazılır; panelde ok kullanılmaz: "…: Arandı (önce: Yeni)"
  durumMesaj: (m) => String(m || '').replace(/(^|: )([^:→]+?) → ([^:→]+)$/, (_, on, once, sonra) => `${on}${sonra} (önce: ${once})`),
  // 05321234567 → 0532 123 45 67 (biçim tutmazsa olduğu gibi)
  telefon: (t) => String(t || '').replace(/^(?:\+?90)?0?(\d{3})(\d{3})(\d{2})(\d{2})$/, '0$1 $2 $3 $4'),
};

module.exports = { SAYFA_BOYU, metin, bosBaytTemizle, yalnizMetin, sayi, benzer, hataNesnesi, bildir, oturumYenile, oturumKaydet, kac, csvHucre, cokParcaliyiCoz, yt, FOTO_EN_COK, ICEAKTAR_FOTO_EN_COK };
