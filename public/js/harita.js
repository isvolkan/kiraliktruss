/* Kiralık Truss — Çalışmalar kurulum haritası (views/parca/harita.ejs). İl bağlantıları JS olmadan çalışır (süzgeç adrese yazılı).
   Bu betik yalnız: haritada bir ilin / dairenin üstüne gelince ya da il şeridinde odaklanınca o ili, yayını ve şerit öğesini
   vurgular; haritanın alt kenarındaki il kartını aşağıdan açar ve ilin sayısını, yılını, en yeni çalışmalarını gösterir.
   Seçili il varsa kart sunucuda açık gelir (sabit); üzerine gelinen il onun yerine geçer, ayrılınca sabit içerik döner. */
(function () {
  'use strict';
  var alan = document.querySelector('[data-harita]');
  var kaynak = document.getElementById('harita-veri');
  if (!alan || !kaynak) return;
  var veri = {};
  try { JSON.parse(kaynak.textContent).forEach(function (v) { veri[v.kod] = v; }); } catch (e) { return; }
  var kart = alan.querySelector('[data-harita-kart]');
  var sabit = kart && kart.querySelector('[data-hk-sabit]');
  var oniz = kart && kart.querySelector('[data-hk-onizleme]');
  var cerceve = alan.querySelector('.il-vurgu.uzerinde');
  var etkin = null, kapat = 0, gec = 0;

  function el(ad, sinif, metin) {
    var e = document.createElement(ad);
    if (sinif) e.className = sinif;
    if (metin != null) e.textContent = metin;
    return e;
  }
  function isaretle(kod, acik) {
    alan.querySelectorAll('[data-kod="' + kod + '"]').forEach(function (e) { e.classList.toggle('uzerinde', acik); });
  }
  // Yatay şerit: tekerlek (dikey hareket yatay kayar, uçta sayfaya bırakır) ve fareyle sürükleme; dokunmatik/klavye yerel
  function kaydir(ul) {
    var bas = null;
    function sifirla() { bas = null; ul.classList.remove('suruklenen'); }
    ul.addEventListener('wheel', function (e) {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      var son = ul.scrollWidth - ul.clientWidth;
      if ((e.deltaY < 0 && ul.scrollLeft <= 0) || (e.deltaY > 0 && ul.scrollLeft >= son - 1)) return;
      e.preventDefault(); ul.scrollLeft += e.deltaY;
    }, { passive: false });
    // Yerel bağlantı/görsel sürüklemesi hiç başlamaz (pointercancel üretip durumu takılı bırakırdı)
    ul.addEventListener('dragstart', function (e) { e.preventDefault(); });
    ul.addEventListener('pointerdown', function (e) {
      ul.classList.remove('suruklenen');
      bas = e.pointerType === 'mouse' && e.button === 0 ? { x: e.clientX, l: ul.scrollLeft, k: false } : null;
    });
    ul.addEventListener('pointermove', function (e) {
      if (!bas) return;
      var dx = e.clientX - bas.x;
      if (!bas.k && Math.abs(dx) > 5) { bas.k = true; ul.classList.add('suruklenen'); }
      if (bas.k) ul.scrollLeft = bas.l - dx;
    });
    // Yalnız eşik aşıldıysa bırakma tıklaması engellenir
    function bit() { var s = bas && bas.k; bas = null; if (s) setTimeout(function () { ul.classList.remove('suruklenen'); }, 0); }
    ul.addEventListener('pointerup', bit); ul.addEventListener('pointerleave', bit);
    ul.addEventListener('pointercancel', sifirla); ul.addEventListener('lostpointercapture', sifirla);
    ul.addEventListener('click', function (e) { if (ul.classList.contains('suruklenen')) { e.preventDefault(); e.stopPropagation(); } }, true);
  }
  // Gizliyken (aria-hidden) inert: odaklanamaz
  function onizAc(acik) {
    oniz.toggleAttribute('inert', !acik);
    if (acik) oniz.removeAttribute('aria-hidden'); else oniz.setAttribute('aria-hidden', 'true');
  }
  function onizle(v) {
    oniz.textContent = '';
    var ust = el('p', 'hk-ust');
    ust.appendChild(el('span', 'hk-plaka', v.kod)).setAttribute('aria-hidden', 'true');
    ust.appendChild(el('span', 'hk-il', v.etiket));
    var sayi = ust.appendChild(el('span', 'hk-sayi'));
    sayi.appendChild(el('b', '', String(v.n)));
    sayi.appendChild(document.createTextNode(' çalışma' + (v.yil ? ' · ' + v.yil : '')));
    oniz.appendChild(ust);
    if (v.ornek.length) {
      var ul = el('ul', 'hk-ornek' + (v.ornek.length > 3 ? ' kayar' : ''));
      var kap = null;
      if (v.ornek.length > 3) {
        kap = el('div', 'hk-kayar'); kap.tabIndex = 0; kap.setAttribute('role', 'region'); kap.setAttribute('aria-label', v.etiket + ': çalışmalar');
        kap.appendChild(ul); kaydir(kap);
      }
      v.ornek.forEach(function (o) {
        var li = el('li'), a = el('a'), img = el('img');
        a.href = '/calismalar/' + o.id;
        img.src = o.src; img.alt = ''; img.width = 600; img.height = 450; img.decoding = 'async';
        a.appendChild(img);
        a.appendChild(el('span', 'hk-ad', o.ad));
        a.appendChild(el('span', 'hk-ek', o.yil ? String(o.yil) : ''));
        li.appendChild(a);
        ul.appendChild(li);
      });
      oniz.appendChild(kap || ul);
    }
    oniz.appendChild(el('p', 'hk-ipucu', v.aktif ? 'Seçili il · tıklayınca süzgeç kalkar' : 'Tıklayınca çalışmalar bu ile süzülür'));
  }
  function goster(kod) {
    clearTimeout(kapat); clearTimeout(gec);
    if (etkin === kod) return;
    var v = veri[kod];
    if (!v) return;
    if (etkin) isaretle(etkin, false);
    etkin = kod; isaretle(kod, true); alan.dataset.uzerinde = kod;
    var yol = alan.querySelector('.il-veri[data-kod="' + kod + '"] path');
    if (cerceve) cerceve.setAttribute('d', yol ? yol.getAttribute('d') : '');
    if (!oniz) return;
    onizle(v); onizAc(true);
    kart.classList.add('acik', 'onizlemede');
  }
  // Kart açıkken başka bir ile geçiş kısa bir beklemeyle olur: fare karta giderken yoldaki illerden geçse içerik değişmez
  function niyet(kod) {
    clearTimeout(gec);
    if (etkin && etkin !== kod && kart && kart.classList.contains('onizlemede')) { clearTimeout(kapat); gec = setTimeout(function () { goster(kod); }, 180); }
    else goster(kod);
  }
  function birak() {
    clearTimeout(kapat); clearTimeout(gec);
    kapat = setTimeout(function () {
      if (kart && (kart.matches(':hover') || kart.contains(document.activeElement))) return; // fare ya da odak karttaysa kapanmaz
      if (oniz) onizAc(false);
      if (etkin) isaretle(etkin, false);
      etkin = null; delete alan.dataset.uzerinde;
      if (cerceve) cerceve.setAttribute('d', '');
      if (kart) { kart.classList.remove('onizlemede'); if (!sabit) kart.classList.remove('acik'); }
    }, 260); // harita ile kart arasında geçerken titremesin
  }

  if (oniz) {
    onizAc(false); oniz.hidden = false; kart.classList.add('hk-js');
    kart.addEventListener('pointerenter', function () { clearTimeout(kapat); clearTimeout(gec); });
    kart.addEventListener('pointerleave', birak);
    kart.addEventListener('focusout', function (e) { if (!e.relatedTarget || !kart.contains(e.relatedTarget)) birak(); });
  }
  if (kart) kart.querySelectorAll('[data-hk-kayar]').forEach(kaydir);
  // Klavye: kart DOM'da şeritten önce. Odaklı ilin önizlemesine Tab ile girilir; sonundan Tab sıradaki ile, başından Shift+Tab ile döner
  var donus = null, ODAK = 'a, [tabindex="0"]';
  alan.querySelectorAll('.harita-iller a[data-kod]').forEach(function (a) {
    a.addEventListener('keydown', function (e) {
      if (e.key !== 'Tab' || e.shiftKey || !oniz || etkin !== a.dataset.kod) return;
      var ilk = oniz.querySelector(ODAK);
      if (!ilk || !ilk.getClientRects().length) return; // dar ekranda önizleme çizilmez (kapalı haritada şerit inert: bu işleyici hiç çalışmaz)
      e.preventDefault(); donus = a; ilk.focus();
    });
  });
  if (oniz) oniz.addEventListener('keydown', function (e) {
    if (e.key !== 'Tab' || !donus) return;
    var o = oniz.querySelectorAll(ODAK);
    if (e.target !== o[e.shiftKey ? 0 : o.length - 1]) return;
    if (e.shiftKey) e.preventDefault();
    donus.focus(); // ileri yönde tarayıcı buradan sıradaki ögeye geçer
  });
  alan.querySelectorAll('a[data-kod]').forEach(function (a) {
    var kod = a.dataset.kod;
    a.addEventListener('pointerenter', function (e) { if (e.pointerType !== 'touch') niyet(kod); });
    a.addEventListener('pointerleave', birak);
    a.addEventListener('focus', function () { goster(kod); });
    a.addEventListener('blur', birak);
  });

  // Aç / kapat (sahne + il şeridi): html.harita-acik (erken.js çizimden önce uygular). Animasyon harita.css'te; burada sınıf,
  // aria, yazı, inert. 1200+'da yerleşim değişir (filtre tam genişlik ↔ sol sütun): View Transition yalnız filtreyi
  // (html.vt-suzgec) kaydırır; azaltılmış harekette ya da destek yoksa anlık.
  var dugme = alan.querySelector('[data-harita-dugme]'), sahne = alan.querySelector('.harita-sahne'), H = document.documentElement.classList;
  function durum() {
    var a = H.contains('harita-acik');
    dugme.setAttribute('aria-expanded', String(a));
    dugme.querySelector('[data-harita-dugme-yazi]').textContent = a ? 'Haritayı gizle' : 'Haritada gör';
    alan.querySelectorAll('.harita-sahne, .harita-serit').forEach(function (e) { e.toggleAttribute('inert', !a); });
  }
  var kapan = 0;
  function gecis(f) {
    function son() { H.remove('vt-suzgec'); }
    H.add('vt-suzgec');
    try { var t = document.startViewTransition(f); t.ready.catch(function () {}); t.finished.then(son, son); } catch (e) { son(); f(); }
  }
  function degistir() {
    var a = !H.contains('harita-acik');
    clearTimeout(kapan);
    try { localStorage.setItem('kt-harita', a ? 'acik' : 'kapali'); } catch (e) { /* kayıt yoksa yalnız bu sayfa */ }
    if (!a) birak();
    var vt = document.startViewTransition && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
      && window.matchMedia('(min-width: 1200px)').matches && document.getElementById('suzgec');
    function uygula() { H.remove('harita-kapaniyor'); H.toggle('harita-acik', a); durum(); }
    if (!vt || (a && H.contains('harita-kapaniyor'))) { uygula(); return; }
    if (a) { gecis(uygula); return; }
    // Kapanış: açık yerleşimde katlanır (.harita-kapaniyor, .4 s), bitince filtre tam genişliğe geçişle iner
    H.add('harita-kapaniyor'); H.remove('harita-acik'); durum();
    kapan = setTimeout(function () { gecis(function () { H.remove('harita-kapaniyor'); }); }, 410);
  }
  if (dugme) {
    durum();
    dugme.addEventListener('click', degistir);
  }

  // Yerinde güncelleme (calismalar-yerinde.js): il süzgeci değişince veri, sabit kart ve kayar bölgeler yeniden bağlanır
  window.addEventListener('harita-yenile', function () {
    try { var y = {}; JSON.parse(kaynak.textContent).forEach(function (v) { y[v.kod] = v; }); veri = y; } catch (e) { return; }
    sabit = kart && kart.querySelector('[data-hk-sabit]');
    if (kart) kart.querySelectorAll('[data-hk-kayar]').forEach(kaydir);
    if (etkin && veri[etkin] && oniz) onizle(veri[etkin]); else if (etkin) birak();
  });
})();
