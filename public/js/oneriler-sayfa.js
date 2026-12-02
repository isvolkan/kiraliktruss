/* Öneri haritasından seçilen sayfa davranışları (u2). Kaydırmada her karede çalışan kod yok (K16): yalnız IntersectionObserver. */
(function () {
  'use strict';

  // ---- Bölüm başlığı: görünür olunca kelimeler maskeden yükselir (bir kez) ----
  var basliklar = document.querySelectorAll('[data-satir-bas]');
  if (basliklar.length) {
    if (!('IntersectionObserver' in window)) {
      basliklar.forEach(function (h) { h.classList.add('satir-acik'); });
    } else {
      var gozcu = new IntersectionObserver(function (kayitlar) {
        kayitlar.forEach(function (k) {
          if (!k.isIntersecting) return;
          k.target.classList.add('satir-acik');
          gozcu.unobserve(k.target);
        });
      }, { threshold: 0.4 });
      basliklar.forEach(function (h) { gozcu.observe(h); });
    }
  }

  // ---- Detay: benzer çalışmalar karuseli — sayaç (ve CSS scroll-timeline yoksa ilerleme çizgisi) ----
  var serit = document.querySelector('[data-benzer-serit]');
  var sayac = serit && serit.querySelector('[data-benzer-say]');
  var liste = serit && serit.querySelector('.izgara-benzer');
  if (sayac && liste && 'IntersectionObserver' in window) {
    var oge = Array.prototype.slice.call(liste.children);
    var n = oge.length;
    var iki = function (x) { return (x < 10 ? '0' : '') + x; };
    var iz = serit.querySelector('.benzer-iz > span');
    var yaz = function (i) {
      sayac.textContent = iki(i + 1) + ' / ' + iki(n);
      if (iz) iz.style.setProperty('--ilerleme', String((i + 1) / n));
    };
    var gorunen = new Set();
    var izle = new IntersectionObserver(function (kayitlar) {
      kayitlar.forEach(function (k) {
        if (k.isIntersecting) gorunen.add(oge.indexOf(k.target)); else gorunen.delete(oge.indexOf(k.target));
      });
      if (!gorunen.size) return;
      var sonda = liste.scrollLeft + liste.clientWidth >= liste.scrollWidth - 2 && liste.scrollWidth > liste.clientWidth;
      yaz(sonda ? n - 1 : Math.min.apply(null, Array.from(gorunen)));
    }, { root: liste, threshold: 0.6 });
    oge.forEach(function (o) { izle.observe(o); });
  }
})();
