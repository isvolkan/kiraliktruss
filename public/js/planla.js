// /planla sayfasının denetleyicisi: form ↔ keşif listesi ↔ 2B çizim ↔ 3B görünüm (planla-3d.js) ↔ mobil sekmeler ↔ benzer kurulumlar çekmecesi
// ↔ tarayıcıda saklanan son plan (planla-kayit.js).
// Hesabı public/js/planla-hesap.js yapar (sunucuyla aynı dosya). JS yoksa form sunucuda hesaplanır ("Yeniden hesapla").
(function () {
  'use strict';
  var H = window.PlanlaHesap;
  var form = document.querySelector('[data-planla]');
  if (!H || !form) return;

  var ayar = {};
  try { ayar = JSON.parse(document.getElementById('pl-ayar').textContent); } catch (e) { /* boş ayar: parça ve fiyat gizli kalır */ }

  var $ = function (s, k) { return (k || document).querySelector(s); };
  var $$ = function (s, k) { return Array.prototype.slice.call((k || document).querySelectorAll(s)); };
  var cizimKap = $('[data-cizim]', form);
  var uygulama = $('[data-uygulama]', form);
  var benzerAc = $('[data-benzer-ac]', form);
  var benzerSayi = $('[data-benzer-sayi]', form);
  var benzerBolum = $('[data-benzer-bolum]', form);
  var benzerKapat = $('[data-benzer-kapat]', form);
  var azHareket = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var kayit = window.PlanlaKayit;
  var OLCULER = ['cap', 'en', 'boy', 'yukseklik'];

  // Sitede açık varsayılan kalıp (yönetimde kale kapatılmışsa ilk açık kalıp; sunucu yazar)
  var VARSAYILAN_KALIP = form.getAttribute('data-varsayilan-kalip') || H.kalipSec('');
  function kalip() { var r = $('input[name="kalip"]:checked', form); return r ? r.value : VARSAYILAN_KALIP; }
  function kalipVar(k) { return $$('input[name="kalip"]', form).some(function (r) { return r.value === k; }); }
  function tip() { var r = $('input[name="tip"]:checked', form); return r ? r.value : ''; } // yalnız dairede anlamlı
  function radyoSec(ad, deger) {
    $$('input[name="' + ad + '"]', form).forEach(function (r) { r.checked = r.value === deger; });
  }
  function profil() {
    var s = $('#pl-profil');
    var o = s.options[s.selectedIndex];
    return { sira: s.selectedIndex, ad: o ? o.textContent : '', kesit: o ? Number(o.getAttribute('data-kesit')) || 30 : 30 };
  }
  function girdi() {
    return { cap: $('#pl-cap').value, en: $('#pl-en').value, boy: $('#pl-boy').value, yukseklik: $('#pl-yukseklik').value };
  }
  function secenek() {
    var g = $('#pl-gun');
    return { orta: $('#pl-orta').checked, gun: g ? g.value : '', tip: tip() };
  }

  // Benzer kurulumlar çekmecesi (sayfayı kaydırtmaz; sahne altından açılır)
  function benzerCekmeceAyarla(acik) {
    if (!benzerBolum || !benzerAc) return;
    benzerBolum.hidden = !acik;
    benzerAc.setAttribute('aria-expanded', String(acik));
  }
  if (benzerAc && benzerBolum) {
    benzerAc.addEventListener('click', function () {
      benzerCekmeceAyarla(benzerBolum.hidden);
    });
  }
  if (benzerKapat) {
    benzerKapat.addEventListener('click', function () {
      benzerCekmeceAyarla(false);
      if (benzerAc) benzerAc.focus();
    });
  }
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && benzerBolum && !benzerBolum.hidden) {
      benzerCekmeceAyarla(false);
      if (benzerAc) benzerAc.focus();
    }
  });

  // Mobil sekmeler (Kalıp | Ölçü | Liste) — klavye ok tuşlarıyla da gezilir
  var mobilSekmeler = $$('[data-mobil-sekme]', form);
  function mobilSekmeSec(ad, odakla) {
    if (!uygulama) return;
    uygulama.setAttribute('data-mobil-aktif', ad);
    mobilSekmeler.forEach(function (b) {
      var aktif = b.getAttribute('data-mobil-sekme') === ad;
      b.setAttribute('aria-selected', String(aktif));
      b.tabIndex = aktif ? 0 : -1;
      if (aktif && odakla) b.focus();
    });
  }
  mobilSekmeler.forEach(function (b, i) {
    b.addEventListener('click', function () { mobilSekmeSec(b.getAttribute('data-mobil-sekme'), false); });
    b.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowRight') { e.preventDefault(); mobilSekmeSec(mobilSekmeler[(i + 1) % mobilSekmeler.length].getAttribute('data-mobil-sekme'), true); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); mobilSekmeSec(mobilSekmeler[(i - 1 + mobilSekmeler.length) % mobilSekmeler.length].getAttribute('data-mobil-sekme'), true); }
    });
  });

  // Dar ekranda (<1024 px, sekmeli görünüm) panellere tabpanel rolü ve sekme etiketi verilir; masaüstünde üç bölüm birden
  // görünür ve sekme yoktur, bu yüzden roller kaldırılır (bölümün kendi anlamı ve etiketi geri gelir).
  var darEkran = window.matchMedia ? matchMedia('(max-width: 1023.98px)') : null;
  function panelRolleri() {
    mobilSekmeler.forEach(function (b) {
      var panel = document.getElementById(b.getAttribute('aria-controls'));
      if (!panel) return;
      if (!panel.hasAttribute('data-ilk-etiket')) panel.setAttribute('data-ilk-etiket', panel.getAttribute('aria-labelledby') || '');
      if (darEkran && darEkran.matches) {
        panel.setAttribute('role', 'tabpanel');
        panel.setAttribute('aria-labelledby', b.id);
      } else {
        panel.removeAttribute('role');
        var ilk = panel.getAttribute('data-ilk-etiket');
        if (ilk) panel.setAttribute('aria-labelledby', ilk); else panel.removeAttribute('aria-labelledby');
      }
    });
  }
  panelRolleri();
  if (darEkran && darEkran.addEventListener) darEkran.addEventListener('change', panelRolleri);

  // Kalıp değişince: o kalıbın ölçü alanları görünür, sınırlar güncellenir, değerler sınıra çekilir
  // (ilk = true: eldeki değerler korunur; ilk açılış, kayıttan geri yükleme ve daire tipi değişimi)
  function kalibiUygula(ilk) {
    var k = H.KALIPLAR[kalip()];
    var kullanilan = H.olcuListesi(kalip(), tip());
    OLCULER.forEach(function (ad) {
      var kutu = $('[data-olcu="' + ad + '"]', form);
      var kullan = kullanilan.indexOf(ad) >= 0;
      kutu.hidden = !kullan;
      var sayi = $('#pl-' + ad), kay = $('#pl-' + ad + '-k');
      sayi.disabled = !kullan;
      if (k.olculer.indexOf(ad) < 0) return;
      var s = k.sinir[ad];
      sayi.min = kay.min = s[0];
      sayi.max = kay.max = s[1];
      $('[data-sinir-yazi]', kutu).textContent = H.m(s[0]) + '–' + H.m(s[1]) + ' m';
      if (!ilk) sayi.value = k.varsayilan[ad]; // kalıp değişince o kalıbın mantıklı başlangıcı
      kay.value = sayi.value;
    });
    $('[data-orta]', form).hidden = !k.orta;
    $('[data-tip]', form).hidden = !k.tipler;
    $$('input[name="tip"]', form).forEach(function (r) { r.disabled = !k.tipler; });
    // Bu tür kurulumlarımız: seçili kalıbın sayısı; eşleşme yoksa düğme gizlenir, çekmece kapanır
    if (benzerBolum) {
      var adet = 0;
      $$('[data-benzer]', benzerBolum).forEach(function (u) {
        var b = u.getAttribute('data-benzer') === kalip();
        u.hidden = !b;
        if (b) adet = u.children.length;
      });
      if (benzerAc) benzerAc.hidden = !adet;
      if (benzerSayi) benzerSayi.textContent = String(adet);
      if (!adet) benzerCekmeceAyarla(false);
    }
  }

  // Son planın tamamı (görünmeyen ama kalıba ait ölçü dahil: yalnız halkaya geçip dönünce yükseklik kaybolmasın)
  function planiSakla() {
    if (!kayit) return;
    var g = $('#pl-gun');
    kayit.yaz({
      kalip: kalip(), olculer: H.olculeriDuzenle(kalip(), girdi()), tip: tip(),
      orta: $('#pl-orta').checked, profil: profil().ad, gun: g ? g.value : '',
    });
  }

  // Kayıttaki planı forma yazar. Her alan ayrı denetlenir: tanınmayan ya da bozuk değerin yerine varsayılan kalır
  function kayitliPlaniUygula(plan) {
    // Tanınmayan ya da yönetimde kapatılmış (sayfada düğmesi olmayan) kalıp: kayıt atılır, sayfa varsayılanla kalır
    if (!Object.prototype.hasOwnProperty.call(H.KALIPLAR, plan.kalip) || !kalipVar(plan.kalip)) { kayit.sil(); return; }
    radyoSec('kalip', plan.kalip);
    radyoSec('tip', H.tipSec('daire', plan.tip)); // başka kalıptayken de: daireye dönünce son seçilen yapı
    kalibiUygula(false); // sınırlar ve varsayılanlar
    var olcu = H.olculeriDuzenle(plan.kalip, plan.olculer);
    H.KALIPLAR[plan.kalip].olculer.forEach(function (ad) { $('#pl-' + ad).value = String(olcu[ad]); });
    var s = $('#pl-profil');
    for (var i = 0; i < s.options.length; i++) if (s.options[i].textContent === plan.profil) { s.selectedIndex = i; break; }
    $('#pl-orta').checked = plan.orta === true;
    var g = $('#pl-gun'), gun = Math.round(Number(plan.gun));
    if (g && gun >= 1 && gun <= 60) g.value = String(gun);
  }

  var son = null;
  var sonMetretul = null;
  // sakla = false: ilk açılış ve sıfırlama (kullanıcı bir şey değiştirmedi)
  function guncelle(sakla) {
    var p = profil();
    var h = H.hesapla(kalip(), girdi(), ayar, secenek());
    son = { h: h, profil: p };
    if (sakla !== false) planiSakla();
    H.ozetYaz(form, h, p.ad); // plan özeti paneli (planla-hesap.js; yönetim önizlemesi de aynı işlevi kullanır)

    // Metretül değişince ölçülü sayı güncelleme vurgusu (180 ms, hareket azaltmada kapalı)
    if (!azHareket && sonMetretul !== null && sonMetretul !== h.metretul) {
      var mt = $('[data-h="metretul"]', form);
      if (mt) { mt.classList.remove('pl-tik'); void mt.offsetWidth; mt.classList.add('pl-tik'); }
    }
    sonMetretul = h.metretul;

    // Sahne üst bilgisi ve mobil özet şeritleri
    var sb = $('[data-sahne-bilgi]', form);
    if (sb) {
      var strong = $('strong', sb);
      var olcuEl = $('[data-sahne-olcu]', sb);
      var prEl = $('[data-sahne-profil]', sb);
      if (strong) strong.textContent = h.kalipAdi;
      if (olcuEl) olcuEl.textContent = H.olcuKisa(h);
      if (prEl) prEl.textContent = (h.orta ? '· Orta kiriş ' : '') + '· ' + p.ad;
    }
    var mMetin = H.m(h.metretul) + ' m';
    var mm = $('[data-mobil-m]', form);
    var mma = $('[data-mobil-m-alt]', form);
    var mk = $('[data-mobil-kalip]', form);
    if (mm) mm.textContent = mMetin;
    if (mma) mma.textContent = mMetin;
    if (mk) mk.textContent = h.kalipAdi;

    cizimKap.innerHTML = H.svgCiz(h, { kesit: p.kesit / 100 });
    // Adres çubuğu: sayfa yenilense ya da paylaşılsa da aynı plan açılsın
    try {
      var q = new URLSearchParams();
      q.set('kalip', h.kalip);
      if (h.tip) q.set('tip', h.tip);
      H.olcuListesi(h.kalip, h.tip).forEach(function (ad) { q.set(ad, String(h.olculer[ad])); });
      if (p.sira > 0) q.set('profil', String(p.sira));
      if (h.orta) q.set('orta', 'on');
      if (h.fiyat && h.fiyat.gun > 1) q.set('gun', String(h.fiyat.gun));
      history.replaceState(null, '', location.pathname + '?' + q.toString());
    } catch (e) { /* eski tarayıcı: adres güncellenmez */ }
    document.dispatchEvent(new CustomEvent('planla:degisti', { detail: son }));
  }

  // Dışarıdan (3B ölçü etiketinden) tek ölçüyü güncelleme yardımcısı
  function olcuAyarla(ad, deger) {
    var sayi = $('#pl-' + ad), kay = $('#pl-' + ad + '-k');
    if (!sayi || sayi.disabled) return;
    var k = H.KALIPLAR[kalip()];
    var s = k.sinir[ad];
    if (!s) return;
    var n = H.sayiOku(String(deger));
    if (!isFinite(n)) return;
    n = Math.min(s[1], Math.max(s[0], Math.round(n * 10) / 10));
    sayi.value = String(n);
    kay.value = String(n);
    guncelle();
  }

  // Kaydırıcı ↔ sayı kutusu + 3B etiket odak eşlemesi
  OLCULER.forEach(function (ad) {
    var sayi = $('#pl-' + ad), kay = $('#pl-' + ad + '-k');
    var kutu = $('[data-olcu="' + ad + '"]', form);
    kay.addEventListener('input', function () { sayi.value = kay.value; guncelle(); });
    sayi.addEventListener('input', function () {
      var n = H.sayiOku(sayi.value);
      if (isFinite(n)) kay.value = n;
      guncelle();
    });
    sayi.addEventListener('change', function () {
      var h = H.olculeriDuzenle(kalip(), girdi(), tip());
      sayi.value = h[ad];
      kay.value = h[ad];
      guncelle();
    });
    if (kutu) {
      var odakBildir = function (acik) {
        document.dispatchEvent(new CustomEvent('planla:olcu-odak', { detail: { ad: acik ? ad : null } }));
      };
      kutu.addEventListener('pointerenter', function () { odakBildir(true); });
      kutu.addEventListener('pointerleave', function () { odakBildir(false); });
      kutu.addEventListener('focusin', function () { odakBildir(true); });
      kutu.addEventListener('focusout', function () { odakBildir(false); });
    }
  });
  $$('input[name="kalip"]', form).forEach(function (r) { r.addEventListener('change', function () { kalibiUygula(false); guncelle(); }); });
  $$('input[name="tip"]', form).forEach(function (r) { r.addEventListener('change', function () { kalibiUygula(true); guncelle(); }); });
  $('#pl-profil').addEventListener('change', guncelle);
  $('#pl-orta').addEventListener('change', guncelle);
  if ($('#pl-gun')) $('#pl-gun').addEventListener('input', guncelle);

  // Sıfırla: varsayılan plana dönülür ve kayıt silinir
  var sifirla = $('[data-sifirla]', form);
  if (sifirla) {
    sifirla.addEventListener('click', function () {
      radyoSec('kalip', VARSAYILAN_KALIP);
      radyoSec('tip', H.KALIPLAR.daire.varsayilanTip);
      $('#pl-profil').selectedIndex = 0;
      $('#pl-orta').checked = false;
      if ($('#pl-gun')) $('#pl-gun').value = '1';
      var hata = $('[data-gonder-hata]', form);
      if (hata) hata.hidden = true;
      benzerCekmeceAyarla(false);
      kalibiUygula(false);
      guncelle(false);
      if (kayit) kayit.sil();
      try { history.replaceState(null, '', location.pathname); } catch (e) { /* adres güncellenmez */ }
      document.dispatchEvent(new CustomEvent('planla:sifirla'));
    });
  }

  // Gönderim: plan sunucuya kaydedilir (3B varsa küçük görüntüsüyle), dönen adresle teklif sayfasına gidilir.
  var gonderiliyor = false;
  form.addEventListener('submit', function (e) {
    var dugme = e.submitter;
    if (dugme && dugme.getAttribute('formmethod') === 'get') return; // "Yeniden hesapla" (JS'de gizli)
    if (!window.fetch || gonderiliyor) return;
    e.preventDefault();
    gonderiliyor = true;
    var dugmeler = $$('[data-gonder], [data-gonder-mobil]', form);
    dugmeler.forEach(function (d) { d.setAttribute('aria-busy', 'true'); });
    var hata = $('[data-gonder-hata]', form);
    if (hata) hata.hidden = true;
    var g = girdi(), s = secenek();
    planiSakla(); // teklife giden plan, sayfaya dönülünce de aynı açılsın
    var veri = { kalip: kalip(), cap: g.cap, en: g.en, boy: g.boy, yukseklik: g.yukseklik, tip: s.tip, profil: String(profil().sira), orta: s.orta, gun: s.gun };
    try { if (window.Planla3D && window.Planla3D.goruntu) veri.gorsel = window.Planla3D.goruntu(); } catch (err) { /* görüntü isteğe bağlı */ }
    fetch(form.action, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(veri) })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (j) { location.href = j.adres; })
      .catch(function () {
        gonderiliyor = false;
        dugmeler.forEach(function (d) { d.removeAttribute('aria-busy'); });
        if (hata) {
          hata.textContent = 'Plan kaydedilemedi. Bir daha deneyin ya da bizi arayın.';
          hata.hidden = false;
        }
        if (window.innerWidth < 1024) mobilSekmeSec('liste', false);
      });
  });

  window.Planla = { son: function () { return son; }, olcuAyarla: olcuAyarla };
  try {
    var kayitli = kayit && kayit.geriYuklenecek();
    if (kayitli) kayitliPlaniUygula(kayitli);
    kalibiUygula(true);
    guncelle(false);
  } finally {
    document.documentElement.classList.remove('pl-kayit-bekle');
  }
  document.dispatchEvent(new CustomEvent('planla:hazir', { detail: son }));
})();
