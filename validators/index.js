// Form doğrulama kuralları (express-validator). Hem teklif formu hem proje formu burada.
const { body } = require('express-validator');
const { gecerliIsoGun, bugunIstanbul } = require('../lib/tarih');
const turler = require('../lib/turler'); // çalışma türleri veritabanından (turler tablosu)

const ETKINLIK_TURLERI = ['Fuar standı', 'Konser / sahne', 'Kongre / toplantı', 'Lansman / tanıtım', 'Düğün / özel gün', 'Diğer'];

// Telefon kuralı: boşluk / tire / parantez atıldıktan sonra Türkiye cep (5xx) ya da sabit (2xx–4xx) numarası, +90 ya da 0 önekli/öneksiz.
// Sunucu ayıklanmış değeri bu desenle sınar; tarayıcı için aynı mantığın ayıklamasız karşılığı TELEFON_HTML_DESENI
// (input pattern; ayraçlar rakamlar arasında her yerde serbest). İkisi test/site.test.js'te örneklerle karşılaştırılır.
const TELEFON_DESENI = /^(\+90|0)?5\d{9}$|^(\+90|0)?[2-4]\d{9}$/;
const AYRAC = '[\\s\\(\\)\\-]*'; // `v` bayraklı pattern'de ( ) - sınıf içinde kaçışlı olmalı
const TELEFON_HTML_DESENI = `${AYRAC}(?:(?:\\+${AYRAC}90|0)${AYRAC})?[2-5](?:${AYRAC}\\d){9}${AYRAC}`;

const teklifKurallari = [
  body('ad_soyad').trim().isLength({ min: 3, max: 80 }).withMessage('Ad soyad 3–80 karakter olmalı.'),
  body('firma').optional({ values: 'falsy' }).trim().isLength({ max: 100 }).withMessage('Firma adı en fazla 100 karakter.'),
  body('telefon').trim()
    .customSanitizer(v => v.replace(/[\s()-]/g, ''))
    .matches(TELEFON_DESENI).withMessage('Geçerli bir telefon numarası girin (ör. 0532 123 45 67).'),
  body('eposta').trim().isEmail().withMessage('Geçerli bir e-posta adresi girin.').normalizeEmail({ gmail_remove_dots: false }),
  body('etkinlik_turu').isIn(ETKINLIK_TURLERI).withMessage('Etkinlik türünü seçin.'),
  body('sehir').trim().isLength({ min: 2, max: 60 }).withMessage('Şehir girin.'),
  // Yalnız var olan bir takvim günü (YYYY-AA-GG); "bugün" İstanbul takvimine göre (lib/tarih.js)
  body('tarih').custom(gecerliIsoGun).withMessage('Geçerli bir tarih seçin.').bail()
    .custom(v => v >= bugunIstanbul()).withMessage('Tarih bugünden önce olamaz.'),
  body('gun_sayisi').optional({ values: 'falsy' }).isInt({ min: 1, max: 60 }).withMessage('Gün sayısı 1–60 arası olmalı.').toInt(),
  body('metretul').optional({ values: 'falsy' }).isInt({ min: 1, max: 5000 }).withMessage('Metretül 1–5000 arası olmalı.').toInt(),
  body('mesaj').optional({ values: 'falsy' }).trim().isLength({ max: 2000 }).withMessage('Mesaj en fazla 2000 karakter.'),
  body('kvkk').equals('on').withMessage('Devam etmek için aydınlatma metnini onaylayın.'),
];

