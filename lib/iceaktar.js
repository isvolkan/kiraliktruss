// [coklu-foto] Toplu içe aktarma çekirdeği (routes/yonetim-iceaktar.js): CSV okuma ve satır denetimi. Veritabanına dokunmaz.
// CSV: Excel'in "CSV UTF-8" kaydı (BOM'lu), Türkçe Excel'in ';' ayırıcısı, ',' ve sekme; tırnaklı hücre ("a;b", "" kaçışı,
// hücre içinde satır sonu). UTF-8 değilse Windows-1254 (Excel'in düz "CSV" kaydı, Türkçe) olarak okunur.
// Başlıklar Türkçe harfli de yazılabilir: "Yıl", "Şehir", "Müşteri", "Tür", "Açıklama", "Fotoğraflar".
// Fotoğraf adları '|' (önerilen) ya da ';' ile ayrılır; yalnız dosya adı karşılaştırılır (klasör kısmı atılır, büyük/küçük harf fark etmez).
// Başlıktan fazla hücre sessizce atılmaz: son başlık fotograflar ise fazlalık fotoğraf adıdır (tırnaksız "a.jpg;b.jpg"), değilse satır hatalıdır.
const { dosyaAdi } = require('./proje-foto');

const SATIR_EN_COK = 200;
const CSV_EN_BUYUK = 1024 * 1024; // 1 MB
const SATIR_FOTO_EN_COK = 60;
const ALANLAR = ['yil', 'sehir', 'musteri', 'etkinlik', 'tur', 'aciklama', 'fotograflar'];
const ESANLAM = { fotolar: 'fotograflar', foto: 'fotograflar', fotograf: 'fotograflar', musteriadi: 'musteri', sehri: 'sehir' };

// Türkçe harfleri Latin karşılığına çevirip yalnız harf/rakam bırakır: "Fotoğraflar " → "fotograflar"
const sade = (s) => String(s || '').toLocaleLowerCase('tr-TR')
  .replace(/[çğıöşüâîû]/g, (c) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' })[c])
  .normalize('NFKD').replace(/[^a-z0-9]/g, '');

// Baytları metne çevirir: BOM atılır; geçersiz UTF-8 ise Windows-1254
function coz(buffer) {
  let b = buffer;
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch {
    try { return new TextDecoder('windows-1254').decode(b); } catch { return b.toString('latin1'); }
  }
}

// İlk satırda (tırnak dışında) en çok geçen ayırıcı; hiçbiri yoksa ';'
function ayiriciBul(metin) {
  const sayac = { ';': 0, ',': 0, '\t': 0 };
  let tirnak = false;
  for (const c of metin) {
    if (c === '"') tirnak = !tirnak;
    else if (!tirnak && (c === '\n' || c === '\r')) break;
    else if (!tirnak && c in sayac) sayac[c]++;
  }
  const [en] = Object.entries(sayac).sort((a, b) => b[1] - a[1]);
  return en[1] ? en[0] : ';';
}

// RFC 4180 okuyucu. Dönüş: [[hücre, ...], ...] (tamamen boş satırlar atılır)
function csvSatirlari(metin, ayirici) {
  const satirlar = [];
  let satir = [], hucre = '', tirnak = false;
  for (let i = 0; i < metin.length; i++) {
    const c = metin[i];
    if (tirnak) {
      if (c === '"') {
        if (metin[i + 1] === '"') { hucre += '"'; i++; } else tirnak = false;
      } else hucre += c;
    } else if (c === '"' && hucre.trim() === '') { tirnak = true; hucre = ''; }
    else if (c === ayirici) { satir.push(hucre); hucre = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && metin[i + 1] === '\n') i++;
      satir.push(hucre); satirlar.push(satir); satir = []; hucre = '';
    } else hucre += c;
  }
  if (hucre !== '' || satir.length) { satir.push(hucre); satirlar.push(satir); }
  return satirlar.filter((s) => s.some((h) => h.trim() !== ''));
}

