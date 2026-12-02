// İşlem günlüğü: yönetim panelinde "kim, ne zaman, ne yaptı" kaydı (islem_kayitlari tablosu).
// kaydet() ana işi asla bozmaz: hata olursa fırlatmaz, yalnız konsola yazar.
// Kişisel veri kuralı: mesajlara ziyaretçinin telefonu / e-postası ve şifre yazılmaz (ad soyad + etkinlik özeti yeter).
const pool = require('../db/pool');

// Olay türleri. etiket: ekranda görünen ad; renk: yonetim.css'deki y-tur-* sınıfı
const TURLER = {
  teklif_geldi:       { etiket: 'Yeni teklif',            renk: 'mavi' },
  teklif_okundu:      { etiket: 'Teklif okundu',          renk: 'gri' },
  teklif_durum:       { etiket: 'Teklif durumu',          renk: 'sari' },
  teklif_not:         { etiket: 'Teklif notu',            renk: 'sari' },
  teklif_silindi:     { etiket: 'Teklif silindi',         renk: 'kirmizi' },
  proje_eklendi:      { etiket: 'Proje eklendi',          renk: 'yesil' },
  proje_guncellendi:  { etiket: 'Proje güncellendi',      renk: 'yesil' },
  proje_silindi:      { etiket: 'Proje silindi',          renk: 'kirmizi' },
  tur_eklendi:        { etiket: 'Tür eklendi',            renk: 'yesil' },
  tur_guncellendi:    { etiket: 'Tür güncellendi',        renk: 'yesil' },
  tur_silindi:        { etiket: 'Tür silindi',            renk: 'kirmizi' },
  vitrin_guncellendi: { etiket: 'Vitrin güncellendi',     renk: 'yesil' },
  planlayici_ayari:   { etiket: 'Planlayıcı ayarı',       renk: 'sari' },
  olay_ayari:         { etiket: 'Olay ayarı',             renk: 'sari' },
  giris:              { etiket: 'Giriş',                  renk: 'gri' },
  giris_basarisiz:    { etiket: 'Başarısız giriş',        renk: 'kirmizi' },
  sifre_degisti:      { etiket: 'Şifre değişti',          renk: 'sari' },
  cikis:              { etiket: 'Çıkış',                  renk: 'gri' },
};

// "kemal@admin.com" → "k***@admin.com" (başarısız girişte kimin denendiği anlaşılsın, tamamı saklanmasın).
// Girişsiz uçtan gelen metin panele basıldığı için biçim denetlenir: geçerli e-posta biçiminde değilse metin hiç yazılmaz
// ("x@ Şifreniz sıfırlandı…" gibi aldatıcı cümleler panele girmesin); alan adı yalnız [a-z0-9.-] ve en çok 30 karakter.
const ALAN_ADI_UZUNLUK = 30;
function epostaMaskele(eposta) {
  const s = String(eposta || '').trim();
  if (!s) return '(boş)';
  const m = /^([^\s@]{1,100})@([a-z0-9][a-z0-9.-]{0,252})$/i.exec(s);
  if (!m) return '(geçersiz e-posta)';
  const alan = m[2].toLowerCase();
  return m[1][0] + '***@' + (alan.length > ALAN_ADI_UZUNLUK ? alan.slice(0, ALAN_ADI_UZUNLUK) + '…' : alan);
}

// Başarısız giriş kaydı saatlik tavanı (girişsiz uçtan yazıldığı için tablo şişirilemesin; bkz. GUVENLIK.md T2).
// Sayaç bellektedir (tek süreç); tavan aşılınca kayıt atlanır, pencere bitince tek özet satırı yazılır. Değişken her çağrıda okunur.
const SAAT_MS = 60 * 60 * 1000;
const basarisizGiris = { basla: 0, yazilan: 0, atlanan: 0 };
function basarisizTavani() {
  const n = Number(process.env.GIRIS_KAYIT_SAATLIK_TAVAN);
  return Number.isInteger(n) && n > 0 ? n : 100;
}
// Dönüş: bu başarısız giriş yazılsın mı? Yeni pencerede önceki pencerenin atlanan sayısı bir özet satırı olarak yazılır.
async function basarisizGirisYazilsinMi(simdi = Date.now()) {
  if (simdi - basarisizGiris.basla >= SAAT_MS) {
    const atlanan = basarisizGiris.atlanan;
    Object.assign(basarisizGiris, { basla: simdi, yazilan: 0, atlanan: 0 });
    if (atlanan > 0) {
      await pool.query(`INSERT INTO islem_kayitlari (tur, mesaj) VALUES ('giris_basarisiz', $1)`,
        [`Son 1 saatte ${atlanan} başarısız giriş denemesi daha (günlük tavanı nedeniyle tek tek yazılmadı)`]);
    }
  }
  if (basarisizGiris.yazilan >= basarisizTavani()) { basarisizGiris.atlanan++; return false; }
  basarisizGiris.yazilan++;
  return true;
}
function basarisizGirisSifirla() { Object.assign(basarisizGiris, { basla: 0, yazilan: 0, atlanan: 0 }); }

