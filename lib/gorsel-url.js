// Çalışma fotoğrafının adresi: gorselUrl(proje) tam boy, gorselUrl(proje, true) küçük boy; proje.v varsa sürüm parametresi
// eklenir. Biçim sitedeki (routes/site.js) ile birebir aynıdır: parametre yoksa "?" de yoktur.
// Numarası olmayan çalışma (ör. kaydedilmemiş önizleme) için yer tutucu görsel döner.
module.exports = function gorselUrl(p, kucuk) {
  if (!p || !p.id) return '/img/onizleme-bos.svg';
  const oz = [];
  if (kucuk) oz.push('boy=kucuk');
  if (p.v) oz.push('v=' + p.v);
  return '/gorsel/' + p.id + (oz.length ? '?' + oz.join('&') : '');
};
