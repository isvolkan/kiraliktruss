// [coklu-foto] Çalışma sayfası galerisi: küçük resme (ya da kapağa) tıklayınca yerel <dialog> ışık kutusu o fotoğrafta açılır.
// Fotoğraflar yatay kaydırmalı şeritte (CSS scroll-snap): telefonda parmakla kaydırılır; oklar ve ← → tuşları geçer, Esc kapatır
// (dialog'un kendi davranışı). Tam boy resimler yalnız gösterilen ve komşuları için istenir. JS yoksa bağlantılar resmi açar.
(function () {
  'use strict';
  var kutu = document.querySelector('[data-galeri-kutu]');
  if (!kutu || typeof kutu.showModal !== 'function') return;
  var iz = kutu.querySelector('[data-galeri-iz]');
  var resimler = Array.prototype.map.call(iz.children, function (li) { return li.querySelector('img'); });
  var no = kutu.querySelector('[data-galeri-no]');
  var onceki = kutu.querySelector('[data-galeri-onceki]');
  var sonraki = kutu.querySelector('[data-galeri-sonraki]');
  var kapat = kutu.querySelector('.foto-kapat');
  var azHareket = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var simdiki = 0;
  var acan = null;
  var son = resimler.length - 1;

  function yukle(i) {
    var r = resimler[i];
    if (r && !r.getAttribute('src')) r.src = r.dataset.src;
  }
  function isaretle(i) {
    simdiki = i;
    no.textContent = String(i + 1);
    onceki.disabled = i === 0;
    sonraki.disabled = i === son;
    yukle(i); yukle(i - 1); yukle(i + 1);
  }
  function git(i, anlik) {
    i = Math.max(0, Math.min(son, i));
    isaretle(i);
    var x = i * iz.clientWidth;
    if (typeof iz.scrollTo === 'function') iz.scrollTo({ left: x, behavior: anlik || azHareket ? 'auto' : 'smooth' });
    else iz.scrollLeft = x;
  }

  // Parmakla kaydırınca sayaç ve oklar güncellenir (karede tek okuma)
  var bekliyor = false;
  iz.addEventListener('scroll', function () {
    if (bekliyor) return;
    bekliyor = true;
    requestAnimationFrame(function () {
      bekliyor = false;
      var i = Math.round(iz.scrollLeft / Math.max(1, iz.clientWidth));
      if (i !== simdiki && i >= 0 && i <= son) isaretle(i);
    });
  }, { passive: true });

  Array.prototype.forEach.call(document.querySelectorAll('[data-galeri-ac]'), function (a) {
    a.addEventListener('click', function (e) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button > 0) return; // yeni sekmede açma isteği bozulmasın
      e.preventDefault();
      acan = a;
      kutu.showModal();
      git(Number(a.getAttribute('data-galeri-ac')) || 0, true);
      kapat.focus();
    });
  });

  onceki.addEventListener('click', function () { git(simdiki - 1); });
  sonraki.addEventListener('click', function () { git(simdiki + 1); });
  kapat.addEventListener('click', function () { kutu.close(); });
  kutu.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowLeft') { e.preventDefault(); git(simdiki - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); git(simdiki + 1); }
  });
  // Resmin dışındaki karanlık alana tıklayınca kapanır
  kutu.addEventListener('click', function (e) {
    if (e.target === kutu || (e.target.parentNode === iz)) kutu.close();
  });
  kutu.addEventListener('close', function () { if (acan) acan.focus(); });
  // Ekran dönünce / pencere boyu değişince aynı fotoğrafta kal
  addEventListener('resize', function () { if (kutu.open) iz.scrollLeft = simdiki * iz.clientWidth; });
})();
