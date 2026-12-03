// Footer'daki dev "kiralık truss" imzasının fotoğrafları (fare harfin üstüne gelince harfin içi dolar).
// Varsayılan seçki (projeler tablosundaki çalışma numaraları). Yönetimden (Vitrin · Alt bilgi) değiştirilir; seçilmeyen yuva buradakine düşer.
module.exports = {
  // "Harf başına" modu: soldan sağa her harfe bir çalışma (k i r a l ı k · t r u s s). Harf dar olduğundan küçük boy yeter.
  harfler: [55, 5, 70, 43, 47, 56, 12, 96, 8, 38, 86, 87],
  // "Tek fotoğraf" modu: bütün yazının arkasındaki tek büyük kare (tam boy). Yazı çok geniş olduğundan fotoğrafın yalnız
  // yatay bir şeridi görünür; odak: şeridin dikey yeri (0 üst, 1 alt).
  tek: { id: 58, odak: 0.5 },
};
