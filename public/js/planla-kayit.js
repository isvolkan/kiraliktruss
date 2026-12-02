// /planla: son planın tarayıcıda saklanması ve ilk boyama kararları. Ertelenmeden, planlayıcının HTML'inden önce
// yüklenir: yerine başka bir şey geleceği bilinen içerik (2B yedek çizim, varsayılan plan) bir an görünüp kaybolmasın.
(function () {
  'use strict';
  var kok = document.documentElement;
  var ANAHTAR = 'kt-planla';
  var SURUM = 1;
  // Adreste bunlardan biri varsa o plan açılır (paylaşılan bağlantı, "Planı düzenle", yenileme); yoksa kayıtlı plan
  var PLAN_ALANLARI = ['plan', 'kalip', 'cap', 'en', 'boy', 'yukseklik', 'tip', 'profil', 'orta', 'gun'];

  // Kayıt ya da null. Bozuk ya da eski sürüm veri yok sayılır. Alanların tek tek denetimi planla.js'te.
  function oku() {
    try {
      var k = JSON.parse(localStorage.getItem(ANAHTAR));
      return k && k.v === SURUM && typeof k.kalip === 'string' && k.olculer && typeof k.olculer === 'object' ? k : null;
    } catch (e) { return null; } // gizli pencere, kapalı depolama ya da bozuk veri
  }
  function yaz(plan) {
    plan.v = SURUM;
    try { localStorage.setItem(ANAHTAR, JSON.stringify(plan)); } catch (e) { /* kayıt yapılamıyor: sayfa yine çalışır */ }
  }
  function sil() {
    try { localStorage.removeItem(ANAHTAR); } catch (e) { /* kayıt yok */ }
  }
  function adresteVar() {
    return PLAN_ALANLARI.some(function (ad) { return new RegExp('[?&]' + ad + '=').test(location.search); });
  }

  window.PlanlaKayit = { oku: oku, yaz: yaz, sil: sil, geriYuklenecek: function () { return adresteVar() ? null : oku(); } };

  // Kayıtlı plan uygulanana kadar planlayıcı boyanmaz (planla.js sınıfı kaldırır; betik gelmezse 4 sn sonra açılır)
  if (window.PlanlaKayit.geriYuklenecek()) {
    kok.classList.add('pl-kayit-bekle');
    setTimeout(function () { kok.classList.remove('pl-kayit-bekle'); }, 4000);
  }

  // 3B açılacaksa 2B yedek çizim boyanmaz; sahne boş ızgarayla bekler. Koşullar planla-3d.js ile aynıdır (WebGL'i o dener).
  // 3B açılamazsa o betik sınıfı kaldırır; hiç gelmezse 8 sn sonra 2B çizim gösterilir.
  var azHareket = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!azHareket && window.WebGLRenderingContext && 'noModule' in HTMLScriptElement.prototype) {
    kok.classList.add('pl-3d-bekle');
    var vazgec = function () { kok.classList.remove('pl-3d-bekle'); };
    setTimeout(vazgec, 8000);
    // modül dosyası yüklenemezse beklemeden vazgeç
    window.addEventListener('error', function (e) {
      if (e.target && e.target.src && String(e.target.src).indexOf('/js/planla-3d.js') >= 0) vazgec();
    }, true);
  }
})();
