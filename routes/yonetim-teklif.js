// Yönetim: teklif talepleri (listele, gör, durum + not, okunmadı yap, sil, CSV). routes/yonetim.js içine bağlanır;
// giriş koruması, CSRF ve menüdeki okunmamış sayısı (res.locals.okunmamis) oradan gelir.
const express = require('express');
const { matchedData } = require('express-validator');
const pool = require('../db/pool');
const gorselOnbellek = require('../lib/gorsel-onbellek');
const kayit = require('../lib/kayit'); // işlem günlüğü
const { SAYFA_BOYU, metin, sayi, benzer, hataNesnesi, bildir, csvHucre, yalnizMetin } = require('../lib/yonetim-yardim');
const { TEKLIF_DURUMLARI: DURUMLAR, teklifGuncelleKurallari } = require('../validators');
const { bugunIstanbul } = require('../lib/tarih');

const router = express.Router();

// Yalnız sözlüğün kendi anahtarları ("toString" gibi devralınanlar durum değildir)
const gecerliDurum = (d) => typeof d === 'string' && Object.hasOwn(DURUMLAR, d);

// Liste, okunmamış sayımı ve CSV aynı süzgeçleri kullanır: durum, arama (kişi, firma, e-posta, telefon, şehir)
function teklifSuzgeci(sorgu) {
  const q = metin(sorgu.q);
  const durum = gecerliDurum(sorgu.durum) ? sorgu.durum : '';
  const kosullar = [];
  const degerler = [];
  if (durum) { degerler.push(durum); kosullar.push(`durum = $${degerler.length}`); }
  if (q) {
    degerler.push(benzer(q));
    const n = degerler.length;
    kosullar.push(`(ad_soyad ILIKE $${n} OR firma ILIKE $${n} OR eposta ILIKE $${n} OR telefon ILIKE $${n} OR sehir ILIKE $${n})`);
  }
  return { q, durum, degerler, where: kosullar.length ? 'WHERE ' + kosullar.join(' AND ') : '' };
}

// Liste verisi (A/Teklifler: solda liste, sağda seçili teklif). Okunmamışlar en üstte, sonra en yeni; planlayıcı bağlantısı
// listede "3D Planlı" etiketi için okunur. Sorgu dizesi (durum, q, sayfa) seçim bağlantılarında korunur.
async function listeVerisi(sorgu) {
  const { q, durum, degerler, where } = teklifSuzgeci(sorgu);
  const okunmamisWhere = where ? `${where} AND NOT okundu` : 'WHERE NOT okundu';
  const [toplamSorgu, okunmamisSorgu, sayimlar] = await Promise.all([
    pool.query(`SELECT count(*)::int AS n FROM teklifler ${where}`, degerler),
    pool.query(`SELECT count(*)::int AS n FROM teklifler ${okunmamisWhere}`, degerler),
    pool.query('SELECT durum, count(*)::int AS n FROM teklifler GROUP BY durum'),
  ]);
  const toplam = toplamSorgu.rows[0].n;
  const sayfaSayisi = Math.max(1, Math.ceil(toplam / SAYFA_BOYU));
  const sayfa = Math.min(sayi(sorgu.sayfa) || 1, sayfaSayisi);
  const { rows } = await pool.query(
    `SELECT t.id, t.ad_soyad, t.firma, t.telefon, t.etkinlik_turu, t.sehir, t.tarih, t.metretul, t.durum, t.okundu, t.olusturma,
            EXISTS (SELECT 1 FROM planlayici_planlar p WHERE p.teklif_id = t.id) AS plan_var
     FROM teklifler t ${where}
     ORDER BY t.okundu, t.olusturma DESC
     LIMIT ${SAYFA_BOYU} OFFSET ${(sayfa - 1) * SAYFA_BOYU}`, degerler);
  const p = new URLSearchParams();
  if (durum) p.set('durum', durum);
  if (q) p.set('q', q);
  if (sayfa > 1) p.set('sayfa', sayfa);
  return {
    teklifler: rows,
    durumSayisi: Object.fromEntries(sayimlar.rows.map((r) => [r.durum, r.n])),
    toplam,
    suzgecOkunmamis: okunmamisSorgu.rows[0].n,
    sayfa,
    sayfaSayisi,
    suzgec: { q, durum },
    sorguDizesi: p.toString() ? '?' + p.toString() : '',
  };
}

