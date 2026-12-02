// Yönetim: çalışmalar (CRUD). Adres /yonetim/projeler olarak kalır (menüdeki adı "Çalışmalar").
// routes/yonetim.js içine bağlanır; giriş koruması, CSRF ve fotoğraflı formun çözülmesi (cokParcaliyiCoz) oradan gelir.
// Ölü "Ana sayfada göster" kutusu kaldırıldı; sitede görünme bilgisinin tek kaynağı Vitrin'dir (vitrin.sitedekiler()).
const express = require('express');
const { matchedData } = require('express-validator');
const pool = require('../db/pool');
const { imzaKontrol, hazirla, kucukHazirla } = require('../lib/gorsel');
const onbellek = require('../lib/gorsel-onbellek');
const projeFoto = require('../lib/proje-foto'); // [coklu-foto] galeri (kapak dışındaki fotoğraflar)
const kayit = require('../lib/kayit'); // işlem günlüğü
const vitrin = require('../lib/vitrin'); // "Sitede: Açılış · Şerit" rozetleri
const { metin, sayi, benzer, hataNesnesi, bildir, yalnizMetin, FOTO_EN_COK } = require('../lib/yonetim-yardim');
const { projeKurallari } = require('../validators');
const turler = require('../lib/turler'); // türler veritabanından (turler tablosu; yönetim → Türler)

const router = express.Router();
// [coklu-foto] Formdaki yardım metni için galeri sınırları
router.use('/projeler', (req, res, next) => { res.locals.fotoEnCok = FOTO_EN_COK; res.locals.projeFotoEnCok = projeFoto.PROJE_EN_COK; next(); });

// Formun ve listenin tür seçenekleri: [{ anahtar, ad }] sıraya göre (lib/turler.js). Yeni çalışmada varsayılan: fuar, yoksa ilk tür.
const turSecenekleri = () => turler.liste();
const varsayilanTur = (liste) => (liste.some((t) => t.anahtar === 'fuar') ? 'fuar' : (liste[0] && liste[0].anahtar) || '');
const LISTE_BOYU = 40; // liste kendi bölmesinde kayar; sayfa başına daha çok satır

// Yüklenen dosyayı denetler. Dönüş: { hata, alan } (alan: hatanın gösterileceği form alanı) ya da { dosya: Buffer } ya da {} (dosya seçilmemiş)
async function dosyayiDenetle(req) {
  if (req.dosyaHatasi) return { hata: req.dosyaHatasi, alan: req.dosyaHataAlani || 'gorsel' };
  if (!req.file) return {};
  if (!(await imzaKontrol(req.file.buffer))) {
    return { hata: 'Yalnız JPEG, PNG ya da WebP fotoğraf yüklenebilir; dosyanın içeriği fotoğraf değil.', alan: 'gorsel' };
  }
  return { dosya: req.file.buffer };
}

// Fotoğrafı tam + küçük boy WebP'ye çevirir; bozuk dosyada { hata } döner
async function fotografiHazirla(dosya) {
  try { return await hazirla(dosya); } catch { return { hata: 'Fotoğraf okunamadı; dosya bozuk olabilir.' }; }
}

// Hatalı gönderilen formu geri çizer (422). Yeni çalışma: id yok. Düzenleme: id ve mevcut { guncelleme, foto }
async function hataliForm(req, res, hatalar, id, mevcut) {
  const yeni = id === undefined;
  const sitede = yeni ? [] : (await vitrin.sitedekiler()).get(id) || [];
  // Canlı önizlemenin [Sitedeki] görünümü formdaki hatalı taslağı değil kayıtlı alanları kullanır
  const kayitli = yeni ? undefined
    : (await pool.query('SELECT musteri, etkinlik, sehir, yil, tur, aciklama FROM projeler WHERE id = $1', [id])).rows[0];
  const girilen = yalnizMetin(req.body);
  res.status(422).render('yonetim/proje-form', {
    baslik: yeni ? 'Yeni çalışma' : 'Çalışmayı düzenle', p: yeni ? girilen : { ...girilen, id, ...mevcut }, hatalar, yeni,
    turListe: await turSecenekleri(), sitede, kayitli, ekCss: ['y-onizleme', 'y-calisma'],
    fotolar: yeni ? [] : await projeFoto.liste(id),
  });
}

