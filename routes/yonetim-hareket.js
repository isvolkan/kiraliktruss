// Yönetim: hareketler — ziyaretçiler (/yonetim/gunluk) ve işlemlerim (/yonetim/islemler).
// routes/yonetim.js içine bağlanır; giriş koruması ve CSRF oradan gelir. Saklama süresi ayarı /yonetim/hesap sayfasındadır.
const express = require('express');
const pool = require('../db/pool');
const kayit = require('../lib/kayit'); // işlem günlüğü
const olay = require('../lib/olay'); // ziyaretçi olay günlüğü
const { metin, sayi, csvHucre } = require('../lib/yonetim-yardim');
const { bugunIstanbul } = require('../lib/tarih');

const router = express.Router();

// Süzgeç adres çubuğundan: tur, yol, bas, bit (YYYY-MM-DD). Liste ve CSV aynı süzgeci kullanır.
const olaySuzgeciSorgusu = (q) => ({ tur: metin(q.tur), yol: metin(q.yol), bas: metin(q.bas), bit: metin(q.bit) });

// Sitedeki sabit sayfalar (sayfa süzgeci için anlaşılır adlarla)
const SAYFA_SECENEKLERI = [
  ['/', 'Ana sayfa'],
  ['/calismalar', 'Çalışmalar'],
  ['/planla', 'Planlayıcı'],
  ['/teklif', 'Teklif iste'],
  ['/hakkimizda', 'Hakkımızda'],
  ['/iletisim', 'İletişim'],
  ['/kvkk', 'KVKK'],
];

// İşlemlerim sekmesinde varsayılan olarak gizlenen rutin kayıt türleri
const GIZLI_ISLEM_TURLERI = ['teklif_okundu', 'giris', 'cikis'];

router.get('/gunluk', async (req, res) => {
  const [{ satirlar, toplam, sayfa, sayfaSayisi, temiz }, olayOzeti, yediGun, enCok, wpSayi] = await Promise.all([
    olay.liste(olaySuzgeciSorgusu(req.query), { sayfa: sayi(req.query.sayfa) || 1, sayfaBoyu: 40 }),
    olay.ozet(),
    olay.yediGun(),
    olay.enCokBakilan(5),
    pool.query(`SELECT count(*)::int AS n FROM olay_kayitlari WHERE tur = 'whatsapp'`),
  ]);
  res.render('yonetim/gunluk', {
    baslik: 'Hareketler',
    ekCss: ['y-hareket'],
    satirlar,
    toplam,
    sayfa,
    sayfaSayisi,
    suzgec: temiz,
    olayOzeti,
    yediGun,
    enCok,
    wpVar: wpSayi.rows[0].n > 0 || temiz.tur === 'whatsapp',
    sayfaSecenekleri: SAYFA_SECENEKLERI,
  });
});

router.get('/gunluk.csv', async (req, res) => {
  const rows = await olay.hepsi(olaySuzgeciSorgusu(req.query));
  const zamanBicim = new Intl.DateTimeFormat('tr-TR', {
    timeZone: 'Europe/Istanbul', day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  });
  const zaman = (d) => zamanBicim.format(d);
  const satirlar = rows.map((o) => [zaman(o.olusturuldu), olay.TURLER[o.tur] ? olay.TURLER[o.tur].etiket : o.tur, o.yol,
    o.cihaz === 'mobil' ? 'Mobil' : 'Masaüstü', o.teklif_id || '']);
  const csv = '﻿' + [['Zaman', 'Olay', 'Sayfa', 'Cihaz', 'Teklif No'], ...satirlar].map((r) => r.map(csvHucre).join(';')).join('\r\n') + '\r\n';
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="olay-gunlugu-${bugunIstanbul()}.csv"`);
  res.send(csv);
});

// ---- İşlemlerim (yönetici işlemleri) ----
// Varsayılan görünümde rutin "Teklif okundu", "Giriş" ve "Çıkış" satırları gizlenir (?hepsi=1 ya da tür seçimiyle açılır).
router.get('/islemler', async (req, res) => {
  const tur = Object.hasOwn(kayit.TURLER, metin(req.query.tur)) ? metin(req.query.tur) : '';
  const hepsi = req.query.hepsi === '1' && !tur;
  const istenenSayfa = sayi(req.query.sayfa) || 1;
  const sayfaBoyu = 30;
  let veri;
  if (tur || hepsi) {
    veri = await kayit.liste({ tur, sayfa: istenenSayfa, sayfaBoyu });
  } else {
    const toplam = (await pool.query(
      'SELECT count(*)::int AS n FROM islem_kayitlari WHERE NOT (tur = ANY($1::text[]))',
      [GIZLI_ISLEM_TURLERI]
    )).rows[0].n;
    const sayfaSayisi = Math.max(1, Math.ceil(toplam / sayfaBoyu));
    const sayfa = Math.min(Math.max(istenenSayfa, 1), sayfaSayisi);
    const { rows } = await pool.query(
      `SELECT id, tur, mesaj, teklif_id, proje_id, olusturuldu
       FROM islem_kayitlari
       WHERE NOT (tur = ANY($1::text[]))
       ORDER BY olusturuldu DESC, id DESC
       LIMIT ${sayfaBoyu} OFFSET ${(sayfa - 1) * sayfaBoyu}`,
      [GIZLI_ISLEM_TURLERI]);
    veri = { satirlar: rows, toplam, sayfa, sayfaSayisi };
  }
  res.render('yonetim/islemler', {
    baslik: 'Hareketler',
    ekCss: ['y-hareket'],
    satirlar: veri.satirlar,
    toplam: veri.toplam,
    sayfa: veri.sayfa,
    sayfaSayisi: veri.sayfaSayisi,
    suzgec: { tur, hepsi: hepsi ? '1' : '' },
    hepsi,
  });
});

module.exports = router;