// Seçili teklifin ayrıntı verisi: geçmiş ve planlayıcı planı (plan yoksa / modül yoksa null)
async function ayrintiVerisi(t) {
  const gecmis = await kayit.teklifGecmisi(t.id);
  let plan = null;
  try { plan = await require('../lib/planlayici').teklifPlani(t.id); } catch (err) { console.error('Teklif planı okunamadı:', err.message); }
  return { gecmis, planlayiciPlan: plan };
}

// Liste: masaüstünde ilk satır sağda açık görünür (okundu yapılmaz; okundu, teklif kendi adresinde açılınca olur).
// Telefonda yalnız liste görünür.
router.get('/teklifler', async (req, res) => {
  const liste = await listeVerisi(req.query);
  let t = null, ayrinti = {};
  if (liste.teklifler[0]) {
    t = (await pool.query('SELECT * FROM teklifler WHERE id = $1', [liste.teklifler[0].id])).rows[0] || null;
    if (t) ayrinti = await ayrintiVerisi(t);
  }
  res.render('yonetim/teklifler', {
    baslik: 'Teklifler', ekCss: ['y-teklif'], DURUMLAR, ...liste, t, secimAdresi: false,
    hatalar: {}, form: t || {}, gecmis: [], ...ayrinti,
  });
});

// Telefonu Excel'in sayıya çevirmeyeceği biçimde yazar: 0532 123 45 67 (baştaki 0 kaybolmaz)
function telefonBicim(t) {
  const r = String(t || '').replace(/\D/g, '').replace(/^90(?=\d{10}$)/, '').replace(/^(?=\d{10}$)/, '0');
  return /^0\d{10}$/.test(r) ? `${r.slice(0, 4)} ${r.slice(4, 7)} ${r.slice(7, 9)} ${r.slice(9)}` : t;
}

