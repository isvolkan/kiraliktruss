// Yönetim: toplu içe aktarma (/yonetim/iceaktar). Eski çalışmalar CSV + fotoğraflarla birlikte eklenir.
// routes/yonetim.js içine bağlanır: giriş koruması, CSRF ve çok parçalı formun çözülmesi (cokParcaliyiCoz: csv + fotolar) oradan.
// Akış: 1) GET formu  2) POST /iceaktar → ÖNİZLEME: CSV okunur, satırlar denetlenir (bilinmeyen tür, eksik fotoğraf, geçersiz yıl …).
// Hiç hata yoksa fotoğraflar WebP'ye çevrilip iceaktar_taslak* tablolarına yazılır (dosya sistemine hiçbir şey yazılmaz; dosya
// adları yalnız eşleştirme ve ekranda kullanılır) ve rastgele belirteçle onay düğmesi gösterilir. Hata varsa onay düğmesi yoktur.
// 3) POST /iceaktar/onayla → taslak TEK İŞLEMDE (transaction) çalışmalara dönüşür: bir satır bile yazılamazsa hiçbiri yazılmaz.
// Taslak yalnız onu oluşturan yöneticinindir ve 2 saat geçerlidir.
const crypto = require('crypto');
const express = require('express');
const pool = require('../db/pool');
const kayit = require('../lib/kayit');
const turler = require('../lib/turler');
const projeFoto = require('../lib/proje-foto');
const iceaktar = require('../lib/iceaktar');
const { bildir, ICEAKTAR_FOTO_EN_COK } = require('../lib/yonetim-yardim');

const router = express.Router();
const SURE = "interval '2 hours'";

const sayfa = (res, ek = {}, durum = 200) => res.status(durum).render('yonetim/iceaktar', {
  baslik: 'Toplu içe aktar', ekCss: ['y-calisma', 'y-iceaktar'], genelHatalar: [], uyarilar: [], satirlar: null,
  belirtec: null, fotoEnCok: ICEAKTAR_FOTO_EN_COK, satirEnCok: iceaktar.SATIR_EN_COK, ...ek,
});

router.get('/iceaktar', (req, res) => sayfa(res));

// Örnek CSV: Excel TR ile açılınca sütunlar doğru ayrılsın (';' + BOM)
router.get('/iceaktar/ornek.csv', async (req, res) => {
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', 'attachment; filename="ornek-calismalar.csv"');
  res.send(iceaktar.ornekCsv(await turler.liste()));
});

// Önizleme
router.post('/iceaktar', async (req, res) => {
  const genelHatalar = [];
  const uyarilar = [];
  if (req.dosyaHatasi) genelHatalar.push(req.dosyaHatasi);
  const csvDosya = req.files && req.files.csv && req.files.csv[0];
  const fotoDosyalari = (req.files && req.files.fotolar) || [];
  if (!csvDosya && !req.dosyaHatasi) genelHatalar.push('Bir CSV dosyası seçin.');
  if (genelHatalar.length) return sayfa(res, { genelHatalar }, 422);

  const okunan = iceaktar.csvOku(csvDosya.buffer);
  if (okunan.hata) return sayfa(res, { genelHatalar: [okunan.hata] }, 422);
  if (okunan.bilinmeyenBasliklar.length) uyarilar.push(`Tanınmayan sütunlar yok sayıldı: ${okunan.bilinmeyenBasliklar.join(', ')}.`);

  // Fotoğraflar: içerik denetimi (tek fotoğraflı formla aynı), aynı adlı iki dosya olmasın
  const denetim = await projeFoto.denetle(fotoDosyalari);
  // Bozuk dosyada satır denetimine geçilmez: yoksa bütün satırlar "Eksik fotoğraf" görünürdü
  if (denetim.hata) return sayfa(res, { genelHatalar: [denetim.hata], uyarilar }, 422);
  const { dosyalar } = denetim;
  const adlar = new Map();
  for (const d of dosyalar) {
    const k = iceaktar.anahtar(d.ad);
    if (!d.ad) genelHatalar.push('Adı okunamayan bir fotoğraf dosyası var.');
    else if (adlar.has(k)) genelHatalar.push(`Aynı adla iki fotoğraf yüklendi: ${d.ad}`);
    else adlar.set(k, d);
  }

  const satirlar = iceaktar.satirlariDenetle(okunan.satirlar, await turler.liste({ taze: true }), [...adlar.values()].map((d) => d.ad));
  const kullanilan = new Set(satirlar.flatMap((s) => s.fotolar.map(iceaktar.anahtar)));
  const fazla = [...adlar.values()].filter((d) => !kullanilan.has(iceaktar.anahtar(d.ad))).map((d) => d.ad);
  if (fazla.length) uyarilar.push(`CSV'de geçmeyen ${fazla.length} fotoğraf eklenmeyecek: ${fazla.slice(0, 8).join(', ')}${fazla.length > 8 ? ' …' : ''}`);
  const hataliSayi = satirlar.filter((s) => s.hatalar.length).length;
  if (hataliSayi || genelHatalar.length) return sayfa(res, { satirlar, genelHatalar, uyarilar }, 422);

  // Hata yok: kullanılan fotoğraflar işlenir (sırayla) ve taslağa yazılır
  const sira = new Map(); // anahtar → taslak fotoğraf sırası
  const islenen = [];
  for (const [k, d] of adlar) {
    if (!kullanilan.has(k)) continue;
    const h = await projeFoto.hazirlaHepsi([d]);
    if (h.hata) return sayfa(res, { satirlar, genelHatalar: [h.hata], uyarilar }, 422);
    sira.set(k, islenen.length + 1);
    islenen.push({ ad: d.ad, ...h.fotolar[0] });
  }
  const belirtec = crypto.randomBytes(16).toString('hex');
  const kayitSatirlari = satirlar.map((s) => ({ ...s.deger, fotolar: s.fotolar.map((ad) => sira.get(iceaktar.anahtar(ad))) }));
  const kullaniciId = req.session.kullanici.id;
  const istemci = await pool.connect();
  try {
    await istemci.query('BEGIN');
    // Eski taslaklar: süresi dolanlar ve bu yöneticinin önceki önizlemesi
    await istemci.query(`DELETE FROM iceaktar_taslak WHERE olusturma < now() - ${SURE} OR kullanici_id = $1`, [kullaniciId]);
    await istemci.query('INSERT INTO iceaktar_taslak (belirtec, kullanici_id, satirlar) VALUES ($1, $2, $3)',
      [belirtec, kullaniciId, JSON.stringify(kayitSatirlari)]);
    for (const [i, f] of islenen.entries()) {
      await istemci.query('INSERT INTO iceaktar_taslak_foto (belirtec, sira, ad, gorsel, gorsel_kucuk) VALUES ($1, $2, $3, $4, $5)',
        [belirtec, i + 1, f.ad, f.tam, f.kucuk]);
    }
    await istemci.query('COMMIT');
  } catch (err) {
    await istemci.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    istemci.release();
  }
  sayfa(res, { satirlar, uyarilar, belirtec });
});

