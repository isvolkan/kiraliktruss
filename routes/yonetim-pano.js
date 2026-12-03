// Yönetim: pano (/yonetim). routes/yonetim.js içine bağlanır; giriş koruması, CSRF ve menü değişkenleri oradan gelir.
// Bölümler: bekleyen teklif levhası, bu hafta satırı, TAKİPTE tablosu, SON İŞLEMLER, SİTEDE ŞU AN (açılışta
// seçilen fotoğraflar), PLANLAYICI durumu, ZİYARET · 7 GÜN çubukları.
const express = require('express');
const pool = require('../db/pool');
const kayit = require('../lib/kayit'); // işlem günlüğü
const olay = require('../lib/olay'); // ziyaretçi olay günlüğü
const vitrin = require('../lib/vitrin'); // yalnız okuma: hero()
const { TEKLIF_DURUMLARI: DURUMLAR } = require('../validators');

const router = express.Router();
const BUGUN_SQL = "(now() AT TIME ZONE 'Europe/Istanbul')::date";

// Planlayıcı özeti: açık mı, kaç profil, stok. Modül / tablo yoksa null (panel "okunamadı" der, bağlantı yine çalışır).
async function planlayiciDurumu() {
  try {
    const m = require('../lib/planlayici');
    if (m && typeof m.ayarlar === 'function') {
      const a = await m.ayarlar();
      return { acik: !!a.acik, profil: (a.profiller || []).length, stok: a.stok, varsayilan: !!a.varsayilan };
    }
  } catch (err) {
    if (err.code !== 'MODULE_NOT_FOUND') console.error('Planlayıcı durumu okunamadı:', err.message);
  }
  return null;
}

router.get('/', async (req, res) => {
  const [
    bekleyenSorgu,
    teklifOzetSorgu,
    takipteSorgu,
    sonKayitlar,
    olayOzeti,
    yediGun,
    vitrinHero,
    planlayici,
  ] = await Promise.all([
    pool.query(
      `SELECT t.id, t.ad_soyad, t.firma, t.telefon, t.etkinlik_turu, t.sehir, t.tarih, t.metretul, t.durum, t.okundu, t.olusturma,
              EXISTS (SELECT 1 FROM planlayici_planlar p WHERE p.teklif_id = t.id) AS plan_var
       FROM teklifler t
       WHERE t.durum = 'yeni' OR NOT t.okundu
       ORDER BY t.okundu ASC, t.olusturma DESC
       LIMIT 8`),
    pool.query(
      `SELECT count(*) FILTER (WHERE durum = 'yeni' OR NOT okundu)::int AS bekleyen,
              count(*) FILTER (WHERE durum IN ('arandi', 'teklif_verildi'))::int AS takipte,
              max(olusturma) AS son_olusturma,
              count(*) FILTER (WHERE (olusturma AT TIME ZONE 'Europe/Istanbul')::date > ${BUGUN_SQL} - 7)::int AS hafta
       FROM teklifler`),
    pool.query(
      `SELECT t.id, t.ad_soyad, t.firma, t.telefon, t.etkinlik_turu, t.sehir, t.tarih, t.metretul, t.durum, t.olusturma,
              EXISTS (SELECT 1 FROM planlayici_planlar p WHERE p.teklif_id = t.id) AS plan_var
       FROM teklifler t
       WHERE t.durum IN ('arandi', 'teklif_verildi')
       ORDER BY (t.tarih < ${BUGUN_SQL}) ASC,
                CASE WHEN t.tarih >= ${BUGUN_SQL} THEN t.tarih END ASC,
                t.tarih DESC, t.olusturma DESC
       LIMIT 8`),
    // Son işlemler: rutin giriş / çıkış / okundu kayıtları gizli (İşlemlerim sekmesinin varsayılanı gibi)
    pool.query(`SELECT k.id, k.tur, k.mesaj, k.teklif_id, k.proje_id, k.olusturuldu FROM islem_kayitlari k
                WHERE k.tur NOT IN ('giris', 'cikis', 'teklif_okundu') ORDER BY k.olusturuldu DESC, k.id DESC LIMIT 12`).then((r) => r.rows),
    olay.ozet(),
    olay.yediGun(),
    vitrin.hero().catch((err) => { console.error('Pano vitrin okunamadı:', err.message); return []; }),
    planlayiciDurumu(),
  ]);

  const teklifOzet = teklifOzetSorgu.rows[0];
  res.render('yonetim/pano', {
    baslik: 'Pano',
    ekCss: ['y-pano'],
    DURUMLAR,
    bekleyen: bekleyenSorgu.rows,
    bekleyenToplam: teklifOzet.bekleyen,
    sonTeklif: teklifOzet.son_olusturma ? { olusturma: teklifOzet.son_olusturma } : null,
    haftaTeklif: teklifOzet.hafta,
    takipte: takipteSorgu.rows, // en çok 8 satır
    takipteToplam: teklifOzet.takipte,
    acilisKareleri: vitrinHero || [], // yalnız dolu açılış yuvaları (en çok 5)
    planlayici,
    olayOzeti,
    yediGun,
    sonIslemler: sonKayitlar,
  });
});

module.exports = router;
