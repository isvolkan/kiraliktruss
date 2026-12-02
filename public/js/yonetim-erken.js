// Yönetim paneli: sayfa çizilmeden önce JS sınıfı ve tema. Sitenin erken.js'inden farkı: panelin kendi kaydı ('y-tema') ve
// varsayılanı AÇIK tema (A yönü "Kalkış Panosu"; sistem tercihi panelde kullanılmaz). Koyu tema üst şeritteki anahtarla seçilir.
(function () {
  var k = document.documentElement;
  k.classList.add('js');
  var t = null;
  try { t = localStorage.getItem('y-tema'); } catch (e) { /* gizli pencere: kayıt yok */ }
  k.setAttribute('data-tema', t === 'koyu' ? 'koyu' : 'acik');
})();