// CSV dosyasını okur. Dönüş: { hata } ya da { satirlar: [{ no, alanlar: { yil, ... } }], bilinmeyenBasliklar }
// no: dosyadaki satır numarası (başlık 1. satır), kullanıcıya hatalı satırı göstermek için.
function csvOku(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) return { hata: 'CSV dosyası boş.' };
  if (buffer.length > CSV_EN_BUYUK) return { hata: 'CSV dosyası en fazla 1 MB olabilir.' };
  if (buffer.subarray(0, 4).toString('latin1') === 'PK\u0003\u0004') {
    return { hata: 'Bu bir Excel (.xlsx) dosyası. Excel\'de "Farklı Kaydet → CSV UTF-8 (virgülle ayrılmış)" seçip yeniden yükleyin.' };
  }
  if (buffer.includes(0)) return { hata: 'Dosya metin (CSV) değil.' };
  const metin = coz(buffer);
  const tum = csvSatirlari(metin, ayiriciBul(metin));
  if (!tum.length) return { hata: 'CSV dosyası boş.' };
  const basliklar = tum[0].map((b) => { const s = sade(b); return ESANLAM[s] || s; });
  const eksik = ['musteri', 'tur', 'fotograflar'].filter((a) => !basliklar.includes(a));
  if (eksik.length) {
    return { hata: `CSV'nin ilk satırında başlık eksik: ${eksik.join(', ')}. Beklenen başlıklar: ${ALANLAR.join(', ')}.` };
  }
  const veri = tum.slice(1);
  if (!veri.length) return { hata: 'CSV\'de başlıktan sonra satır yok.' };
  if (veri.length > SATIR_EN_COK) return { hata: `Bir seferde en fazla ${SATIR_EN_COK} satır içe aktarılabilir (dosyada ${veri.length}).` };
  const bilinmeyenBasliklar = tum[0].filter((b, i) => b.trim() && !ALANLAR.includes(basliklar[i]));
  // Satır numarası: hücre içi satır sonları yüzünden kesin değil; boş satırlar atıldığı için sıra numarası kullanılır
  // Son adlı sütun (Excel başlığın sonuna boş hücreler ekleyebilir). Ondan sonraki dolu hücreler "fazla"dır.
  const sonBaslik = tum[0].reduce((son, b, i) => (b.trim() ? i : son), 0);
  const fotoSonda = basliklar.indexOf('fotograflar') === sonBaslik;
  const satirlar = veri.map((h, i) => {
    const alanlar = {};
    ALANLAR.forEach((a) => {
      const k = basliklar.indexOf(a);
      alanlar[a] = k >= 0 && h[k] !== undefined ? String(h[k]).replace(/\0/g, '').trim() : '';
    });
    const fazla = h.slice(sonBaslik + 1).map((x) => x.replace(/\0/g, '').trim()).filter(Boolean);
    if (fazla.length && fotoSonda) alanlar.fotograflar = [alanlar.fotograflar, ...fazla].filter(Boolean).join('|');
    return { no: i + 2, alanlar, ...(fazla.length && !fotoSonda ? { fazlaSutun: true } : {}) };
  });
  return { satirlar, bilinmeyenBasliklar };
}

// Hücredeki fotoğraf adları: ';' ya da '|' ile ayrılmış; yalnız dosya adı, tekrar edenler bir kez
function fotoAdlari(hucre) {
  const adlar = String(hucre || '').split(/[;|]/).map(dosyaAdi).filter(Boolean);
  const gorulen = new Set();
  return adlar.filter((a) => { const k = anahtar(a); if (gorulen.has(k)) return false; gorulen.add(k); return true; });
}
// Dosya adı karşılaştırma anahtarı: büyük/küçük harf ve I/İ/ı farkı yok sayılır ("IZMIR.JPG" = "izmir.jpg")
const anahtar = (ad) => dosyaAdi(ad).replace(/[Iİı]/g, 'i').toLowerCase();

// Türü bulur: anahtar ("dugun-nisan"), görünen ad ("Düğün & Nişan") ya da adın sade hâli. Dönüş: tür nesnesi ya da null
function turBul(deger, turListe) {
  const s = sade(deger);
  if (!s) return null;
  return turListe.find((t) => t.anahtar === deger.trim().toLowerCase())
    || turListe.find((t) => sade(t.ad) === s || sade(t.anahtar) === s) || null;
}