// [coklu-foto] Galeri dosyaları (fotolar alanı): içerik denetimi + proje başına sınır. Dönüş: { hata } ya da { dosyalar }
async function galeriDenetle(req, mevcutSayi = 0) {
  const g = await projeFoto.denetle(req.files && req.files.fotolar);
  if (g.hata) return g;
  if (mevcutSayi + g.dosyalar.length > projeFoto.PROJE_EN_COK) {
    return { hata: `Bir çalışmada kapak dışında en fazla ${projeFoto.PROJE_EN_COK} fotoğraf olabilir (şu an ${mevcutSayi}).` };
  }
  return g;
}

// Tek bağlantıda işlem (transaction): fn(istemci) hata verirse hiçbir şey yazılmaz
async function islemde(fn) {
  const istemci = await pool.connect();
  try {
    await istemci.query('BEGIN');
    const sonuc = await fn(istemci);
    await istemci.query('COMMIT');
    return sonuc;
  } catch (err) {
    await istemci.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    istemci.release();
  }
}

// Doğrulamadan sonra, kayıttan önce silinen tür: projeler'deki tek yabancı anahtar türdür (23503). Form anlaşılır hatayla döner.
function silinenTur(req, res, err, id, mevcut) {
  if (err.code !== '23503') throw err;
  turler.temizle(); // bellekteki liste eskimiş: formda silinen tür görünmesin
  return hataliForm(req, res, { tur: 'Seçtiğiniz tür bu arada silinmiş. Başka bir tür seçin.' }, id, mevcut);
}

// Günlük mesajı için çalışma özeti: "No. 5 · Müşteri · Etkinlik"
const calismaOzeti = (id, p) => ['No. ' + id, p.musteri, p.etkinlik].filter(Boolean).join(' · ');

router.get('/projeler', async (req, res) => {
  const q = metin(req.query.q);
  const yil = sayi(req.query.yil);
  const turListe = await turSecenekleri();
  const tur = turListe.some((t) => t.anahtar === metin(req.query.tur)) ? metin(req.query.tur) : '';

  // Süzgeçlerden WHERE koşulu kurulur; değerler her zaman parametre ($1, $2...) olarak gider
  const kosullar = [];
  const degerler = [];
  if (q) { degerler.push(benzer(q)); kosullar.push(`(musteri ILIKE $${degerler.length} OR etkinlik ILIKE $${degerler.length} OR sehir ILIKE $${degerler.length})`); }
  if (yil) { degerler.push(yil); kosullar.push(`yil = $${degerler.length}`); }
  if (tur) { degerler.push(tur); kosullar.push(`tur = $${degerler.length}`); }
  const where = kosullar.length ? 'WHERE ' + kosullar.join(' AND ') : '';

  const toplam = (await pool.query(`SELECT count(*)::int AS n FROM projeler ${where}`, degerler)).rows[0].n;
  const sayfaSayisi = Math.max(1, Math.ceil(toplam / LISTE_BOYU));
  const sayfa = Math.min(sayi(req.query.sayfa) || 1, sayfaSayisi);
  const [{ rows }, yillarSonuc, sitedekiler, turSonuc] = await Promise.all([
    pool.query(
      `SELECT id, musteri, etkinlik, sehir, yil, tur, guncelleme, gorsel IS NOT NULL AS foto
       FROM projeler ${where} ORDER BY id DESC LIMIT ${LISTE_BOYU} OFFSET ${(sayfa - 1) * LISTE_BOYU}`, degerler),
    pool.query('SELECT DISTINCT yil FROM projeler WHERE yil IS NOT NULL ORDER BY yil DESC'),
    vitrin.sitedekiler(),
    pool.query('SELECT tur, count(*)::int AS n FROM projeler GROUP BY tur'),
  ]);
  const yillar = yillarSonuc.rows.map((r) => r.yil);
  const turSayisi = Object.fromEntries(turSonuc.rows.map((r) => [r.tur, r.n]));

  res.render('yonetim/projeler', {
    baslik: 'Çalışmalar', projeler: rows, toplam, sayfa, sayfaSayisi, yillar, turListe, turSayisi, sitedekiler,
    suzgec: { q, yil: yil || '', tur },
    ekCss: ['y-calisma'],
  });
});