// Onay: taslak tek işlemde çalışmalara dönüşür
router.post('/iceaktar/onayla', async (req, res) => {
  const belirtec = typeof req.body.belirtec === 'string' && /^[0-9a-f]{32}$/.test(req.body.belirtec) ? req.body.belirtec : '';
  const kullaniciId = req.session.kullanici.id;
  const istemci = await pool.connect();
  let eklenen = [];
  try {
    await istemci.query('BEGIN');
    // FOR UPDATE: aynı önizleme iki kez onaylanırsa ikincisi birincinin bitmesini bekler, sonra taslağı bulamaz
    const t = (await istemci.query(
      `SELECT satirlar FROM iceaktar_taslak WHERE belirtec = $1 AND kullanici_id = $2 AND olusturma > now() - ${SURE} FOR UPDATE`,
      [belirtec, kullaniciId])).rows[0];
    if (!t) {
      await istemci.query('ROLLBACK');
      return sayfa(res, { hataBaslik: 'İçe aktarılamadı', genelHatalar: ['Bu önizleme bulunamadı: zaten eklenmiş ya da süresi (2 saat) dolmuş olabilir. Dosyaları yeniden yükleyin.'] }, 409);
    }
    for (const s of t.satirlar) {
      const [kapak, ...ekler] = s.fotolar;
      // Fotoğraf baytları Node'a taşınmadan taslaktan kopyalanır
      const { rows } = await istemci.query(
        `INSERT INTO projeler (musteri, etkinlik, sehir, yil, tur, aciklama, gorsel, gorsel_kucuk, gorsel_tip)
         SELECT $1, $2, $3, $4, $5, $6, f.gorsel, f.gorsel_kucuk, 'image/webp'
           FROM iceaktar_taslak_foto f WHERE f.belirtec = $7 AND f.sira = $8
         RETURNING id`,
        [s.musteri, s.etkinlik || '', s.sehir, s.yil, s.tur, s.aciklama, belirtec, kapak]);
      if (!rows[0]) throw new Error('taslak fotoğrafı yok');
      const id = rows[0].id;
      for (const [i, fs] of ekler.entries()) {
        await istemci.query(
          `INSERT INTO proje_fotolar (proje_id, gorsel, gorsel_kucuk, gorsel_tip, sira)
           SELECT $1, f.gorsel, f.gorsel_kucuk, 'image/webp', $2 FROM iceaktar_taslak_foto f WHERE f.belirtec = $3 AND f.sira = $4`,
          [id, i + 1, belirtec, fs]);
      }
      eklenen.push({ id, musteri: s.musteri });
    }
    await istemci.query('DELETE FROM iceaktar_taslak WHERE belirtec = $1', [belirtec]);
    await istemci.query('COMMIT');
  } catch (err) {
    await istemci.query('ROLLBACK').catch(() => {});
    eklenen = [];
    // 23503: önizlemeden sonra bir tür silinmiş (projeler.tur yabancı anahtarı). Hiçbir satır yazılmadı.
    if (err.code === '23503') {
      turler.temizle();
      return sayfa(res, { hataBaslik: 'İçe aktarılamadı', genelHatalar: ['Önizlemeden sonra kullanılan bir tür silinmiş; hiçbir çalışma eklenmedi. Dosyaları yeniden yükleyin.'] }, 409);
    }
    throw err;
  } finally {
    istemci.release();
  }
  await kayit.kaydet({ tur: 'proje_eklendi', mesaj: `Toplu içe aktarma: ${eklenen.length} çalışma (No. ${eklenen[0].id}–${eklenen[eklenen.length - 1].id})`, kullanici_id: kullaniciId });
  bildir(req, `${eklenen.length} çalışma içe aktarıldı.`);
  res.redirect('/yonetim/projeler');
});

module.exports = router;
