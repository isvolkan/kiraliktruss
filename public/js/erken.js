// Sayfa çizilmeden önce: JS sınıfı ve tema (kayıtlı seçim, yoksa sistem tercihi). Böylece karanlık modda beyaz parlama olmaz.
(function () {
  var k = document.documentElement;
  k.classList.add('js'); // JS çalışıyor: yalnız JS'le anlamlı gizleme/hareket stilleri devreye girer
  var t = null;
  try {
    t = localStorage.getItem('v6-tema');
    if (localStorage.getItem('kt-harita') === 'acik') k.classList.add('harita-acik'); // Çalışmalar haritası (js/harita.js)
    if (localStorage.getItem('kt-suzgec') === 'kapali') k.classList.add('suzgec-kapali'); // Çalışmalar filtresi (js/site.js suzgec)
  } catch (e) { /* gizli pencere: kayıt yok */ }
  if (location.hash === '#harita') k.classList.add('harita-acik'); // doğrudan haritaya gelindi: açık başlar (seçim kaydedilmez)
  if (t !== 'koyu' && t !== 'acik') t = window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'koyu' : 'acik';
  k.setAttribute('data-tema', t);
})();

// Yükleyici (views/parca/yukleyici.ejs): ilk boyama 300 ms'yi geçerse sayfa onunla açılır (çizilmiş içeriğin üstüne binmez). İlk ekran
// hazır olunca (öncelikli görseller + yazılar), load'da ya da görünmesinden 6 sn sonra söner; bfcache dönüşünde yok.
// Site içi gezinme 400 ms'de yanıt almazsa (sunucu uyanıyor) eski sayfada belirir. Tıklama ve Esc hep kapatır.
// Yerinde güncelleme: [data-yerinde] bölgesindeki aynı sayfa bağlantıları / formlar sayfayı yenilemez (js/calismalar-yerinde.js,
// html.yerinde sınıfını betik hazır olunca ekler); yükleyici açılmaz. Betik hata verip tam gezinmeye düşerse window.yukleyici.git() çağırır.
(function () {
  var d = document, k = d.documentElement, w = window, L = k.classList, ciz = 0, hazir = 0, s = [], n = w.performance && performance.getEntriesByType;
  n = n && performance.getEntriesByType('navigation')[0];
  function sonra(f, ms) { s.push(setTimeout(f, ms)); }
  function dur() { while (s.length) clearTimeout(s.pop()); }
  function ac(ms) { dur(); L.remove('yk-kapan'); L.add('yk-acik'); requestAnimationFrame(function () { sonra(kapa, ms); }); }
  function kapa() { dur(); if (L.contains('yk-acik')) { L.add('yk-kapan'); sonra(function () { L.remove('yk-acik', 'yk-kapan'); }, 260); } }
  function git() { dur(); sonra(function () { ac(60000); }, 400); }
  requestAnimationFrame(function () { ciz = 1; });
  if (!n || n.type !== 'back_forward') sonra(function () { if (!ciz && !hazir) ac(6000); }, 300);
  function bitti() { hazir = 1; if (L.contains('yk-acik')) kapa(); }
  w.addEventListener('load', bitti);
  d.addEventListener('DOMContentLoaded', function () {
    var b = [].map.call(d.querySelectorAll('img[fetchpriority=high]'), function (i) { return i.decode && i.decode().catch(Object); });
    if (d.fonts) b.push(d.fonts.ready);
    Promise.all(b).then(bitti, bitti);
  });
  w.addEventListener('pageshow', function (e) { if (e.persisted) { dur(); L.remove('yk-acik', 'yk-kapan'); } });
  w.addEventListener('keydown', function (e) { if (e.key === 'Escape') kapa(); });
  w.yukleyici = { git: git };
  function yerinde(el, a) { return L.contains('yerinde') && el.closest && el.closest('[data-yerinde]') && (!a || a.pathname === location.pathname); }
  w.addEventListener('submit', function (e) { if (!e.defaultPrevented && !e.target.target && !yerinde(e.target)) git(); });
  w.addEventListener('click', function (e) {
    if (L.contains('yk-acik')) return kapa();
    var a = e.target.closest && e.target.closest('a[href]'), l = location;
    if (a && !e.defaultPrevented && !e.button && !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) && !a.target &&
      !a.hasAttribute('download') && a.origin === l.origin && !yerinde(a, a) && !(a.hash && a.pathname === l.pathname && a.search === l.search)) git();
  });
})();
