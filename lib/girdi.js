// İstek girdisi yardımcıları (app.js ve ziyaretçi yönlendiricisi ortak kullanır; eskiden iki yerde ayrı ayrı yazılıydı).
// ?q=a&q=b gibi tekrarlanan parametreler dizi olarak gelir; boş bayt (\0) PostgreSQL'i patlatır. Bu yardımcılarla hiçbir sorgu
// bileşimi 500 vermez. (Yönetimin metin/sayi yardımcıları lib/yonetim-yardim.js'tedir: kırpma ve 0 dönüşüyle farklı sözleşme.)
const ENFAZLA_ID = 2147483647; // PostgreSQL integer sınırı; fazlası sorguyu patlatır

// İlk değeri düz metin olarak döner; yoksa / geçersizse ''
function tek(v) {
  if (Array.isArray(v)) v = v[0];
  return typeof v === 'string' ? v.replace(/\0/g, '') : '';
}

// Geçerli pozitif tam sayı ya da null
function sayi(v, enFazla = ENFAZLA_ID) {
  const n = /^\d{1,10}$/.test(tek(v)) ? Number(tek(v)) : 0;
  return n >= 1 && n <= enFazla ? n : null;
}

// SITE_URL doğrulaması: yalnız http(s) kökü (sonda tek / olabilir); yol, sorgu, #, kullanıcı adı / parola ve boşluk reddedilir.
// Geçersizse anlaşılır hata. Dönüş: origin (ör. 'https://kiraliktruss.com').
function siteUrlDogrula(deger) {
  let u;
  try { u = new URL(deger); } catch { throw new Error(`SITE_URL geçerli bir adres değil: "${deger}" (ör. https://kiraliktruss.com)`); }
  if (!/^https?:$/.test(u.protocol)) throw new Error(`SITE_URL http:// ya da https:// ile başlamalı: "${deger}"`);
  // Ham metne bakılır: URL ayrıştırıcısı boşluğu, boş "?" / "#" / "@" işaretlerini ve "/." parçalarını sessizce atar
  if (!/^https?:\/\/[^/\\?#@\s]+\/?$/i.test(deger)) {
    throw new Error('SITE_URL yalnız sitenin kök adresi olmalı: yol, sorgu, #, kullanıcı adı ve boşluk olmadan (ör. https://kiraliktruss.com)');
  }
  return u.origin;
}

// Sitenin tam adresi (canonical, sitemap, robots, paylaşım): SITE_URL varsa onun origin'i; yoksa (yalnız geliştirmede: canlıda
// app.js açılışta SITE_URL'i zorunlu tutar) isteğin protokol + adresi. Sonda / olmaz. Canlıda Host başlığı hiç kullanılmaz:
// sahte Host ile canonical / sitemap başka siteyi göstermesin.
function siteAdresi(req) {
  if (process.env.SITE_URL) return siteUrlDogrula(process.env.SITE_URL);
  return `${req.protocol}://${req.get('host')}`.replace(/\/+$/, '');
}

module.exports = { ENFAZLA_ID, tek, sayi, siteAdresi, siteUrlDogrula };