// Satırları denetler (projeKurallari ile aynı sınırlar). dosyaAdlari: yüklenen fotoğrafların görünen adları.
// Dönüş: [{ no, alanlar, deger: { musteri, etkinlik, sehir, yil, tur, aciklama }, turAd, fotolar: [ad], hatalar: [metin] }]
function satirlariDenetle(satirlar, turListe, dosyaAdlari) {
  const yuklenen = new Map(dosyaAdlari.map((a) => [anahtar(a), a]));
  return satirlar.map(({ no, alanlar: a, fazlaSutun }) => {
    const hatalar = [];
    if (fazlaSutun) hatalar.push('Fazla sütun: fotoğraf adlarını | ile ayırın ya da tırnağa alın (ayırıcı içeren her hücre tırnak içinde olmalı).');
    if (a.musteri.length < 2 || a.musteri.length > 100) hatalar.push('Müşteri adı 2–100 karakter olmalı.');
    if (a.etkinlik.length > 120) hatalar.push('Etkinlik adı en fazla 120 karakter.');
    if (a.sehir.length > 60) hatalar.push('Şehir en fazla 60 karakter.');
    if (a.aciklama.length > 1000) hatalar.push('Açıklama en fazla 1000 karakter.');
    let yil = null;
    if (a.yil) {
      const n = /^\d{4}$/.test(a.yil) ? Number(a.yil) : NaN;
      if (!(n >= 2000 && n <= 2100)) hatalar.push(`Geçersiz yıl: “${a.yil.slice(0, 20)}” (2000–2100 arası olmalı).`);
      else yil = n;
    }
    const tur = turBul(a.tur, turListe);
    if (!a.tur) hatalar.push('Tür yazılmamış.');
    else if (!tur) hatalar.push(`Bilinmeyen tür: “${a.tur.slice(0, 40)}” (Türler sayfasındaki adlardan biri olmalı).`);
    const adlar = fotoAdlari(a.fotograflar);
    if (!adlar.length) hatalar.push('Fotoğraf yazılmamış (en az bir dosya adı gerekli).');
    if (adlar.length > SATIR_FOTO_EN_COK) hatalar.push(`Bir çalışmada en fazla ${SATIR_FOTO_EN_COK} fotoğraf olabilir.`);
    const eksik = adlar.filter((ad) => !yuklenen.has(anahtar(ad)));
    if (eksik.length) hatalar.push(`Eksik fotoğraf (yüklenmedi): ${eksik.slice(0, 5).join(', ')}${eksik.length > 5 ? ` ve ${eksik.length - 5} dosya daha` : ''}.`);
    return {
      no, alanlar: a, hatalar,
      deger: { musteri: a.musteri, etkinlik: a.etkinlik, sehir: a.sehir || null, yil, tur: tur ? tur.anahtar : null, aciklama: a.aciklama || null },
      turAd: tur ? tur.ad : '',
      fotolar: adlar.map((ad) => yuklenen.get(anahtar(ad)) || ad),
    };
  });
}

// Örnek CSV (Excel TR: ';' ayırıcı, BOM'lu UTF-8)
function ornekCsv(turListe) {
  const tur = (i) => (turListe[i] || turListe[0] || { ad: 'Fuar' }).ad;
  const satirlar = [
    ['yil', 'sehir', 'musteri', 'etkinlik', 'tur', 'aciklama', 'fotograflar'],
    ['2019', 'İzmir', 'Örnek Şirket A.Ş.', 'İzmir Enternasyonal Fuarı', tur(0), '30×30 truss ile stant iskeleti; ışık köprüsü.', 'izmir-1.jpg|izmir-2.jpg'],
    ['2021', 'Konya', 'Güneş Tarım', 'Konya Tarım Fuarı', tur(1), '', 'konya-stant.jpg'],
    ['2023', 'İstanbul', 'Çağdaş Organizasyon', 'Lansman gecesi', tur(2), 'Sahne üstü kare truss.', 'lansman-a.jpg|lansman-b.jpg|lansman-c.jpg'],
  ];
  const hucre = (s) => (/[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return '﻿' + satirlar.map((s) => s.map(hucre).join(';')).join('\r\n') + '\r\n';
}

module.exports = { SATIR_EN_COK, CSV_EN_BUYUK, ALANLAR, coz, ayiriciBul, csvSatirlari, csvOku, fotoAdlari, anahtar, turBul, satirlariDenetle, ornekCsv };
