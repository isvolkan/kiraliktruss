// Zamanlanmış temizlik: sunucu açılışında ve günde bir çalışır (server.js). Render ücretsiz plan uykudan her uyanışta
// süreci yeniden başlattığı için açılıştaki koşu asıl güvencedir.
//  1) Teklifler: KVKK aydınlatma metni (views/kvkk.ejs §6) "en fazla 2 yıl saklanır … sürenin sonunda silinir" der.
//     Gönderim tarihi 2 yılı geçen teklif, bağlı planı (CASCADE) ve ad soyad taşıyan işlem günlüğü satırlarıyla silinir.
//     Süre değişirse metin de değişmeli (test/son-kontrol.test.js ikisini karşılaştırır).
//  2) Teklife bağlanmayan eski planlar. 3) Süresi dolan ziyaretçi olay kayıtları.
const pool = require('../db/pool');
const kayit = require('./kayit');
const olay = require('./olay');
const planlayici = require('./planlayici');
const gorselOnbellek = require('./gorsel-onbellek');

const TEKLIF_SAKLAMA_YIL = 2;
const ARALIK_MS = 24 * 60 * 60 * 1000;
// Ad soyad özeti taşıyan işlem günlüğü türleri (teklif silinmişse teklif_id boşalır; yaşa göre de temizlenir)
const TEKLIF_KAYITLARI = ['teklif_geldi', 'teklif_okundu', 'teklif_durum', 'teklif_not'];

// Süresi dolan teklifleri tek işlemde siler. Dönüş: silinen teklif sayısı
async function eskiTeklifleriSil() {
  const sinir = `now() - interval '${TEKLIF_SAKLAMA_YIL} years'`;
  const c = await pool.connect();
  let hata = null;
  try {
    await c.query('BEGIN');
    const idler = (await c.query(`SELECT id FROM teklifler WHERE olusturma < ${sinir} FOR UPDATE`)).rows.map((r) => r.id);
    // Günlük satırları teklifi silmeden ÖNCE (silinince teklif_id boşalır, bulunamaz)
    await c.query(
      `DELETE FROM islem_kayitlari WHERE teklif_id = ANY($1::int[]) OR (tur = ANY($2::text[]) AND olusturuldu < ${sinir})`,
      [idler, TEKLIF_KAYITLARI]);
    const r = await c.query('DELETE FROM teklifler WHERE id = ANY($1::int[])', [idler]);
    await c.query('COMMIT');
    if (r.rowCount) gorselOnbellek.grupSil('p'); // bağlı planlar CASCADE ile silindi
    return r.rowCount;
  } catch (err) {
    hata = err;
    await c.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    c.release(hata || undefined); // hatalı bağlantı havuza geri konmaz
  }
}

// Giriş / başarısız giriş / çıkış günlüğü 90 gün saklanır (girişsiz uçtan yazılan satırlar süresiz birikmesin). Dönüş: silinen satır sayısı
const GIRIS_KAYDI_SAKLAMA_GUN = 90;
async function eskiGirisKayitlariniSil() {
  const r = await pool.query(
    `DELETE FROM islem_kayitlari WHERE tur IN ('giris', 'giris_basarisiz', 'cikis') AND olusturuldu < now() - interval '${GIRIS_KAYDI_SAKLAMA_GUN} days'`);
  return r.rowCount;
}

// Süresi (2 saat; routes/yonetim-iceaktar.js SURE) dolan içe aktarma taslakları: fotoğrafları CASCADE ile düşer. Yeni önizleme
// de siler; hiç önizleme yapılmazsa açılıştaki bu temizlik güvencedir. Dönüş: silinen taslak sayısı
async function eskiIceAktarTaslaklariniSil() {
  return (await pool.query("DELETE FROM iceaktar_taslak WHERE olusturma < now() - interval '2 hours'")).rowCount;
}

// Bütün temizlikler; biri hata verse diğerleri yine çalışır, hiçbiri fırlatmaz. Dönüş: { teklif, plan, olay, giris, taslak } (hata: null)
async function calistir() {
  const dene = async (ad, is) => {
    try { return await is(); } catch (err) { console.error(`Temizlik yapılamadı (${ad}):`, err.message); return null; }
  };
  const teklif = await dene('teklifler', eskiTeklifleriSil);
  if (teklif) {
    console.log(`Temizlik: saklama süresi (${TEKLIF_SAKLAMA_YIL} yıl) dolan ${teklif} teklif silindi.`);
    // Günlüğe kişisel veri yazılmaz: yalnız adet
    await kayit.kaydet({ tur: 'teklif_silindi', mesaj: `Saklama süresi (${TEKLIF_SAKLAMA_YIL} yıl) dolan ${teklif} teklif silindi` });
  }
  const plan = await dene('planlar', planlayici.eskiPlanlariTemizle);
  const olaySayisi = await dene('olay kayıtları', olay.temizle);
  const giris = await dene('giriş kayıtları', eskiGirisKayitlariniSil);
  const taslak = await dene('içe aktarma taslakları', eskiIceAktarTaslaklariniSil);
  return { teklif, plan, olay: olaySayisi, giris, taslak };
}

// Açılışta bir kez, sonra günde bir. Zamanlayıcı süreci açık tutmaz. Dönüş: ilk koşunun sözü
function baslat() {
  setInterval(() => { calistir(); }, ARALIK_MS).unref();
  return calistir();
}

module.exports = { TEKLIF_SAKLAMA_YIL, GIRIS_KAYDI_SAKLAMA_GUN, ARALIK_MS, eskiTeklifleriSil, eskiGirisKayitlariniSil, eskiIceAktarTaslaklariniSil, calistir, baslat };
