// Yönetim: canlı önizleme (sitenin gerçek kesiti, kaydetmeden). Kütüphanesiz. Mimari: docs/yonetim-elestiri/tasarim-yonu-son.md §3;
// görünüm A yönü stüdyosu (yonler-son.md §3.4 + öneri: B'den [Sitedeki | Taslak]).
// Kesit aynı kaynaklı bir iframe'dedir (/yonetim/onizleme/kabuk/:kesit; betiksiz, sandbox="allow-same-origin"). İframe bir kez
// yüklenir; sonra panel her değişiklikte yalnız kesitin HTML'ini ister ve iframe içindeki [data-kesit] öğesine yazar.
//
// API (window.Onizleme):
//   Onizleme.kok(cerceve)           iframe içindeki [data-kesit] öğesi (yüklenmediyse null). Planlayıcı gibi istemcide
//                                   çizen sayfalar buna doğrudan yazar.
//   Onizleme.bagla({ cerceve, form, kesit, adres, ek, bekleme, ilk })
//       cerceve  .y-cerceve öğesi (içinde iframe). Ölçek, yükseklik, tema ve [Bilgisayar | Telefon] seçimi buradan yönetilir.
//                data-sigdir varsa (stüdyo düzeni) çerçeve kabına (parent) hem enden hem boydan sığdırılır; kesit çok uzunsa
//                ölçek %40'ın altına inmez, kap kayar. Sahnedeki [data-olcek-yazi] "1440 px · %69" olur.
//       form     ayarların formu; adı olan alan değişince kesit yeniden istenir (dosya alanları gönderilmez).
//       kesit    yalnız bilgi (ör. 'hero'); adres verilmezse istek atılmaz (yalnız çerçeve yönetilir).
//       adres    POST adresi (ör. '/yonetim/onizleme/vitrin'); gövde formun alanları (URLSearchParams) + ek().
//       ek       function(govde) — gövdeye alan ekler (ör. liste adı)
//       sitedeki { alan: değer } — kayıtlı değerler; verilirse [Sitedeki] bu alanları formdakinin yerine gönderir
//       bekleme  yazı/sayı alanında bekleme (ms; varsayılan 250). Tıklama ve seçim hemen gönderilir.
//       ilk      true: iframe yüklenince bir kez istenir (ör. karışık modda film şeridi kesitle aynı olsun)
//     Dönüş: { yenile(), kok(), olc(), dinle(fn), surum() } — dinle(fn): her başarılı yanıttan sonra fn(json, kok) çağrılır.
//     Formda 'onizle-yenile' olayı tetiklenirse kesit hemen yeniden istenir (kod ile değişen alanlar için).
//     [Sitedeki | Taslak]: sahnedeki [data-surum-sec="sitedeki|taslak"] düğmeleri. "Sitedeki" formun sayfa açıldığındaki (kayıtlı)
//     hâliyle çizer; form değişince kendiliğinden "Taslak"a döner. Sayfa betiği de dinleyebilir: form'da 'onizle-surum' olayı.
//   Telefonda "Düzenle · Önizle": [data-onz-duzen] kabının içindeki [data-onz-sekme] düğmeleri (y-onizleme.css).
(function () {
  'use strict';
  var TELEFON = window.matchMedia ? window.matchMedia('(max-width: 767.98px)') : { matches: false, addEventListener: function () {} };
  var hepsi = function (s, k) { return Array.prototype.slice.call((k || document).querySelectorAll(s)); };
  var ENAZ = 0.4; // stüdyoda okunabilir en küçük ölçek; altına inmez, kap kayar

  function iframeOf(cerceve) { return cerceve && cerceve.querySelector('iframe'); }
  function belge(cerceve) {
    var f = iframeOf(cerceve);
    try { return f && f.contentDocument && f.contentDocument.readyState !== 'uninitialized' ? f.contentDocument : null; } catch (e) { return null; }
  }
  function kok(cerceve) { var d = belge(cerceve); return d ? d.querySelector('[data-kesit]') : null; }

  // Çerçeve: ölçek (--olcek), yükseklik (--cizim-y = kesitin boyu), tema, cihaz
  function cerceveYonet(cerceve) {
    var f = iframeOf(cerceve);
    var sahne = cerceve.closest('.y-sahne') || document;
    var form = cerceve.closest('form');
    var arama = form || document;
    var secim = cerceve.getAttribute('data-cihaz') || 'masaustu'; // kullanıcının masaüstündeki seçimi
    var sigdir = cerceve.hasAttribute('data-sigdir');
    var olcekYazi = sahne.querySelector ? sahne.querySelector('[data-olcek-yazi]') : null;
    var cizimG = function () { return cerceve.getAttribute('data-cihaz') === 'telefon' ? 390 : 1440; };
    var kesitY = 0;

    function olc() {
      var k = kok(cerceve);
      if (k) {
        var y = Math.ceil(k.getBoundingClientRect().height);
        if (y > 40) { kesitY = y; cerceve.style.setProperty('--cizim-y', y + 'px'); }
      }
      var kap = cerceve.parentNode;
      var g = (sigdir ? kap.clientWidth : cerceve.parentNode.clientWidth) || cizimG();
      var olcek = Math.min(1, g / cizimG());
      if (sigdir && !TELEFON.matches && kesitY) {
        var boy = kap.clientHeight;
        if (boy > 40) olcek = Math.min(olcek, Math.max(boy / kesitY, Math.min(olcek, ENAZ)));
      }
      olcek = Math.round(olcek * 10000) / 10000;
      cerceve.style.setProperty('--olcek', String(olcek));
      if (olcekYazi) olcekYazi.textContent = cizimG() + ' px · %' + Math.round(olcek * 100);
    }
    function temaYaz() {
      var d = belge(cerceve);
      if (d && d.documentElement) d.documentElement.setAttribute('data-tema', document.documentElement.getAttribute('data-tema') || 'acik');
    }
    function cihazYaz() {
      var c = TELEFON.matches ? 'telefon' : secim;
      cerceve.setAttribute('data-cihaz', c);
      hepsi('[data-cihaz-sec]', arama).forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-cihaz-sec') === c)); });
      var d = belge(cerceve);
      if (d && d.body) d.body.setAttribute('data-genislik', String(cizimG()));
      kesitY = 0;
      olc();
      // Genişlik değişince kesit yeniden dizilir; görseller ve yazı tipi gelince boy değişebilir
      setTimeout(olc, 60);
    }
    hepsi('[data-cihaz-sec]', arama).forEach(function (b) {
      b.addEventListener('click', function () { secim = b.getAttribute('data-cihaz-sec'); cihazYaz(); });
    });
    if (TELEFON.addEventListener) TELEFON.addEventListener('change', cihazYaz);
    if (window.ResizeObserver) new ResizeObserver(function () { olc(); }).observe(cerceve.parentNode);
    else window.addEventListener('resize', olc);
    new MutationObserver(temaYaz).observe(document.documentElement, { attributes: true, attributeFilter: ['data-tema'] });

    function yuklendi() {
      temaYaz();
      cihazYaz();
      var d = belge(cerceve);
      if (d) d.addEventListener('load', olc, true); // içerideki görseller yüklendikçe boy
      if (d && d.fonts && d.fonts.ready) d.fonts.ready.then(olc);
    }
    if (f) {
      f.addEventListener('load', yuklendi);
      if (belge(cerceve) && belge(cerceve).readyState === 'complete' && kok(cerceve)) yuklendi();
    }
    cerceve.addEventListener('onz-gorundu', function () { setTimeout(olc, 0); });
    cihazYaz();
    return { olc: olc, yuklendi: yuklendi };
  }

  function bagla(s) {
    var cerceve = s.cerceve, form = s.form;
    var yonetim = cerceveYonet(cerceve);
    var dinleyiciler = [];
    var sahne = cerceve.closest('.y-sahne') || cerceve.parentNode;
    var durum = sahne.querySelector('[data-onizleme-durum]');
    var denetim = null, zaman = null, sira = 0;
    var surum = 'taslak';
    var surumDugmeleri = hepsi('[data-surum-sec]', sahne);

    function durumYaz(metin) { if (durum) { durum.textContent = metin; durum.hidden = !metin; } }

    function govde() {
      var g = new URLSearchParams();
      if (form) {
        new FormData(form).forEach(function (v, k) { if (typeof v === 'string') g.append(k, v); });
      }
      if (s.ek) s.ek(g);
      return g;
    }
    // Sitedeki (kayıtlı) hâl: sayfa açıldığındaki form. Hata sonrası (422) formda kaydedilmemiş değerler durduğu için
    // sayfa betiği kayıtlı alanları s.sitedeki ile verir; yalnız o alanlar ezilir (jeton ve diğerleri korunur).
    var ilk = govde();
    if (s.sitedeki) Object.keys(s.sitedeki).forEach(function (k) { ilk.set(k, s.sitedeki[k] == null ? '' : String(s.sitedeki[k])); });
    var ilkGovde = ilk.toString();

    function iste() {
      clearTimeout(zaman);
      if (!s.adres) return;
      if (denetim) denetim.abort(); // eski istek iptal: yalnız son ayarın kesiti yazılır
      denetim = window.AbortController ? new AbortController() : null;
      var n = ++sira;
      cerceve.setAttribute('aria-busy', 'true');
      fetch(s.adres, {
        method: 'POST', credentials: 'same-origin', body: surum === 'sitedeki' ? new URLSearchParams(ilkGovde) : govde(),
        headers: { Accept: 'application/json' }, signal: denetim ? denetim.signal : undefined,
      })
        .then(function (r) { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
        .then(function (j) {
          if (n !== sira) return;
          var k = kok(cerceve);
          if (k && typeof j.html === 'string') k.innerHTML = j.html; // yalnız kesit öğesine yazılır (iframe betiksiz)
          durumYaz('');
          cerceve.removeAttribute('aria-busy');
          dinleyiciler.forEach(function (fn) { fn(j, k); });
          yonetim.olc();
          setTimeout(yonetim.olc, 120);
        })
        .catch(function (e) {
          if (e && e.name === 'AbortError') return;
          if (n !== sira) return;
          cerceve.removeAttribute('aria-busy');
          durumYaz('Önizleme güncellenemedi. Ayarlarınız duruyor; bağlantıyı denetleyip yeniden deneyin.'); // eski görünüm kalır
        });
    }

    function surumYaz(ad, iste_) {
      surum = ad === 'sitedeki' ? 'sitedeki' : 'taslak';
      surumDugmeleri.forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-surum-sec') === surum)); });
      sahne.setAttribute('data-surum', surum);
      if (form) form.dispatchEvent(new CustomEvent('onizle-surum', { detail: { surum: surum } }));
      if (iste_) iste();
    }
    surumDugmeleri.forEach(function (b) {
      b.addEventListener('click', function () { if (b.getAttribute('data-surum-sec') !== surum) surumYaz(b.getAttribute('data-surum-sec'), true); });
    });

    function planla(e) {
      var el = e && e.target;
      if (el && (!el.name || el.type === 'file' || el.hasAttribute('data-onizleme-yok'))) return;
      if (surum === 'sitedeki') surumYaz('taslak', false); // değişiklik yapılınca taslak görünür
      var yazi = el && (el.tagName === 'TEXTAREA' || /^(text|number|search|email|tel|url)$/.test(el.type || ''));
      clearTimeout(zaman);
      if (yazi && e.type === 'input') zaman = setTimeout(iste, s.bekleme || 250);
      else if (!(yazi && e.type === 'change')) iste(); // sayı alanının change'i input'tan sonra gelir: yinelenmesin
    }
    if (form) {
      form.addEventListener('input', planla);
      form.addEventListener('change', planla);
      form.addEventListener('onizle-yenile', function () { if (surum === 'sitedeki') surumYaz('taslak', false); iste(); });
    }
    if (s.ilk && s.adres) {
      var f = iframeOf(cerceve);
      if (belge(cerceve) && belge(cerceve).readyState === 'complete' && kok(cerceve)) iste();
      else if (f) f.addEventListener('load', function () { iste(); }, { once: true });
    }
    surumYaz('taslak', false);
    return {
      yenile: iste,
      kok: function () { return kok(cerceve); },
      olc: yonetim.olc,
      dinle: function (fn) { dinleyiciler.push(fn); },
      surum: function () { return surum; },
    };
  }

  // Telefonda "Düzenle · Önizle": [data-onz-duzen] kabının data-gorunen'i değişir (CSS hangisinin görüneceğini seçer).
  // Düğmeler kabın içindedir (komuta şeridi de kabın içinde: stüdyo formu kabın kendisidir).
  hepsi('[data-onz-duzen]').forEach(function (duzen) {
    var dugmeler = hepsi('[data-onz-sekme]', duzen);
    function sec(ad, odakla) {
      duzen.setAttribute('data-gorunen', ad);
      dugmeler.forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-onz-sekme') === ad)); });
      if (ad === 'onizle') {
        hepsi('.y-cerceve', duzen).forEach(function (c) { c.dispatchEvent(new CustomEvent('onz-gorundu')); });
        window.dispatchEvent(new Event('resize'));
      }
      if (odakla) window.scrollTo(0, 0); // yeni panel baştan görünsün
    }
    dugmeler.forEach(function (b) { b.addEventListener('click', function () { sec(b.getAttribute('data-onz-sekme'), true); }); });
    sec(duzen.getAttribute('data-gorunen') || 'duzenle', false);
  });

  window.Onizleme = { bagla: bagla, kok: kok };
})();