router.get('/teklifler.csv', async (req, res) => {
  const { degerler, where } = teklifSuzgeci(req.query);
  const { rows } = await pool.query(`SELECT * FROM teklifler ${where} ORDER BY olusturma DESC`, degerler);
  // Geliş (timestamptz → Date) İstanbul saatiyle; etkinlik tarihi DATE sütunu ham 'YYYY-MM-DD' gelir (db/pool.js), saat dilimi
  // dönüşümü olmadan GG.AA.YYYY yazılır (ikisi de 05.03.2026 biçiminde)
  const tarih = (d) => {
    if (!d) return '';
    if (typeof d === 'string') { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d); return m ? `${m[3]}.${m[2]}.${m[1]}` : d; }
    return d.toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul' });
  };
  const basliklar = ['No', 'Geliş', 'Ad soyad', 'Firma', 'Telefon', 'E-posta', 'Etkinlik türü', 'Şehir', 'Etkinlik tarihi',
    'Gün', 'Metretül', 'Ekip desteği', 'Durum', 'Okundu', 'Mesaj', 'Yönetici notu'];
  const satirlar = rows.map((t) => [t.id, tarih(t.olusturma), t.ad_soyad, t.firma, telefonBicim(t.telefon), t.eposta,
    t.etkinlik_turu, t.sehir, tarih(t.tarih), t.gun_sayisi, t.metretul, t.kurulum ? 'İstiyor' : 'İstemiyor',
    DURUMLAR[t.durum], t.okundu ? 'Evet' : 'Hayır', t.mesaj, t.yonetici_notu]);
  const csv = '﻿' + [basliklar, ...satirlar].map((s) => s.map(csvHucre).join(';')).join('\r\n') + '\r\n';
  const gun = bugunIstanbul();
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="teklifler-${gun}.csv"`);
  res.send(csv);
});

// Günlük mesajı için teklif özeti: "No. 12 · Ad Soyad · Fuar standı, İzmir" (telefon / e-posta yazılmaz)
const teklifOzeti = (t) => `No. ${t.id} · ${t.ad_soyad} · ${t.etkinlik_turu}, ${t.sehir}`;

// Yönlendirmelerde yalnız bilinen liste süzgeci parametreleri (durum, q, sayfa) taşınır
function suzgecSorgusu(sorgu) {
  const p = new URLSearchParams();
  if (gecerliDurum(sorgu.durum)) p.set('durum', sorgu.durum);
  const q = metin(sorgu.q);
  if (q) p.set('q', q);
  const sf = sayi(sorgu.sayfa);
  if (sf > 1) p.set('sayfa', sf);
  return p.toString();
}

// Ayrıntı (/teklifler/:id): solda aynı süzgeçli liste, sağda teklif. GET yalnız gösterir (okundu durumu değişmez);
// okundu işareti CSRF korumalı POST /teklifler/:id/okundu ile yazılır (tarayıcıda yonetim.js görünür sayfada otomatik gönderir).
router.get('/teklifler/:id', async (req, res, next) => {
  const id = sayi(req.params.id);
  const { rows } = await pool.query('SELECT * FROM teklifler WHERE id = $1', [id]);
  const t = rows[0];
  if (!t) return next();
  const [liste, ayrinti] = await Promise.all([listeVerisi(req.query), ayrintiVerisi(t)]);
  res.render('yonetim/teklifler', {
    baslik: `Teklif No. ${t.id}`, ekCss: ['y-teklif'], DURUMLAR, ...liste, t, secimAdresi: true,
    hatalar: {}, form: t, ...ayrinti,
  });
});

// Teklifi "okundu" işaretle (CSRF korumalı POST: tarayıcıda ayrıntı açılınca yonetim.js X-Istek: fetch ile arka planda
// gönderir; JS kapalıysa form gönderimi süzgeci koruyarak ayrıntı sayfasına döner)
router.post('/teklifler/:id/okundu', async (req, res) => {
  const id = sayi(req.params.id);
  const arkaPlan = req.get('x-istek') === 'fetch';
  const { rows } = await pool.query('SELECT * FROM teklifler WHERE id = $1', [id]);
  const t = rows[0];
  if (!t) {
    if (arkaPlan) return res.status(404).json({ ok: false });
    bildir(req, 'Teklif bulunamadı (silinmiş olabilir).');
    return res.redirect('/yonetim/teklifler');
  }
  // AND NOT okundu: iki sekme aynı anda gönderse bile "okundu" kaydı bir kez yazılır
  const { rowCount } = await pool.query('UPDATE teklifler SET okundu = true WHERE id = $1 AND NOT okundu', [id]);
  if (rowCount) {
    await kayit.kaydet({ tur: 'teklif_okundu', mesaj: teklifOzeti(t), kullanici_id: req.session.kullanici.id, teklif_id: id });
  }
  if (arkaPlan) {
    const { rows: [s] } = await pool.query('SELECT count(*)::int AS n FROM teklifler WHERE NOT okundu');
    return res.json({ ok: true, degisti: rowCount > 0, okunmamis: s.n });
  }
  const sorgu = suzgecSorgusu(req.query);
  res.redirect(`/yonetim/teklifler/${id}${sorgu ? '?' + sorgu : ''}`);
});

// Durum ve yönetici notu (tek form: durum düğmesi ya da "Notu kaydet" ikisini birlikte kaydeder)
router.post('/teklifler/:id', teklifGuncelleKurallari, async (req, res, next) => {
  const id = sayi(req.params.id);
  const hatalar = hataNesnesi(req);
  if (Object.keys(hatalar).length) {
    const { rows } = await pool.query('SELECT * FROM teklifler WHERE id = $1', [id]);
    if (!rows[0]) return next();
    const [liste, ayrinti] = await Promise.all([listeVerisi(req.query), ayrintiVerisi(rows[0])]);
    return res.status(422).render('yonetim/teklifler', {
      baslik: `Teklif No. ${id}`, ekCss: ['y-teklif'], DURUMLAR, ...liste, t: rows[0], secimAdresi: true,
      hatalar, form: yalnizMetin(req.body), ...ayrinti,
    });
  }
  const v = matchedData(req);
  // Değişimi günlüğe yazabilmek için eski durum ve not önce okunur
  const eski = (await pool.query('SELECT * FROM teklifler WHERE id = $1', [id])).rows[0];
  if (!eski) return next();
  const yeniNot = v.yonetici_notu || null;
  await pool.query(
    'UPDATE teklifler SET durum = $1, yonetici_notu = $2, okundu = true, guncellendi = now() WHERE id = $3',
    [v.durum, yeniNot, id]);
  const kim = { kullanici_id: req.session.kullanici.id, teklif_id: id };
  if (eski.durum !== v.durum) { // aynı durum seçildiyse kayıt yok
    await kayit.kaydet({ tur: 'teklif_durum', mesaj: `${teklifOzeti(eski)}: ${DURUMLAR[eski.durum]} → ${DURUMLAR[v.durum]}`, ...kim });
  }
  if ((eski.yonetici_notu || null) !== yeniNot) { // not içeriği günlüğe yazılmaz (kişisel bilgi olabilir)
    await kayit.kaydet({ tur: 'teklif_not', mesaj: `${teklifOzeti(eski)}: yönetici notu ${yeniNot ? 'güncellendi' : 'silindi'}`, ...kim });
  }
  bildir(req, 'Teklif güncellendi.');
  const sorgu = suzgecSorgusu(req.query);
  res.redirect(`/yonetim/teklifler/${id}${sorgu ? '?' + sorgu : ''}`);
});

// Sonra bakmak için yeniden "okunmamış" yap
router.post('/teklifler/:id/okunmadi', async (req, res) => {
  const { rowCount } = await pool.query('UPDATE teklifler SET okundu = false WHERE id = $1', [sayi(req.params.id)]);
  bildir(req, rowCount ? 'Teklif okunmamış olarak işaretlendi.' : 'Teklif bulunamadı (silinmiş olabilir).');
  res.redirect('/yonetim/teklifler');
});

router.post('/teklifler/:id/sil', async (req, res) => {
  const silId = sayi(req.params.id);
  // KVKK: teklifin kişisel verisi (ad vb.) günlükte de kalmasın. Günlük satırları teklifi silmeden ÖNCE silinir
  // (teklif silinince teklif_id ON DELETE SET NULL ile boşalır, sonradan bulunamazdı). Silme olayı adsız yazılır, teklif_id taşımaz.
  // İki silme tek işlemde: biri başarısız olursa ikisi de geri alınır (günlük silinip teklif kalmasın ya da tersi)
  const baglanti = await pool.connect();
  let rowCount;
  try {
    await baglanti.query('BEGIN');
    await baglanti.query('DELETE FROM islem_kayitlari WHERE teklif_id = $1', [silId]);
    ({ rowCount } = await baglanti.query('DELETE FROM teklifler WHERE id = $1', [silId]));
    await baglanti.query('COMMIT');
  } catch (err) {
    await baglanti.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    baglanti.release();
  }
  if (rowCount) {
    gorselOnbellek.grupSil('p'); // bağlı plan CASCADE ile silindi: görüntüsü bellekten de atılır
    await kayit.kaydet({ tur: 'teklif_silindi', mesaj: `Teklif No. ${silId} silindi`, kullanici_id: req.session.kullanici.id });
  }
  bildir(req, rowCount ? 'Teklif silindi.' : 'Teklif bulunamadı (zaten silinmiş olabilir).');
  res.redirect('/yonetim/teklifler');
});

module.exports = router;