// Yeni kayıt ekler. Başarılıysa true, her türlü hatada false döner (fırlatmaz).
async function kaydet({ tur, mesaj, kullanici_id = null, teklif_id = null, proje_id = null } = {}) {
  try {
    if (!Object.hasOwn(TURLER, tur)) throw new Error('bilinmeyen tür: ' + tur);
    if (tur === 'giris_basarisiz' && !(await basarisizGirisYazilsinMi())) return false;
    await pool.query(
      `INSERT INTO islem_kayitlari (tur, mesaj, kullanici_id, teklif_id, proje_id) VALUES ($1, $2, $3, $4, $5)`,
      [tur, String(mesaj || TURLER[tur].etiket).slice(0, 300), kullanici_id || null, teklif_id || null, proje_id || null]
    );
    return true;
  } catch (err) {
    console.error('İşlem kaydı yazılamadı:', err.message);
    return false;
  }
}

// Ortak SELECT: kullanıcı e-postası (kimin yaptığı) tabloya katılır
const SECIM = `SELECT k.id, k.tur, k.mesaj, k.teklif_id, k.proje_id, k.olusturuldu, u.eposta AS kullanici
               FROM islem_kayitlari k LEFT JOIN kullanicilar u ON u.id = k.kullanici_id`;

// Tam liste: isteğe bağlı tür süzgeci + sayfalama. Dönüş: { satirlar, toplam, sayfa, sayfaSayisi }
async function liste({ tur = '', sayfa = 1, sayfaBoyu = 30 } = {}) {
  const degerler = [];
  let where = '';
  if (Object.hasOwn(TURLER, tur)) { degerler.push(tur); where = 'WHERE k.tur = $1'; }
  const toplam = (await pool.query(`SELECT count(*)::int AS n FROM islem_kayitlari k ${where}`, degerler)).rows[0].n;
  const sayfaSayisi = Math.max(1, Math.ceil(toplam / sayfaBoyu));
  sayfa = Math.min(Math.max(parseInt(sayfa, 10) || 1, 1), sayfaSayisi);
  const { rows } = await pool.query(
    `${SECIM} ${where} ORDER BY k.olusturuldu DESC, k.id DESC LIMIT ${sayfaBoyu} OFFSET ${(sayfa - 1) * sayfaBoyu}`, degerler);
  return { satirlar: rows, toplam, sayfa, sayfaSayisi };
}

// Bir teklifin geçmişi (en eski üstte): teklif sayfasındaki zaman çizelgesi
async function teklifGecmisi(teklifId) {
  const { rows } = await pool.query(`${SECIM} WHERE k.teklif_id = $1 ORDER BY k.olusturuldu, k.id`, [teklifId]);
  return rows;
}

// "az önce", "3 dk önce", "2 sa önce", "dün", "5 gün önce"; 30 günden eskisi tarih olarak yazılır
function goreli(tarih, simdi = Date.now()) {
  const sn = Math.max(0, Math.round((simdi - new Date(tarih).getTime()) / 1000));
  if (sn < 60) return 'az önce';
  if (sn < 3600) return Math.floor(sn / 60) + ' dk önce';
  if (sn < 86400) return Math.floor(sn / 3600) + ' sa önce';
  const gun = Math.floor(sn / 86400);
  if (gun === 1) return 'dün';
  if (gun <= 30) return gun + ' gün önce';
  return new Date(tarih).toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul' });
}

// Kaydın bağlantısı: teklif ya da proje hâlâ varsa ayrıntısına, yoksa bağlantı yok
function adres(k) {
  if (k.teklif_id) return `/yonetim/teklifler/${k.teklif_id}`;
  if (k.proje_id) return `/yonetim/projeler/${k.proje_id}/duzenle`;
  return null;
}

module.exports = { TURLER, kaydet, liste, teklifGecmisi, epostaMaskele, goreli, adres, basarisizGirisSifirla };