// Yönetim alanlarında önce isString: tekrarlanan alan dizi gelir, express-validator öğeleri tek tek sınayıp geçirirdi
const projeKurallari = [
  body('musteri').isString().withMessage('Müşteri adı 2–100 karakter olmalı.').bail()
    .trim().isLength({ min: 2, max: 100 }).withMessage('Müşteri adı 2–100 karakter olmalı.'),
  body('etkinlik').optional({ values: 'falsy' }).isString().withMessage('Etkinlik adı en fazla 120 karakter.').bail()
    .trim().isLength({ max: 120 }).withMessage('Etkinlik adı en fazla 120 karakter.'),
  body('sehir').optional({ values: 'falsy' }).isString().withMessage('Şehir en fazla 60 karakter.').bail()
    .trim().isLength({ max: 60 }).withMessage('Şehir en fazla 60 karakter.'),
  body('yil').optional({ values: 'falsy' }).isString().withMessage('Yıl 2000–2100 arası olmalı.').bail()
    .isInt({ min: 2000, max: 2100 }).withMessage('Yıl 2000–2100 arası olmalı.').bail().toInt(),
  // Tür: yalnız turler tablosunda olan anahtar (yönetimden eklenen yeni türler de geçer)
  body('tur').isString().withMessage('Tür seçin.').bail().custom(async (v) => { if (!(await turler.varMi(v))) throw new Error('yok'); }).withMessage('Tür seçin.'),
  body('aciklama').optional({ values: 'falsy' }).isString().withMessage('Açıklama en fazla 1000 karakter.').bail()
    .trim().isLength({ max: 1000 }).withMessage('Açıklama en fazla 1000 karakter.'),
];

// ---- Yönetim paneli ----
const TEKLIF_DURUMLARI = { yeni: 'Yeni', arandi: 'Arandı', teklif_verildi: 'Teklif verildi', kapandi: 'Kapandı' };

// Teklifin durumu ve yönetici notu
const teklifGuncelleKurallari = [
  body('durum').isString().withMessage('Geçerli bir durum seçin.').bail()
    .isIn(Object.keys(TEKLIF_DURUMLARI)).withMessage('Geçerli bir durum seçin.'),
  body('yonetici_notu').optional({ values: 'falsy' }).isString().withMessage('Not en fazla 2000 karakter.').bail()
    .trim().isLength({ max: 2000 }).withMessage('Not en fazla 2000 karakter.'),
];

// Çalışma türü (yönetim → Türler). Anahtar addan üretilir (lib/turler.js anahtarUret); boş anahtar veren ad ("&&") reddedilir.
const turKurallari = [
  body('ad').isString().withMessage('Tür adı 2–40 karakter olmalı.').bail().trim().isLength({ min: 2, max: 40 }).withMessage('Tür adı 2–40 karakter olmalı.').bail()
    .custom((v) => turler.anahtarUret(v).length > 0).withMessage('Tür adında en az bir harf ya da rakam olmalı.'),
  body('sira').optional({ values: 'falsy' }).isString().withMessage('Sıra 0–9999 arası bir sayı olmalı.').bail()
    .isInt({ min: 0, max: 9999 }).withMessage('Sıra 0–9999 arası bir sayı olmalı.').bail().toInt(),
];

// Şifre değiştirme. bcrypt yalnız ilk 72 baytı kullandığı için üst sınır 72.
const sifreKurallari = [
  body('mevcut').notEmpty().withMessage('Mevcut şifrenizi girin.'),
  body('yeni').isLength({ min: 10, max: 72 }).withMessage('Yeni şifre 10–72 karakter olmalı.').bail()
    .custom((v) => Buffer.byteLength(String(v), 'utf8') <= 72).withMessage('Yeni şifre çok uzun (Türkçe harfler iki karakter sayılır).').bail()
    .custom((v, { req }) => v !== req.body.mevcut).withMessage('Yeni şifre mevcut şifreden farklı olmalı.'),
  body('yeni_tekrar').custom((v, { req }) => v === req.body.yeni).withMessage('Yeni şifre ile tekrarı aynı değil.'),
];

module.exports = { TELEFON_DESENI, TELEFON_HTML_DESENI, teklifKurallari, projeKurallari, turKurallari, ETKINLIK_TURLERI, TEKLIF_DURUMLARI, teklifGuncelleKurallari, sifreKurallari };
