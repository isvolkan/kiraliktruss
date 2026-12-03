// Yönetim paneli: tarayıcı tarafındaki ortak küçük davranışlar (kütüphane yok). JS kapalıyken de panel çalışır;
// bunlar yalnız kolaylıktır. Sayfaya özel davranış sayfanın kendi betiğindedir (vitrin.js, yonetim-calisma.js, …).
//
// Sözleşme (işaretler HTML'de):
//   .tema-dugme                  gündüz / gece teması (panelin kaydı: localStorage 'y-tema'; varsayılan açık, yonetim-erken.js)
//   .y-menu-ac / .y-menu-kapat   telefon çekmecesi (JS'siz: #y-menu :target)
//   form[data-onay="metin"]      gönderilmeden önce <dialog id="y-onay"> ile onay sorar; data-onay-dugme: onay düğmesinin yazısı
//   form[data-izle]              kaydedilmemiş değişiklik izlenir: sayfadan çıkarken uyarı; form.dataset.degisti = 'evet'/'hayir';
//                                içindeki [data-izle-durum] yalnız değişiklik varken görünür, [data-izle-geri] formu ilk hâline döndürür;
//                                [data-izle-goster] (Geri al, Kaydet) yalnız değişiklik varken görünür (CSS: form[data-degisti]).
//                                Değişince form üstünde 'y-izle' olayı (detail.degisti) tetiklenir.
//   [data-kopyala="metin"]       metni panoya kopyalar; düğme yazısı kısa süre "Kopyalandı" olur
//   [data-sifre-goster="id"]     şifre alanını göster / gizle
//   [data-bildirim-kapat]        üstteki bildirimi kapatır
//   [data-hata-ozet]             sayfa açılınca odak hata özetine gelir
//   time[data-goreli]            "3 dk önce" yazıları sayfa açıkken güncel kalır
//   .y-sekme / .y-cipler         yatay kayan sekme ve süzgeç satırında seçili öğe ([aria-current]) yüklemede ortaya getirilir
//   #<alan id>-hata              alan düzeltilirken (input / change) o alanın hata metni, aria-invalid ve .hatali kalkar
//   [data-hata-temizle="id"]     bu alan doldurulunca o id'li alanın hatası da kalkar; y-alan-degisti olayı: birleşik alan (8b)
//   [data-hata-ozet] + POST adresi  adres çubuğuna formun GET adresi yazılır (yenilemede "yeniden gönder" sorulmaz)
(function () {
  'use strict';
  var k = document.documentElement;
  var hepsi = function (s, kok) { return Array.prototype.slice.call((kok || document).querySelectorAll(s)); };

  // 1) Gündüz / gece teması (panelin kendi kaydı; site temasını değiştirmez)
  var temaDugme = document.querySelector('.tema-dugme');
  if (temaDugme) {
    var temaYaz = function () {
      var koyu = k.dataset.tema === 'koyu';
      temaDugme.setAttribute('aria-pressed', String(koyu));
      temaDugme.setAttribute('aria-label', koyu ? 'Gündüz temasına geç' : 'Gece temasına geç');
      var yazi = temaDugme.querySelector('[data-tema-yazi]');
      if (yazi) yazi.textContent = koyu ? 'Gündüz' : 'Gece';
    };
    temaYaz();
    temaDugme.addEventListener('click', function () {
      var yeni = k.dataset.tema === 'koyu' ? 'acik' : 'koyu';
      var azHareket = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!azHareket) k.classList.add('tema-gecis'); // renkler yumuşakça geçsin (site.css)
      k.dataset.tema = yeni;
      try { localStorage.setItem('y-tema', yeni); } catch (e) { /* gizli pencere: yalnız bu sayfa */ }
      temaYaz();
      if (!azHareket) setTimeout(function () { k.classList.remove('tema-gecis'); }, 450);
    });
  }

  // 2) Telefon çekmecesi: "Menü" açar; "Kapat", perde ve Esc kapatır. Açıkken odak çekmecede kalır.
  var menuAc = document.querySelector('.y-menu-ac');
  var menu = document.getElementById('y-menu');
  if (menuAc && menu) {
    var genis = window.matchMedia('(min-width: 1024px)');
    var acik = function () { return k.classList.contains('y-menu-acik'); };
    var ayarla = function (ac, odakGeri) {
      k.classList.toggle('y-menu-acik', ac);
      menuAc.setAttribute('aria-expanded', String(ac));
      if (ac) { var ilk = menu.querySelector('.y-menu-kapat'); if (ilk) ilk.focus(); }
      else if (odakGeri) menuAc.focus();
    };
    menuAc.addEventListener('click', function (e) { e.preventDefault(); ayarla(!acik(), false); });
    hepsi('.y-menu-kapat, .y-menu-perde').forEach(function (a) {
      a.addEventListener('click', function (e) { e.preventDefault(); ayarla(false, true); });
    });
    document.addEventListener('keydown', function (e) {
      if (!acik() || genis.matches) return;
      if (e.key === 'Escape') { ayarla(false, true); return; }
      if (e.key !== 'Tab') return;
      var odaklanir = hepsi('a[href], button:not([disabled])', menu).filter(function (el) { return el.offsetParent !== null; });
      if (!odaklanir.length) return;
      var ilk = odaklanir[0], son = odaklanir[odaklanir.length - 1];
      if (e.shiftKey && document.activeElement === ilk) { e.preventDefault(); son.focus(); }
      else if (!e.shiftKey && document.activeElement === son) { e.preventDefault(); ilk.focus(); }
    });
    // Geniş ekrana geçilince çekmece durumu sıfırlanır (yan menü her zaman görünür)
    var sifirla = function () { if (genis.matches && acik()) ayarla(false, false); };
    if (genis.addEventListener) genis.addEventListener('change', sifirla);
    // JS'siz açılış adresi (#y-menu) ile gelindiyse aynı durum JS'le sürsün
    if (location.hash === '#y-menu' && !genis.matches) {
      history.replaceState(null, '', location.pathname + location.search);
      ayarla(true, false);
    }
  }

  // 3) Geri alınamaz işlemlerde onay: form[data-onay] → <dialog id="y-onay">. Pencere yoksa (eski tarayıcı) confirm().
  var pencere = document.getElementById('y-onay');
  hepsi('form[data-onay]').forEach(function (f) {
    f.addEventListener('submit', function (e) {
      if (f.dataset.onaylandi === 'evet') { delete f.dataset.onaylandi; return; }
      e.preventDefault();
      var gonderen = e.submitter || null;
      var gonder = function () {
        f.dataset.onaylandi = 'evet';
        if (f.requestSubmit) f.requestSubmit(gonderen && gonderen.form === f ? gonderen : undefined);
        else f.submit();
      };
      if (!pencere || typeof pencere.showModal !== 'function') {
        if (window.confirm(f.dataset.onay)) gonder();
        return;
      }
      pencere.querySelector('[data-onay-metin]').textContent = f.dataset.onay;
      pencere.querySelector('[data-onay-evet]').textContent = f.dataset.onayDugme || 'Evet';
      pencere.returnValue = '';
      pencere.addEventListener('close', function kapandi() {
        pencere.removeEventListener('close', kapandi);
        if (pencere.returnValue === 'evet') gonder();
        else if (gonderen && gonderen.focus) gonderen.focus();
      });
      pencere.showModal();
    });
  });
  // Pencerenin dışına (arka perdeye) tıklayınca vazgeçilir
  if (pencere) {
    pencere.addEventListener('click', function (e) { if (e.target === pencere) pencere.close('hayir'); });
  }

  // 4) Kaydedilmemiş değişiklik: form[data-izle]
  hepsi('form[data-izle]').forEach(function (f) {
    var ozet = function () {
      var parcalar = [];
      hepsi('input, select, textarea', f).forEach(function (el) {
        if (!el.name || el.disabled || el.name === '_csrf') return;
        if (el.type === 'file') { parcalar.push(el.name + '=' + Array.prototype.map.call(el.files || [], function (d) { return d.name + ':' + d.size; }).join(',')); return; }
        if ((el.type === 'checkbox' || el.type === 'radio') && !el.checked) return;
        if (el.tagName === 'SELECT' && el.multiple) { parcalar.push(el.name + '=' + hepsi('option:checked', el).map(function (o) { return o.value; }).join(',')); return; }
        parcalar.push(el.name + '=' + el.value);
      });
      return parcalar.join('&');
    };
    var ilk = ozet();
    var gonderiliyor = false;
    var yaz = function () {
      var degisti = ozet() !== ilk;
      if (f.dataset.degisti === (degisti ? 'evet' : 'hayir')) return;
      f.dataset.degisti = degisti ? 'evet' : 'hayir';
      hepsi('[data-izle-durum]', f).forEach(function (el) { el.hidden = !degisti; });
      f.dispatchEvent(new CustomEvent('y-izle', { detail: { degisti: degisti } }));
    };
    f.dataset.degisti = 'hayir';
    hepsi('[data-izle-durum]', f).forEach(function (el) { el.hidden = true; });
    f.addEventListener('input', yaz);
    f.addEventListener('change', yaz);
    // Başka betik alanı kod ile değiştirirse (ör. sıralama listesi) 'y-izle-denetle' olayını tetikler
    f.addEventListener('y-izle-denetle', yaz);
    // Onay penceresi (3) gönderimi durdurduysa sayfa terk edilmiyor demektir (onay dinleyicisi bundan önce bağlandı)
    f.addEventListener('submit', function (e) { gonderiliyor = !e.defaultPrevented; });
    f.addEventListener('reset', function () { setTimeout(yaz, 0); });
    hepsi('[data-izle-geri]', f).forEach(function (b) {
      b.addEventListener('click', function (e) { e.preventDefault(); f.reset(); });
    });
    window.addEventListener('beforeunload', function (e) {
      if (gonderiliyor || f.dataset.degisti !== 'evet') return;
      e.preventDefault();
      e.returnValue = ''; // eski tarayıcılar için
    });
  });

  // 5) Panoya kopyala: [data-kopyala]
  hepsi('[data-kopyala]').forEach(function (b) {
    b.addEventListener('click', function () {
      var metin = b.getAttribute('data-kopyala');
      var eski = b.dataset.ilkYazi || b.textContent;
      b.dataset.ilkYazi = eski;
      var bitti = function (ok) {
        b.textContent = ok ? 'Kopyalandı' : 'Kopyalanamadı';
        setTimeout(function () { b.textContent = eski; }, 1800);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(metin).then(function () { bitti(true); }, function () { bitti(false); });
      } else bitti(false);
    });
  });

  // 6) Şifreyi göster / gizle: [data-sifre-goster="alan-id"]
  hepsi('[data-sifre-goster]').forEach(function (b) {
    var alan = document.getElementById(b.getAttribute('data-sifre-goster'));
    if (!alan) return;
    b.addEventListener('click', function () {
      var goster = alan.type === 'password';
      alan.type = goster ? 'text' : 'password';
      b.textContent = goster ? 'Gizle' : 'Göster';
      b.setAttribute('aria-pressed', String(goster));
    });
    // Form gönderilirken şifre düz metin alanında kalmasın (tarayıcı onu kaydetmeye kalkmasın)
    if (alan.form) alan.form.addEventListener('submit', function () { alan.type = 'password'; });
  });

  // 7) Bildirimi kapat
  hepsi('[data-bildirim-kapat]').forEach(function (b) {
    b.addEventListener('click', function () {
      var kutu = b.closest('.y-bildirim');
      if (kutu) kutu.remove();
      var ana = document.getElementById('icerik');
      if (ana) ana.focus();
    });
  });

  // 8) Form hatalıysa odak hata özetine: ekran okuyucu hataları hemen okur, bağlantılar alana götürür
  var hataOzet = document.querySelector('[data-hata-ozet]');
  if (hataOzet) hataOzet.focus();

  // 8b) Sunucu hatasından sonra alan düzeltilirken o alanın hatası kalkar (hata metninin id'si: <alan id>-hata;
  // radyo grubunda <alan adı>-hata). Hata özeti olduğu gibi kalır: gönderilen formun dökümüdür.
  //   y-alan-degisti olayı: değeri gizli girdide tutulan birleşik alan (vitrin seçicisi) değişti; hata, olayın çıktığı yerin
  //     id'li en yakın atasınınkidir (yuva fieldset'i). Arama kutusuna yazmak (input) yuvanın hatasını kaldırmaz.
  //   data-hata-temizle="<alan id>": bu alan doldurulunca o alanın hatası da kalkar (galeri fotoğrafı → kapak "en az bir fotoğraf").
  //   Dosya penceresi seçimsiz kapanırsa (files boş) hiçbir hata kalkmaz.
  var alanHatasiKalk = function (el) {
    if (!el || !el.getAttribute) return;
    var hataId = (el.type === 'radio' ? el.name : el.id) + '-hata';
    var hata = document.getElementById(hataId);
    if (!hata || hata.hidden) return;
    hata.hidden = true;
    el.removeAttribute('aria-invalid');
    var kalan = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter(function (x) { return x && x !== hataId; }).join(' ');
    if (kalan) el.setAttribute('aria-describedby', kalan);
    else el.removeAttribute('aria-describedby');
    var kutu = el.closest('.hatali');
    if (kutu) kutu.classList.remove('hatali');
  };
  var hataTemizle = function (e) {
    var el = e.target;
    if (!el || !el.getAttribute) return;
    if (e.type === 'y-alan-degisti') {
      for (var at = el; at && at.getAttribute; at = at.parentElement) {
        if (at.id && document.getElementById(at.id + '-hata')) return alanHatasiKalk(at);
      }
      return;
    }
    if (el.type === 'file' && el.files && !el.files.length) return;
    alanHatasiKalk(el);
    var bagli = el.getAttribute('data-hata-temizle');
    if (bagli) alanHatasiKalk(document.getElementById(bagli));
  };
  document.addEventListener('input', hataTemizle);
  document.addEventListener('change', hataTemizle);
  document.addEventListener('y-alan-degisti', hataTemizle);

  // 8c) Hata dönüşünde (422) adres POST adresinde kalır; yenileme "formu yeniden gönder?" diye sorar. Adrese formun GET adresi
  // yazılır: yenileme formu temiz açar. Sunucuda hiçbir şey (şifre dahil) saklanmaz. Önizleme / onay adımları listede yoktur.
  var GET_ADRESLERI = [
    [/^\/yonetim\/projeler$/, '/yonetim/projeler/yeni'],
    [/^\/yonetim\/projeler\/(\d+)$/, '/yonetim/projeler/$1/duzenle'],
    [/^\/yonetim\/hesap\/sifre$/, '/yonetim/hesap'],
    [/^\/yonetim\/turler(\/[a-z0-9-]+)?$/, '/yonetim/turler'],
    [/^\/yonetim\/vitrin\/(hero|teklif)$/, '/yonetim/vitrin?liste=$1'],
    [/^\/yonetim\/vitrin\/imza$/, '/yonetim/vitrin?liste=imza'],
    [/^(\/yonetim\/(planlayici|iceaktar|teklifler\/\d+))$/, '$1'],
  ];
  if (hataOzet && window.history && history.replaceState) {
    GET_ADRESLERI.some(function (a) {
      if (!a[0].test(location.pathname)) return false;
      var adres = location.pathname.replace(a[0], a[1]);
      if (adres.indexOf('?') < 0) adres += location.search; // teklif süzgeci korunur
      history.replaceState(history.state, '', adres);
      return true;
    });
  }

  // 9) "3 dk önce" yazıları sayfa açıkken güncel kalsın (dakikada bir; tam tarih title'da duruyor)
  var zamanlar = hepsi('time[data-goreli][datetime]');
  if (zamanlar.length) {
    var goreli = function (iso) {
      var sn = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
      if (sn < 60) return 'az önce';
      if (sn < 3600) return Math.floor(sn / 60) + ' dk önce';
      if (sn < 86400) return Math.floor(sn / 3600) + ' sa önce';
      var gun = Math.floor(sn / 86400);
      if (gun === 1) return 'dün';
      return gun <= 30 ? gun + ' gün önce' : null; // eski kayıtta sunucunun yazdığı tarih kalır
    };
    setInterval(function () {
      zamanlar.forEach(function (t) { var y = goreli(t.getAttribute('datetime')); if (y) t.textContent = y; });
    }, 60000);
  }

  // 9b) Dar ekranda yatay kayan sekme / süzgeç satırı: seçili öğe görünür olsun (yalnız satır kayar, sayfa oynamaz).
  // Yazı tipi gelince genişlikler değişebildiği için sayfa tamamen yüklenince bir kez daha ortalanır.
  var seciliOrtala = function () {
    hepsi('.y-sekme ul, .y-cipler').forEach(function (satir) {
      var secili = satir.querySelector('[aria-current]');
      if (!secili || satir.scrollWidth <= satir.clientWidth) return;
      var o = secili.getBoundingClientRect(), s = satir.getBoundingClientRect();
      satir.scrollLeft += o.left - s.left - (satir.clientWidth - o.width) / 2;
    });
  };
  seciliOrtala();
  window.addEventListener('load', seciliOrtala);

  // 10) Teklif ayrıntısı açılınca CSRF korumalı POST ile "okundu" işaretle (GET durumu değiştirmez; gizli sekmede görünür olana dek bekler)
  var otoOkundu = document.querySelector('form[data-oto-okundu]');
  if (otoOkundu && typeof fetch === 'function') {
    var okunduGonderildi = false;
    var okunduGonder = function () {
      if (okunduGonderildi) return;
      okunduGonderildi = true;
      var csrfAlan = otoOkundu.querySelector('input[name="_csrf"]');
      if (!csrfAlan || !csrfAlan.value) return;
      fetch(otoOkundu.action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Istek': 'fetch' },
        body: '_csrf=' + encodeURIComponent(csrfAlan.value)
      }).then(function (y) { return y.ok ? y.json() : null; }).then(function (veri) {
        if (!veri || !veri.ok) return;
        var okunduDugme = document.querySelector('[data-tk-okundu-btn]');
        var okunmadiDugme = document.querySelector('[data-tk-okunmadi-btn]');
        if (okunduDugme) okunduDugme.hidden = true;
        if (okunmadiDugme) okunmadiDugme.hidden = false;
        if (otoOkundu.remove) otoOkundu.remove();
        var secili = document.querySelector('.y-liste-kart > li.secili');
        if (secili) {
          secili.classList.remove('y-okunmamis');
          var etiket = secili.querySelector('.y-okunmadi-etiket');
          if (etiket && etiket.remove) etiket.remove();
        }
        if (veri.degisti) {
          var altSayac = document.querySelector('.y-tk-liste-alt .y-sonuc .y-okunmadi-etiket');
          if (altSayac) {
            var m = /(\d+)/.exec(altSayac.textContent);
            var kalanSayi = m ? Math.max(0, Number(m[1]) - 1) : 0;
            if (kalanSayi > 0) altSayac.textContent = kalanSayi + ' okunmamış';
            else {
              var onceki = altSayac.previousSibling;
              if (onceki && onceki.nodeType === 3) onceki.textContent = onceki.textContent.replace(/\s*·\s*$/, '');
              if (altSayac.remove) altSayac.remove();
            }
          }
        }
        if (typeof veri.okunmamis === 'number') {
          hepsi('.y-rozet').forEach(function (rz) {
            if (veri.okunmamis > 0) {
              rz.textContent = String(veri.okunmamis);
              rz.setAttribute('aria-label', veri.okunmamis + ' okunmamış teklif');
            } else if (rz.remove) rz.remove();
          });
        }
      }).catch(function () { /* ağ hatasında sessiz kal; düğmeyle elle işaretlenebilir */ });
    };
    if (document.visibilityState === 'hidden') {
      document.addEventListener('visibilitychange', function gorunurOldu() {
        if (document.visibilityState !== 'hidden') {
          document.removeEventListener('visibilitychange', gorunurOldu);
          okunduGonder();
        }
      });
    } else okunduGonder();
  }
})();