// Yeni çalışma: yıl bu yıl, tür varsayılan türle dolu gelir
router.get('/projeler/yeni', async (req, res) => {
  const turListe = await turSecenekleri();
  res.render('yonetim/proje-form', {
    baslik: 'Yeni çalışma', p: { tur: varsayilanTur(turListe), yil: new Date().getFullYear() }, hatalar: {}, yeni: true, turListe, sitede: [],
    ekCss: ['y-onizleme', 'y-calisma'],
  });
});

router.post('/projeler', projeKurallari, async (req, res) => {
  const hatalar = hataNesnesi(req);
  const { hata, alan, dosya } = await dosyayiDenetle(req);
  const galeri = hata ? { dosyalar: [] } : await galeriDenetle(req);
  if (galeri.hata) hatalar.fotolar = galeri.hata;
  // [coklu-foto] Kapak seçilmediyse galerinin ilk fotoğrafı kapak olur
  let kapak = dosya;
  let ekler = galeri.dosyalar || [];
  if (!kapak && ekler.length) { kapak = ekler[0].buffer; ekler = ekler.slice(1); }
  if (hata) hatalar[alan] = hata;
  else if (!kapak && !galeri.hata) hatalar.gorsel = 'Bir fotoğraf seçin (JPEG, PNG ya da WebP, en fazla 3 MB).';
  // Fotoğraf yalnız diğer alanlar doğruysa işlenir (işleme birkaç yüz ms sürer)
  const foto = Object.keys(hatalar).length ? null : await fotografiHazirla(kapak);
  if (foto && foto.hata) hatalar.gorsel = foto.hata;
  const ekFoto = Object.keys(hatalar).length ? null : await projeFoto.hazirlaHepsi(ekler);
  if (ekFoto && ekFoto.hata) hatalar.fotolar = ekFoto.hata;
  if (Object.keys(hatalar).length) return hataliForm(req, res, hatalar);
  const v = matchedData(req);
  let rows;
  try {
    // Çalışma ve galerisi birlikte yazılır: biri olmazsa hiçbiri olmaz
    rows = await islemde(async (istemci) => {
      const r = await istemci.query(
        `INSERT INTO projeler (musteri, etkinlik, sehir, yil, tur, aciklama, gorsel, gorsel_kucuk, gorsel_tip)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [v.musteri, v.etkinlik || '', v.sehir || null, v.yil || null, v.tur, v.aciklama || null,
          foto.tam, foto.kucuk, foto.tur]
      );
      await projeFoto.ekle(istemci, r.rows[0].id, ekFoto.fotolar);
      return r.rows;
    });
  } catch (err) { return silinenTur(req, res, err); }
  await kayit.kaydet({ tur: 'proje_eklendi', mesaj: calismaOzeti(rows[0].id, v), kullanici_id: req.session.kullanici.id, proje_id: rows[0].id });
  bildir(req, `Çalışma eklendi (No. ${rows[0].id}${ekFoto.fotolar.length ? `, ${ekFoto.fotolar.length + 1} fotoğraf` : ''}).`);
  res.redirect('/yonetim/projeler');
});

router.get('/projeler/:id/duzenle', async (req, res, next) => {
  const id = sayi(req.params.id);
  const [{ rows }, sitedekiler] = await Promise.all([
    pool.query(
      `SELECT id, musteri, etkinlik, sehir, yil, tur, aciklama, guncelleme, gorsel IS NOT NULL AS foto
       FROM projeler WHERE id = $1`, [id]),
    vitrin.sitedekiler(),
  ]);
  if (!rows[0]) return next();
  res.render('yonetim/proje-form', {
    baslik: 'Çalışmayı düzenle', p: rows[0], hatalar: {}, yeni: false, turListe: await turSecenekleri(), sitede: sitedekiler.get(id) || [],
    ekCss: ['y-onizleme', 'y-calisma'], fotolar: await projeFoto.liste(id),
  });
});

router.post('/projeler/:id', projeKurallari, async (req, res, next) => {
  const id = sayi(req.params.id);
  const mevcut = (await pool.query('SELECT guncelleme, gorsel IS NOT NULL AS foto FROM projeler WHERE id = $1', [id])).rows[0];
  if (!mevcut) return next();
  const hatalar = hataNesnesi(req);
  const { hata, alan, dosya } = await dosyayiDenetle(req);
  if (hata) hatalar[alan] = hata;
  // [coklu-foto] Yeni galeri fotoğrafları sona eklenir. Kapağı olmayan eski çalışmada ilk fotoğraf kapak olur.
  const galeri = hata ? { dosyalar: [] } : await galeriDenetle(req, await projeFoto.sayi(id));
  if (galeri.hata) hatalar.fotolar = galeri.hata;
  let kapak = dosya;
  let ekler = galeri.dosyalar || [];
  if (!kapak && !mevcut.foto && ekler.length) { kapak = ekler[0].buffer; ekler = ekler.slice(1); }
  const foto = kapak && !Object.keys(hatalar).length ? await fotografiHazirla(kapak) : null;
  if (foto && foto.hata) hatalar.gorsel = foto.hata;
  const ekFoto = Object.keys(hatalar).length ? null : await projeFoto.hazirlaHepsi(ekler);
  if (ekFoto && ekFoto.hata) hatalar.fotolar = ekFoto.hata;
  if (Object.keys(hatalar).length) return hataliForm(req, res, hatalar, id, mevcut);
  const v = matchedData(req);
  // Yeni fotoğraf seçilmediyse eskisi korunur (COALESCE: boş gelen değer yerine sütunun kendisi)
  try {
    await islemde(async (istemci) => {
      await istemci.query(
        `UPDATE projeler SET musteri = $1, etkinlik = $2, sehir = $3, yil = $4, tur = $5, aciklama = $6,
           gorsel = COALESCE($7, gorsel), gorsel_kucuk = COALESCE($8, gorsel_kucuk), gorsel_tip = COALESCE($9, gorsel_tip),
           guncelleme = now()
         WHERE id = $10`,
        [v.musteri, v.etkinlik || '', v.sehir || null, v.yil || null, v.tur, v.aciklama || null,
          foto ? foto.tam : null, foto ? foto.kucuk : null, foto ? foto.tur : null, id]
      );
      await projeFoto.ekle(istemci, id, ekFoto.fotolar);
    });
  } catch (err) { return silinenTur(req, res, err, id, mevcut); }
  onbellek.sil(id);
  await kayit.kaydet({ tur: 'proje_guncellendi', mesaj: calismaOzeti(id, v), kullanici_id: req.session.kullanici.id, proje_id: id });
  bildir(req, ekFoto.fotolar.length ? `Çalışma güncellendi; galeriye ${ekFoto.fotolar.length} fotoğraf eklendi.` : 'Çalışma güncellendi.');
  res.redirect('/yonetim/projeler');
});

// ---- [coklu-foto] Galeri: fotoğraf sil, kapak yap. İkisi de düzenleme sayfasına döner. ----
const duzenleAdresi = (id) => `/yonetim/projeler/${id}/duzenle`;

router.post('/projeler/:id/fotolar/:fotoId/sil', async (req, res) => {
  const id = sayi(req.params.id);
  const fotoId = sayi(req.params.fotoId);
  const { rowCount, rows } = await pool.query(
    `WITH s AS (DELETE FROM proje_fotolar WHERE id = $1 AND proje_id = $2 RETURNING proje_id)
     SELECT p.musteri, p.etkinlik FROM s JOIN projeler p ON p.id = s.proje_id`, [fotoId, id]);
  if (rowCount) {
    await kayit.kaydet({ tur: 'proje_guncellendi', mesaj: calismaOzeti(id, rows[0]) + ' · galeriden fotoğraf silindi', kullanici_id: req.session.kullanici.id, proje_id: id });
  }
  bildir(req, rowCount ? 'Fotoğraf silindi.' : 'Fotoğraf bulunamadı (zaten silinmiş olabilir).');
  res.redirect(duzenleAdresi(id));
});

// Kapak yap: seçilen galeri fotoğrafı kapağa geçer, eski kapak onun yerine galeriye iner (yeni satır: galeri satırlarının
// baytları hiç değişmez, adresleri önbellekte güvenle kalır). Tek işlem; projeler satırı kilitlenir (eşzamanlı iki tıklama).
router.post('/projeler/:id/fotolar/:fotoId/kapak', async (req, res) => {
  const id = sayi(req.params.id);
  const fotoId = sayi(req.params.fotoId);
  const sonuc = await islemde(async (istemci) => {
    const p = (await istemci.query(
      'SELECT musteri, etkinlik, gorsel, gorsel_kucuk, gorsel_tip FROM projeler WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!p) return null;
    const f = (await istemci.query(
      'DELETE FROM proje_fotolar WHERE id = $1 AND proje_id = $2 RETURNING gorsel, gorsel_kucuk, gorsel_tip, sira', [fotoId, id])).rows[0];
    if (!f) return null;
    if (p.gorsel) {
      // Eski kayıtlarda küçük boy henüz üretilmemiş olabilir
      const kucuk = p.gorsel_kucuk || await kucukHazirla(p.gorsel);
      await istemci.query(
        'INSERT INTO proje_fotolar (proje_id, gorsel, gorsel_kucuk, gorsel_tip, sira) VALUES ($1, $2, $3, $4, $5)',
        [id, p.gorsel, kucuk, p.gorsel_tip || 'image/jpeg', f.sira]);
    }
    await istemci.query(
      'UPDATE projeler SET gorsel = $1, gorsel_kucuk = $2, gorsel_tip = $3, guncelleme = now() WHERE id = $4',
      [f.gorsel, f.gorsel_kucuk, f.gorsel_tip, id]);
    return p;
  });
  if (sonuc) {
    onbellek.sil(id);
    await kayit.kaydet({ tur: 'proje_guncellendi', mesaj: calismaOzeti(id, sonuc) + ' · kapak fotoğrafı değişti', kullanici_id: req.session.kullanici.id, proje_id: id });
  }
  bildir(req, sonuc ? 'Kapak fotoğrafı değişti.' : 'Fotoğraf bulunamadı (zaten silinmiş olabilir).');
  res.redirect(duzenleAdresi(id));
});

router.post('/projeler/:id/sil', async (req, res) => {
  const silId = sayi(req.params.id);
  const { rowCount, rows } = await pool.query('DELETE FROM projeler WHERE id = $1 RETURNING musteri, etkinlik', [silId]);
  onbellek.sil(silId);
  // Satır silindiği için proje_id yazılmaz; ad mesajda kalır
  if (rowCount) await kayit.kaydet({ tur: 'proje_silindi', mesaj: calismaOzeti(silId, rows[0]), kullanici_id: req.session.kullanici.id });
  bildir(req, rowCount ? 'Çalışma silindi.' : 'Çalışma bulunamadı (zaten silinmiş olabilir).');
  res.redirect('/yonetim/projeler');
});

module.exports = router;
