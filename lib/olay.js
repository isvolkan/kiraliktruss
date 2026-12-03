// Ziyaretçi olay günlüğü (olay_kayitlari + gunluk_sayac). Yönetici işlem günlüğünden (lib/kayit.js) ayrıdır.
// KVKK: IP, çerez, kimlik, kullanıcı ajanı ham metni SAKLANMAZ. Yalnız: olay türü, sayfa yolu (sorgu dizesiz), cihaz türü
// (mobil / masaüstü), zaman; "Teklif geldi" olayında teklif numarası. Sayfa ziyareti tek tek değil, günlük toplam sayaçtır.
// Hiçbir işlev ana işi bozmaz: yazma hataları fırlatılmaz, yalnız konsola yazılır.
const pool = require('../db/pool');
const { gecerliIsoGun } = require('./tarih');

// Olay türleri. renk: yonetim.css y-tur-* sınıfı
const TURLER = {
  arama:       { etiket: 'Telefona dokundu',            renk: 'mavi' },
  teklif_geldi:{ etiket: 'Teklif geldi',                renk: 'mavi' },
  whatsapp:    { etiket: 'WhatsApp',                    renk: 'yesil' },
  eposta:      { etiket: 'E-postaya dokundu',           renk: 'sari' },
  harita:      { etiket: 'Haritayı açtı',               renk: 'gri' },
  plan_teklif: { etiket: 'Planlayıcıdan teklife geçti', renk: 'sari' },
};
// Girişsiz uçtan (POST /olay) yazılanlar için İstanbul günü başına genel tavanlar: istemci başına sınır birçok adresle
// aşılabilir; sahte veri tabloyu sınırsız şişiremesin. Testler bu nesneyi geçici olarak küçültür.
const TAVAN = { olayGunluk: 2000, sayfaGunluk: 5000 }; // olayGunluk: tür başına; sayfaGunluk: sayfa yolu başına
// İstemcinin gönderebileceği türler (teklif_geldi yalnız sunucudan yazılır; sayfa ziyareti ayrı sayaçtır)
const ISTEMCI_TURLERI = new Set(['arama', 'whatsapp', 'eposta', 'harita', 'plan_teklif', 'sayfa']);

const ISTANBUL = 'Europe/Istanbul';
const SAKLAMA_ENAZ = 7, SAKLAMA_ENCOK = 730, SAKLAMA_VARSAYILAN = 90;
const SAYAC_SAKLAMA_GUN = 400; // sayaç kişisel veri değil (toplam); yine de sonsuza büyümesin

// ---------- İstek yardımcıları ----------

// Cihaz türü: yalnız iki sınıf. Ham kullanıcı ajanı hiçbir yere yazılmaz.
function cihazTuru(ua) {
  return /Mobi|Android|iPhone|iPad|iPod/i.test(String(ua || '')) ? 'mobil' : 'masaustu';
}

// Bot / otomasyon: boş ajan, bilinen tarayıcı robotları, komut satırı istemcileri
const BOT_DESENI = /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|monitor|uptime|curl|wget|python|java\/|go-http|okhttp|axios|node-fetch|libwww|scrapy|facebookexternalhit|embedly|whatsapp\/|telegram/i;
function botMu(ua) {
  const s = String(ua || '').trim();
  return !s || s.length < 10 || BOT_DESENI.test(s);
}

