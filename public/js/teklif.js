// Teklif iste: üç adımlı form, tarayıcıda doğrulama (sunucuyla aynı cümleler), canlı "Talebiniz" özeti.
// JS yoksa sayfa tek uzun form olarak çalışır; bu dosya yüklenince adımlara bölünür. Teşekkür sayfasında yalnız taslağı siler.
(function () {
  'use strict';
  var TASLAK = 'tk-taslak'; // sessionStorage: yalnız etkinlik ve ölçü alanları (ad, telefon, e-posta saklanmaz)
  var depo = {
    oku: function () { try { return JSON.parse(sessionStorage.getItem(TASLAK)) || {}; } catch (e) { return {}; } },
    yaz: function (v) { try { sessionStorage.setItem(TASLAK, JSON.stringify(v)); } catch (e) { /* gizli pencere */ } },
    sil: function () { try { sessionStorage.removeItem(TASLAK); } catch (e) { /* yok */ } },
  };

  var kok = document.querySelector('[data-teklif]');
  if (!kok) { if (document.querySelector('[data-tesekkur]')) depo.sil(); return; }

  var form = kok.querySelector('.tkf-form');
  var adimlar = Array.prototype.slice.call(form.querySelectorAll('.tkf-adim'));
  var adimBaglantilari = Array.prototype.slice.call(kok.querySelectorAll('[data-adim-git]'));
  var kiris = kok.querySelector('.tkf-kiris span');
  var duyuru = kok.querySelector('[data-adim-duyuru]');
  var eylem = form.querySelector('.tkf-eylem');
  var geri = eylem.querySelector('.tkf-geri');
  var ileri = eylem.querySelector('.tkf-ileri');
  var gonder = eylem.querySelector('.gonder');
  var azHareket = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var planli = kok.hasAttribute('data-planli');
  var SON = adimlar.length - 1;
  var simdiki = 0;

  function alan(ad) { return form.querySelector('[data-alan="' + ad + '"]'); }
  function oge(ad) { return form.elements.namedItem(ad); }
  function deger(ad) {
    if (ad === 'etkinlik_turu') { var r = form.querySelector('input[name="etkinlik_turu"]:checked'); return r ? r.value : ''; }
    return String(oge(ad).value || '').trim();
  }
  function ilkDenetim(ad) { return alan(ad).querySelector('input, textarea'); }
  function adimNo(ad) { return adimlar.indexOf(alan(ad).closest('.tkf-adim')); }

  // ---------- Doğrulama (kurallar validators/index.js ile aynı; cümleler alanın data-mesaj'ında) ----------
  function tamSayiAralikta(v, az, cok) { return /^\d+$/.test(v) && Number(v) >= az && Number(v) <= cok; }
  function hataMetni(ad) {
    var kap = alan(ad), m = kap.dataset.mesaj, v = deger(ad), e = ilkDenetim(ad);
    switch (ad) {
      case 'etkinlik_turu': return v ? '' : m;
      case 'sehir': return v.length >= 2 && v.length <= 60 ? '' : m;
      case 'tarih':
        if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return m;
        return v < e.min ? kap.dataset.mesajGecmis : '';
      case 'gun_sayisi': return tamSayiAralikta(v, 1, 60) ? '' : m;
      case 'metretul':
        if (e.validity.badInput) return m;
        return !v || tamSayiAralikta(v, 1, 5000) ? '' : m;
      case 'mesaj': return v.length <= 2000 ? '' : m;
      case 'ad_soyad': return v.length >= 3 && v.length <= 80 ? '' : m;
      case 'firma': return v.length <= 100 ? '' : m;
      case 'telefon': return v && new RegExp(e.dataset.kural).test(v.replace(/[\s()-]/g, '')) ? '' : m;
      case 'eposta': return /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[^\s@.\d]{2,}$/.test(v) ? '' : m;
      case 'kvkk': return e.checked ? '' : m;
      default: return '';
    }
  }

  // Alanın altına hata cümlesini yazar (boş cümle: hatayı kaldırır)
  function hataYaz(ad, metin) {
    var kap = alan(ad), id = ad + '-hata', p = document.getElementById(id);
    var denetimler = [ilkDenetim(ad)];
    var grup = kap.querySelector('[role="radiogroup"]');
    if (grup) denetimler.push(grup);
    kap.classList.toggle('hatali', !!metin);
    if (metin) {
      if (!p) { p = document.createElement('p'); p.className = 'alan-hata'; p.id = id; p.setAttribute('aria-live', 'polite'); kap.appendChild(p); }
      p.textContent = metin;
    } else if (p) p.remove();
    denetimler.forEach(function (d) {
      var ek = (d.getAttribute('aria-describedby') || '').split(' ').filter(function (x) { return x && x !== id; });
      if (metin) { ek.push(id); d.setAttribute('aria-invalid', 'true'); } else d.removeAttribute('aria-invalid');
      if (ek.length) d.setAttribute('aria-describedby', ek.join(' ')); else d.removeAttribute('aria-describedby');
    });
  }

  // Adım işaretleri her zaman sayfadaki hatalı alanlardan üretilir
  function adimIsaretle() {
    adimBaglantilari.forEach(function (b, i) {
      var sorunlu = !!adimlar[i].querySelector('[data-alan].hatali');
      b.classList.toggle('hatali', sorunlu);
      b.querySelector('.tkf-adim-hata').hidden = !sorunlu;
    });
  }

  // Verilen adımları denetler; hatalı alan adlarını form sırasıyla döndürür
  function denetle(adimListesi) {
    var hatali = [];
    adimListesi.forEach(function (i) {
      Array.prototype.forEach.call(adimlar[i].querySelectorAll('[data-alan]'), function (k) {
        var m = hataMetni(k.dataset.alan);
        hataYaz(k.dataset.alan, m);
        if (m) hatali.push(k.dataset.alan);
      });
    });
    adimIsaretle();
    return hatali;
  }

  // ---------- Görünür kaydırma ve odak ----------
  // Yapışık üst çubuğun altı ile yapışık alt düğme çubuğunun üstü arasında kalan alan
  function gorunurAralik() {
    var ust = document.querySelector('.ust');
    var cubuk = eylem.getBoundingClientRect();
    var altCubuk = cubuk.bottom >= window.innerHeight - 2 && cubuk.top < window.innerHeight ? cubuk.height : eylem.offsetHeight;
    return { ust: (ust ? ust.getBoundingClientRect().height : 0) + 12, alt: window.innerHeight - altCubuk - 8 };
  }
  // kap tümüyle görünsün (etiket + alan + hata cümlesi). Sığdığı kadarıyla alttaki öteki hata cümleleri de
  // görünür alana alınır: hiçbir cümle düğme çubuğunun kenarında yarım kalmasın.
  function gorunurYap(kap) {
    var a = gorunurAralik(), r = kap.getBoundingClientRect(), boy = a.alt - a.ust;
    var tepe = r.top, dip = r.bottom;
    Array.prototype.forEach.call(adimlar[simdiki].querySelectorAll('[data-alan].hatali'), function (k) {
      var alti = k.getBoundingClientRect().bottom;
      if (alti > dip && alti - tepe <= boy) dip = alti;
    });
    if (tepe >= a.ust && dip <= a.alt) return;
    window.scrollTo({ top: Math.max(0, window.scrollY + tepe - a.ust), behavior: azHareket ? 'instant' : 'smooth' });
  }
  function odakla(ad) {
    goster(adimNo(ad));
    var d = alan(ad).querySelector('input:checked') || ilkDenetim(ad);
    d.focus({ preventScroll: true });
    gorunurYap(alan(ad));
  }

  // ---------- Adımlar ----------
  function goster(i, secenek) {
    var s = secenek || {};
    var onceki = simdiki;
    simdiki = Math.max(0, Math.min(SON, i));
    kok.dataset.yon = simdiki < onceki ? 'geri' : 'ileri';
    adimlar.forEach(function (a, k) { a.classList.toggle('aktif', k === simdiki); });
    adimBaglantilari.forEach(function (b, k) {
      if (k === simdiki) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
      b.classList.toggle('gecildi', k < simdiki);
    });
    kiris.style.transform = 'scaleX(' + (simdiki + 1) / adimlar.length + ')';
    kok.dataset.adim = simdiki;
    geri.hidden = simdiki === 0;
    ileri.hidden = simdiki === SON;
    gonder.hidden = simdiki !== SON;
    if (simdiki === 0 && tarihYazisi) tarihSigdir(); // gizli adımda ölçülemiyordu
    if (s.duyur) duyuru.textContent = 'Adım ' + (simdiki + 1) + ' / ' + adimlar.length + ': ' + adimBaglantilari[simdiki].querySelector('.tkf-ad').textContent;
    if (s.odak) {
      adimlar[simdiki].focus({ preventScroll: true });
      // Formun başı üst çubuğun altında kaldıysa başlık ve adım çubuğu görünecek kadar yukarı dön
      var tepe = kok.querySelector('.tkf-bas').getBoundingClientRect().top - gorunurAralik().ust;
      if (tepe < 0) window.scrollTo({ top: Math.max(0, window.scrollY + tepe), behavior: 'instant' });
    }
  }

  // Hedef adıma kadar önceki adımlar geçerliyse hedef, değilse ilk eksik adım (hata yazmadan). Tarayıcının geri/ileri tuşu ve
  // sayfa yenilemesi doğrulamayı atlayıp boş adıma atlamasın.
  function ulasilabilir(hedef) {
    var n = 0;
    while (n < Math.min(hedef, SON) && Array.prototype.every.call(adimlar[n].querySelectorAll('[data-alan]'), function (k) { return !hataMetni(k.dataset.alan); })) n++;
    return n;
  }

  // İleri git: aradaki adımlar sırayla denetlenir; hatalı ilk adımda durulur. gecmis: tarayıcının "geri" tuşu önceki adıma dönsün
  function git(hedef) {
    for (var i = simdiki; i < hedef; i++) {
      var hatali = denetle([i]);
      if (hatali.length) { odakla(hatali[0]); return; }
    }
    if (hedef > simdiki) { try { history.pushState({ tkAdim: hedef }, ''); } catch (e) { /* yok */ } }
    goster(hedef, { odak: true, duyur: true });
  }

  form.noValidate = true; // tarayıcının balonu yerine alan altında tam cümle
  document.documentElement.classList.add('tk-sihirbaz');
  Array.prototype.forEach.call(form.querySelectorAll('[data-sayac], .tkf-bilmiyorum, .tkf-onayarlar'), function (e) { e.hidden = false; });

  ileri.addEventListener('click', function () { git(simdiki + 1); });
  geri.addEventListener('click', function () {
    if (history.state && history.state.tkAdim === simdiki) history.back(); else goster(simdiki - 1, { odak: true, duyur: true });
  });
  window.addEventListener('popstate', function (e) {
    goster(ulasilabilir((e.state && e.state.tkAdim) || 0), { odak: true, duyur: true });
  });
  adimBaglantilari.forEach(function (b, i) {
    b.addEventListener('click', function (e) { e.preventDefault(); if (i !== simdiki) git(i); });
  });
  // Enter: son adımdan önce "Devam" (metin alanında satır atlar)
  form.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' || e.isComposing || simdiki === SON || e.target.tagName !== 'INPUT') return;
    e.preventDefault();
    git(simdiki + 1);
  });
  form.addEventListener('submit', function (e) {
    if (simdiki < SON) { e.preventDefault(); git(simdiki + 1); return; }
    var hatali = denetle(adimlar.map(function (_, i) { return i; }));
    if (hatali.length) { e.preventDefault(); odakla(hatali[0]); return; }
    gonder.setAttribute('aria-disabled', 'true');
    gonder.textContent = 'Gönderiliyor…';
    if (form.dataset.gidiyor) e.preventDefault(); // çift tıklama
    form.dataset.gidiyor = '1';
  });
  window.addEventListener('pageshow', function () { // geri tuşuyla dönülürse düğme yeniden kullanılabilir
    delete form.dataset.gidiyor;
    gonder.removeAttribute('aria-disabled');
    gonder.textContent = 'Teklif isteğini gönder';
  });

  // ---------- Canlı özet, tarih yazısı, seçim fotoğrafı ----------
  var fisFoto = kok.querySelector('[data-fis-foto]');
  function tarihYaz(iso) {
    var d = new Date(iso + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || isNaN(d)) return null;
    return {
      uzun: d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }),
      kisa: d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }),
      gun: d.toLocaleDateString('tr-TR', { weekday: 'long', timeZone: 'UTC' }),
      fark: Math.round((d - new Date(oge('tarih').min + 'T00:00:00Z')) / 86400000),
    };
  }
  function ozetSatiri(anahtar, metin) {
    var dd = kok.querySelector('[data-ozet="' + anahtar + '"]');
    var yeni = metin || '—';
    if (!dd || dd.textContent === yeni) return;
    dd.textContent = yeni;
    dd.classList.toggle('bos', !metin);
    dd.classList.remove('yeni');
    void dd.offsetWidth; // aynı satırda animasyon yeniden başlasın
    dd.classList.add('yeni');
  }
  var tarihKutu = oge('tarih').closest('.tkf-tarih');
  var tarihYazisi = tarihKutu.querySelector('.tkf-tarih-yazi');
  function fisYaz() {
    var t = tarihYaz(deger('tarih')), gun = deger('gun_sayisi'), m = deger('metretul'), tur = deger('etkinlik_turu');
    ozetSatiri('etkinlik', tur);
    ozetSatiri('sehir', deger('sehir'));
    ozetSatiri('tarih', t ? t.uzun : '');
    ozetSatiri('sure', gun ? gun + ' gün' : '');
    ozetSatiri('metretul', m ? m + ' metretül' : 'Biz hesaplarız');
    ozetSatiri('kurulum', oge('kurulum').checked ? 'İstiyorum' : 'İstemiyorum');
    ozetSatiri('iletisim', [deger('ad_soyad'), deger('telefon')].filter(Boolean).join(', '));
    kok.querySelector('[data-mini]').textContent = [tur, deger('sehir'), t ? t.uzun : '', gun ? gun + ' gün' : '', m ? m + ' metretül' : ''].filter(Boolean).join(', ');
    // Tarih kutusunun üstündeki Türkçe yazı ve "kaç gün sonra"
    tarihYazisi.classList.toggle('bos', !t);
    tarihSigdir(t);
    var uzaklik = !t || t.fark < 0 ? '' : t.gun + ', ' + (t.fark === 0 ? 'bugün' : t.fark === 1 ? 'yarın' : t.fark + ' gün sonra');
    var uzakKutu = kok.querySelector('[data-tarih-uzak]');
    if (uzakKutu.textContent !== uzaklik) uzakKutu.textContent = uzaklik;
    if (fisFoto) {
      var kart = form.querySelector('input[name="etkinlik_turu"]:checked');
      var l = kart && kart.closest('label');
      if (l && l.dataset.foto) {
        var img = fisFoto.querySelector('[data-fis-img]');
        if (img.getAttribute('src') !== l.dataset.foto) img.src = l.dataset.foto;
        fisFoto.querySelector('[data-fis-kunye]').textContent = l.dataset.kunye;
        fisFoto.hidden = false;
      } else fisFoto.hidden = true;
    }
    var metre = deger('metretul');
    Array.prototype.forEach.call(form.querySelectorAll('[data-metretul]'), function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.metretul === metre));
    });
  }
  // Dar kutuda (320 px telefon) uzun ay adı takvim simgesinin altına girmesin: sığmazsa kısa ay adı ("31 Ara 2026")
  function tarihSigdir(t) {
    if (t === undefined) t = tarihYaz(deger('tarih'));
    tarihYazisi.textContent = t ? t.uzun : 'Gün seçin';
    if (t && tarihYazisi.clientWidth && tarihYazisi.scrollWidth > tarihYazisi.clientWidth) tarihYazisi.textContent = t.kisa;
  }
  // Yerel tarih kutusunun biçimi tarayıcı diline bağlı (aa/gg/yyyy olabiliyor): odakta değilken üstüne Türkçe yazı konur.
  // Yalnız gerçek tarih kutusunda (tarih desteklemeyen tarayıcı düz metin kutusu çizer; orada yazılan değer gizlenmesin).
  if (oge('tarih').type === 'date' && window.CSS && CSS.supports && CSS.supports('selector(::-webkit-datetime-edit)')) {
    tarihKutu.classList.add('ozel');
    // Kutu odaktan çıkınca Türkçe yazı yeniden görünür: genişliği o an ölçülür
    oge('tarih').addEventListener('blur', function () { tarihSigdir(); });
    window.addEventListener('resize', function () { tarihSigdir(); });
    oge('tarih').addEventListener('click', function () {
      if (window.matchMedia('(pointer: fine)').matches && this.showPicker) { try { this.showPicker(); } catch (e) { /* desteklenmiyor */ } }
    });
  }

  // ---------- Küçük yardımcı düğmeler ----------
  Array.prototype.forEach.call(form.querySelectorAll('[data-sayac]'), function (b) {
    b.addEventListener('click', function () {
      var e = oge('gun_sayisi'), n = parseInt(e.value, 10);
      e.value = Math.min(60, Math.max(1, (isNaN(n) ? 1 : n) + (isNaN(n) ? 0 : Number(b.dataset.sayac))));
      e.dispatchEvent(new Event('input', { bubbles: true }));
    });
  });
  var bilmiyorum = form.querySelector('.tkf-bilmiyorum');
  function metreYaz(v) {
    oge('metretul').value = v;
    oge('metretul').dispatchEvent(new Event('input', { bubbles: true }));
  }
  bilmiyorum.addEventListener('click', function () { metreYaz(''); bilmiyorum.setAttribute('aria-pressed', 'true'); });
  Array.prototype.forEach.call(form.querySelectorAll('[data-metretul]'), function (b) {
    b.addEventListener('click', function () { metreYaz(b.dataset.metretul); });
  });

  // ---------- Taslak: planlayıcıya gidip dönünce etkinlik ve ölçü alanları kaybolmasın ----------
  function taslakYaz() {
    var mesaj = deger('mesaj');
    var t = { etkinlik_turu: deger('etkinlik_turu'), sehir: deger('sehir'), tarih: deger('tarih'), gun_sayisi: deger('gun_sayisi'),
      kurulum: oge('kurulum').checked, mesaj: /^(Planlayıcıdaki planım|Örnek gösterdiğim iş)/.test(mesaj) ? '' : mesaj };
    t.metretul = planli ? depo.oku().metretul || '' : deger('metretul');
    depo.yaz(t);
  }
  // Yalnız ilk açılışta (hatalı gönderim değil) ve yalnız boş alanlara: adresten, plandan ya da örnek işten gelen değer önceliklidir
  function taslakYukle() {
    var t = depo.oku();
    if (t.etkinlik_turu && !deger('etkinlik_turu')) {
      Array.prototype.forEach.call(form.querySelectorAll('input[name="etkinlik_turu"]'), function (r) { if (r.value === t.etkinlik_turu) r.checked = true; });
    }
    ['sehir', 'tarih', 'mesaj', 'metretul'].forEach(function (ad) {
      if (t[ad] && !oge(ad).value && !(planli && ad === 'metretul') && !(ad === 'tarih' && t[ad] < oge('tarih').min)) oge(ad).value = t[ad];
    });
    if (t.gun_sayisi && !planli && oge('gun_sayisi').value === '1') oge('gun_sayisi').value = t.gun_sayisi;
    if (typeof t.kurulum === 'boolean') oge('kurulum').checked = t.kurulum;
  }
  if (!kok.hasAttribute('data-hatali-gonderim')) taslakYukle();

  function degisti(e) {
    var kap = e.target.closest('[data-alan]');
    if (e.target.name === 'metretul') bilmiyorum.setAttribute('aria-pressed', 'false');
    // Hatalı alan düzeltildikçe cümle güncellenir ya da kalkar (yazarken yeni hata çıkarılmaz)
    if (kap && kap.classList.contains('hatali')) { hataYaz(kap.dataset.alan, hataMetni(kap.dataset.alan)); adimIsaretle(); }
    fisYaz();
    taslakYaz();
  }
  form.addEventListener('input', degisti);
  form.addEventListener('change', degisti);

  // ---------- Açılış ----------
  // Yenileme (iOS'un arka plandaki sekmeyi yeniden yüklemesi dahil) son adımı korur: geçmiş kaydındaki adım, önceki adımlar
  // (taslaktan dolan alanlarla) geçerliyse açılır. Yoksa ilk adımdayken tarayıcının geri tuşu ileri adıma atlıyordu.
  var kayitliAdim = 0;
  try { kayitliAdim = (history.state && history.state.tkAdim) || 0; } catch (e) { /* yok */ }
  goster(kok.hasAttribute('data-hatali-gonderim') ? Number(kok.dataset.ilkAdim) || 0 : ulasilabilir(kayitliAdim));
  fisYaz();
  adimIsaretle();
  kok.classList.add('tkf-hazir'); // bundan sonraki adım değişimleri hareketli

  // Sunucudan hata döndüyse: ilk hatalı alana odak ve görünür kaydırma (hız sınırında uyarı cümlesine)
  if (kok.hasAttribute('data-hatali-gonderim')) {
    window.addEventListener('load', function () {
      var ilk = form.querySelector('[data-alan].hatali');
      if (ilk) { odakla(ilk.dataset.alan); return; }
      var genel = document.getElementById('genel-hata');
      if (genel) genel.focus();
    });
  }
})();
