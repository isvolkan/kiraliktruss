// Ana sayfadaki "Kurulum yaptığımız işlerden" listesi için müşteri eşleştirme.
// Adlar elle seçilidir (ADLAR); veritabanındaki yazım biraz farklı olabilir (büyük/küçük harf, Türkçe karakter,
// noktalama), bu yüzden eşleşme normalleştirilmiş yazım üzerinden yapılır. Hiçbiri bulunmazsa liste boş döner
// ve ana sayfa bölümü hiç basmaz.

// Hero (6) ve şerit (12) en yeni 18 müşteriyi gösterir; bunlar onların dışından seçildi.
const ADLAR = ['Baykar', 'Harley Davidson', 'Enka', 'Askaynak', 'Liv Hospital', 'Kütahya Porselen', 'Avusturya Konsolosluğu', 'Tosyalı Makina'];

// "Harley-Davidson", "HARLEY DAVİDSON", "kutahya porselen" → karşılaştırılabilir tek yazım
function normallestir(ad) {
  return String(ad == null ? '' : ad)
    .replace(/[İIı]/g, 'i') // tr: İ ve ı ayrı harfler; ICU'ya bağlı kalmadan elle
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '') // ş→s, ğ→g, ü→u, ö→o, ç→c
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// satirlar: [{ ad, ... }] (sıra korunur). Eşleşme: normalleştirilmiş ad aynıysa ya da istenen adla başlayıp kelime sınırında bitiyorsa
// ("Enka" ← "Enka İnşaat"). haric: ada göre elenecek müşteriler (hero/şeritte görünenler). En çok `sinir` satır döner.
function sec(satirlar, adlar, haric, sinir) {
  const istenen = adlar.map(normallestir).filter(Boolean);
  const elenen = new Set([...(haric || [])].map(normallestir));
  const goruldu = new Set();
  const cikti = [];
  for (const s of satirlar) {
    const n = normallestir(s.ad);
    if (!n || elenen.has(n) || goruldu.has(n)) continue;
    if (!istenen.some((a) => n === a || n.startsWith(a + ' '))) continue;
    goruldu.add(n);
    cikti.push(s);
    if (cikti.length >= sinir) break;
  }
  return cikti;
}

module.exports = { ADLAR, normallestir, sec };