// Ziyaretçi sayfa yolları (sorgu / bağlantı parçası atılır). Bilinmeyen yol null: tabloyu rastgele yollarla şişirmek mümkün olmasın.
const YOL_DESENI = /^\/(?:(?:calismalar(?:\/\d{1,9})?|hakkimizda|iletisim|teklif(?:\/tesekkurler)?|kvkk|planla)\/?)?$/;
function yolTemizle(yol) {
  let s = typeof yol === 'string' ? yol.split(/[?#]/)[0].trim() : '';
  if (s.length > 1) s = s.replace(/\/+$/, '');
  return s.length <= 60 && YOL_DESENI.test(s) ? s : null;
}

// ---------- Yazma ----------

const gunSql = `(now() AT TIME ZONE '${ISTANBUL}')::date`; // İstanbul takvim günü

// Dönüş: yazıldıysa true. Teklife bağlı olmayan (girişsiz uçtan gelen) olaylar günlük tavana tabidir.
async function kaydet({ tur, yol = '/', cihaz = 'masaustu', teklif_id = null } = {}) {
  try {
    if (!Object.hasOwn(TURLER, tur)) throw new Error('bilinmeyen tür: ' + tur);
    const deger = [tur, String(yol || '/').slice(0, 80), cihaz === 'mobil' ? 'mobil' : 'masaustu', teklif_id || null];
    let kosul = '';
    if (!teklif_id) {
      deger.push(TAVAN.olayGunluk);
      kosul = `WHERE (SELECT count(*) FROM olay_kayitlari WHERE tur = $1::text
                      AND olusturuldu >= (${gunSql})::timestamp AT TIME ZONE '${ISTANBUL}') < $5::int`;
    }
    const r = await pool.query(
      `INSERT INTO olay_kayitlari (tur, yol, cihaz, teklif_id) SELECT $1::text, $2::text, $3::text, $4::int ${kosul}`, deger);
    temizlikGerekirse();
    return r.rowCount > 0;
  } catch (err) {
    console.error('Olay yazılamadı:', err.message);
    return false;
  }
}

// /calismalar/<no> yolundaki çalışma numarası; başka yolsa null
function calismaNo(yol) {
  const m = /^\/calismalar\/(\d{1,9})$/.exec(yol);
  return m ? Number(m[1]) : null;
}

// Yol gerçekten sitede var mı? (sabit yollar YOL_DESENI ile sınırlı; çalışma sayfasında kayıt aranır)
async function yolVarMi(yol) {
  const no = calismaNo(yol);
  return no === null || (await pool.query('SELECT 1 FROM projeler WHERE id = $1', [no])).rowCount > 0;
}

// Günlük sayfa sayacı: (gün, yol) başına +1
// /calismalar/<no> yalnız var olan çalışma için sayılır: aksi hâlde rastgele numaralarla (milyarlarca olası yol)
// sayaç tablosu şişirilebilirdi. Diğer yollar zaten YOL_DESENI ile sabit bir kümeye sınırlı.
async function sayfaSay(yol) {
  try {
    const r = await pool.query(
      `INSERT INTO gunluk_sayac (gun, yol, sayi) SELECT ${gunSql}, $1, 1
       WHERE $2::int IS NULL OR EXISTS (SELECT 1 FROM projeler WHERE id = $2::int)
       ON CONFLICT (gun, yol) DO UPDATE SET sayi = gunluk_sayac.sayi + 1 WHERE gunluk_sayac.sayi < $3::int`,
      [yol, calismaNo(yol), TAVAN.sayfaGunluk]);
    return r.rowCount > 0;
  } catch (err) {
    console.error('Sayaç yazılamadı:', err.message);
    return false;
  }
}

// ---------- Saklama süresi ----------

async function saklamaGun() {
  try {
    const { rows } = await pool.query(`SELECT deger FROM olay_ayarlari WHERE anahtar = 'saklama_gun'`);
    const n = parseInt(rows[0] && rows[0].deger, 10);
    return n >= SAKLAMA_ENAZ && n <= SAKLAMA_ENCOK ? n : SAKLAMA_VARSAYILAN;
  } catch { return SAKLAMA_VARSAYILAN; }
}

async function saklamaGunYaz(gun) {
  const n = Math.min(Math.max(parseInt(gun, 10) || SAKLAMA_VARSAYILAN, SAKLAMA_ENAZ), SAKLAMA_ENCOK);
  await pool.query(
    `INSERT INTO olay_ayarlari (anahtar, deger) VALUES ('saklama_gun', $1)
     ON CONFLICT (anahtar) DO UPDATE SET deger = $1`, [String(n)]);
  return n;
}

// Süresi geçen olayları (ve çok eski sayaçları) siler. Dönüş: silinen olay sayısı
async function temizle() {
  const gun = await saklamaGun();
  const r = await pool.query(`DELETE FROM olay_kayitlari WHERE olusturuldu < now() - make_interval(days => $1)`, [gun]);
  await pool.query(`DELETE FROM gunluk_sayac WHERE gun < ${gunSql} - $1::int`, [SAYAC_SAKLAMA_GUN]);
  return r.rowCount;
}

// Zamanlayıcı kurmadan (sunucu açılışına dokunmadan): yazma sırasında, en çok 6 saatte bir arka planda temizlik
let sonTemizlik = 0;
function temizlikGerekirse() {
  if (Date.now() - sonTemizlik < 6 * 3600 * 1000) return;
  sonTemizlik = Date.now();
  temizle().catch((err) => console.error('Olay temizliği yapılamadı:', err.message));
}

// ---------- Okuma ----------

const SECIM = 'SELECT id, tur, yol, cihaz, teklif_id, olusturuldu FROM olay_kayitlari';

// Süzgeç: tur, yol (içerir; "/" yalnız ana sayfa), bas / bit (YYYY-MM-DD, İstanbul günü, ikisi de dahil)
function suzgec({ tur = '', yol = '', bas = '', bit = '' } = {}) {
  const kosullar = [], degerler = [];
  const turVar = typeof tur === 'string' && Object.hasOwn(TURLER, tur);
  if (turVar) { degerler.push(tur); kosullar.push(`tur = $${degerler.length}`); }
  const y = String(yol || '').trim().slice(0, 60);
  if (y === '/') { degerler.push(y); kosullar.push(`yol = $${degerler.length}`); } // her yol "/" içerir
  else if (y) { degerler.push(`%${y.replace(/[\\%_]/g, '\\$&')}%`); kosullar.push(`yol ILIKE $${degerler.length}`); }
  const tarih = (s) => (gecerliIsoGun(s) ? s : ''); // 2026-02-31 gibi olmayan gün süzgeç sayılmaz
  const b = tarih(bas), e = tarih(bit);
  if (b) { degerler.push(b); kosullar.push(`olusturuldu >= ($${degerler.length}::date)::timestamp AT TIME ZONE '${ISTANBUL}'`); }
  if (e) { degerler.push(e); kosullar.push(`olusturuldu < ($${degerler.length}::date + 1)::timestamp AT TIME ZONE '${ISTANBUL}'`); }
  return { degerler, where: kosullar.length ? 'WHERE ' + kosullar.join(' AND ') : '', temiz: { tur: turVar ? tur : '', yol: y, bas: b, bit: e } };
}

// Sayfalı liste, en yeni üstte. Dönüş: { satirlar, toplam, sayfa, sayfaSayisi, temiz }
async function liste(sorgu = {}, { sayfa = 1, sayfaBoyu = 40 } = {}) {
  const { degerler, where, temiz: t } = suzgec(sorgu);
  const toplam = (await pool.query(`SELECT count(*)::int AS n FROM olay_kayitlari ${where}`, degerler)).rows[0].n;
  const sayfaSayisi = Math.max(1, Math.ceil(toplam / sayfaBoyu));
  sayfa = Math.min(Math.max(parseInt(sayfa, 10) || 1, 1), sayfaSayisi);
  const { rows } = await pool.query(
    `${SECIM} ${where} ORDER BY olusturuldu DESC, id DESC LIMIT ${sayfaBoyu} OFFSET ${(sayfa - 1) * sayfaBoyu}`, degerler);
  return { satirlar: rows, toplam, sayfa, sayfaSayisi, temiz: t };
}

// CSV için tüm eşleşenler (üst sınır: 50 000 satır)
async function hepsi(sorgu = {}) {
  const { degerler, where } = suzgec(sorgu);
  return (await pool.query(`${SECIM} ${where} ORDER BY olusturuldu DESC, id DESC LIMIT 50000`, degerler)).rows;
}

// Pano özeti: bugün / son 7 gün, türe göre; sayfa ziyareti günlük sayaçtan. 7 gün = bugün dahil son 7 takvim günü (İstanbul)
async function ozet() {
  const { rows } = await pool.query(
    `SELECT tur,
            count(*) FILTER (WHERE (olusturuldu AT TIME ZONE '${ISTANBUL}')::date = ${gunSql})::int AS bugun,
            count(*) FILTER (WHERE (olusturuldu AT TIME ZONE '${ISTANBUL}')::date > ${gunSql} - 7)::int AS hafta
     FROM olay_kayitlari WHERE olusturuldu > now() - interval '8 days' GROUP BY tur`);
  const sayac = (await pool.query(
    `SELECT coalesce(sum(sayi) FILTER (WHERE gun = ${gunSql}), 0)::int AS bugun,
            coalesce(sum(sayi) FILTER (WHERE gun > ${gunSql} - 7), 0)::int AS hafta
     FROM gunluk_sayac WHERE gun > ${gunSql} - 8`)).rows[0];
  const sonuc = { sayfa: sayac };
  for (const t of Object.keys(TURLER)) sonuc[t] = { bugun: 0, hafta: 0 };
  for (const r of rows) if (sonuc[r.tur]) sonuc[r.tur] = { bugun: r.bugun, hafta: r.hafta };
  return sonuc;
}

// Son 7 günün günlük toplamları (olay + sayfa ziyareti), eskiden yeniye: küçük çubuk grafik için
async function yediGun() {
  const { rows } = await pool.query(
    `SELECT to_char(g::date, 'YYYY-MM-DD') AS gun,
            (SELECT count(*)::int FROM olay_kayitlari o WHERE (o.olusturuldu AT TIME ZONE '${ISTANBUL}')::date = g::date) AS olay,
            (SELECT coalesce(sum(sayi), 0)::int FROM gunluk_sayac s WHERE s.gun = g::date) AS sayfa
     FROM generate_series(${gunSql} - 6, ${gunSql}, interval '1 day') g ORDER BY g`);
  return rows;
}

// En çok bakılan çalışmalar (sayfa sayacından), son `gun` gün
async function enCokBakilan(n = 5, gun = 30) {
  const { rows } = await pool.query(
    `SELECT p.id, p.musteri, p.etkinlik, p.sehir, p.yil, s.toplam
     FROM (SELECT substring(yol from '^/calismalar/(\\d{1,9})$')::int AS proje_id, sum(sayi)::int AS toplam
           FROM gunluk_sayac WHERE gun > ${gunSql} - $2::int AND yol ~ '^/calismalar/\\d{1,9}$' GROUP BY 1) s
     JOIN projeler p ON p.id = s.proje_id ORDER BY s.toplam DESC, p.id DESC LIMIT $1`, [n, gun]);
  return rows;
}

// Teklif geldi olayı (POST /teklif sonrası). Yönetici oturumundaki gönderim sayılmaz.
async function teklifGeldi(req, teklifId) {
  if (req.session && req.session.kullanici) return false;
  return kaydet({ tur: 'teklif_geldi', yol: '/teklif', cihaz: cihazTuru(req.get('user-agent')), teklif_id: teklifId });
}

// "az önce", "3 dk önce", "2 sa önce", "dün", "5 gün önce"; 30 günden eskisi tarih (lib/kayit.js ile aynı)
const goreli = require('./kayit').goreli;

module.exports = {
  TURLER, ISTEMCI_TURLERI, SAKLAMA_ENAZ, SAKLAMA_ENCOK, SAKLAMA_VARSAYILAN, TAVAN,
  cihazTuru, botMu, yolTemizle, yolVarMi, kaydet, sayfaSay, saklamaGun, saklamaGunYaz, temizle,
  suzgec, liste, hepsi, ozet, yediGun, enCokBakilan, teklifGeldi, goreli,
};
