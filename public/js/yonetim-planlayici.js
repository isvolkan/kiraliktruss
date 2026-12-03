// Yönetim: planlayıcı ayarları (yalnız /yonetim/planlayici). Kütüphanesiz; JS kapalıyken form metin alanıyla kaydedilir.
//  1) Profiller: "+ Profil ekle" / "Sil" (JS'siz yedek satırlar CSS ile gizlenir).
//  2) Parça boyları: ekle / sil listesi; gizli #boylar alanı "3; 2,5; 2" biçimini taşır (sunucu doğrulaması aynı).
//  3) Canlı önizleme: sunucuya gitmeden PlanlaHesap.hesapla + svgCiz + ozetYaz ile iframe içindeki [data-kesit]'i tuşa basar
//     basmaz günceller. Geçersiz bir değer girilirse son geçerli görünüm korunur. [Sitedeki | Taslak]: "Sitedeki" sayfa
//     açıldığındaki (kayıtlı) ayarla çizer; form değişince kendiliğinden Taslak'a döner (onizleme.js).
(function () {
  'use strict';
  var form = document.querySelector('[data-planlayici-form]');
  var H = window.PlanlaHesap;
  if (!form || !H) return;
  var hepsi = function (s, k) { return Array.prototype.slice.call((k || form).querySelectorAll(s)); };

  var cerceve = form.querySelector('[data-cerceve]');
  var geri = form.querySelector('[data-izle-geri]');
  var acikKutu = document.getElementById('acik');
  var kapaliUyari = form.querySelector('[data-kapali-uyari]');
  var planUyari = form.querySelector('[data-plan-uyari]');

  // ---------- 1) Profiller ----------
  var profilListe = form.querySelector('[data-profil-liste]');
  var profilBos = form.querySelector('[data-profil-bos]');
  var profilEkle = form.querySelector('[data-profil-ekle]');
  var profilSablon = form.querySelector('[data-profil-sablon]');

  // JS kapalıyken kullanılan yedek satırlar CSS ile gizlenir (DOM'da kalır: yonetim.js data-izle ilk özetiyle eşleşsin)
  var ilkProfillerHtml = profilListe.innerHTML;
  var aktifProfilIdx = 0;

  function profilDurumYaz() {
    var satirlar = hepsi('[data-profil-satir]', profilListe);
    if (profilBos) profilBos.hidden = satirlar.length > 0;
    // Hata özeti bağlantısı (#profiller) ilk satırda kalsın
    satirlar.forEach(function (li, i) {
      var ad = li.querySelector('input[name="profil_ad"]');
      if (!ad) return;
      if (i === 0) ad.id = 'profiller';
      else if (ad.id === 'profiller') ad.removeAttribute('id');
    });
  }

  if (profilEkle && profilSablon) {
    profilEkle.addEventListener('click', function () {
      var frag = profilSablon.content.cloneNode(true);
      var ilkYedek = profilListe.querySelector('[data-profil-yedek]');
      if (ilkYedek) profilListe.insertBefore(frag, ilkYedek);
      else profilListe.appendChild(frag);
      profilDurumYaz();
      var satirlar = hepsi('[data-profil-satir]', profilListe);
      var son = satirlar[satirlar.length - 1];
      if (son) {
        var inp = son.querySelector('input[name="profil_ad"]');
        if (inp) inp.focus();
      }
      degisti();
    });
  }

  profilListe.addEventListener('click', function (e) {
    var b = e.target.closest('[data-profil-kaldir]');
    if (!b) return;
    var li = b.closest('li');
    if (!li) return;
    var komsu = li.nextElementSibling || li.previousElementSibling;
    li.remove();
    profilDurumYaz();
    if (komsu) {
      var inp = komsu.querySelector('input[name="profil_ad"]');
      if (inp) inp.focus();
    } else if (profilEkle) profilEkle.focus();
    degisti();
  });

  profilListe.addEventListener('focusin', function (e) {
    var li = e.target.closest('[data-profil-satir]');
    if (!li) return;
    var i = hepsi('[data-profil-satir]', profilListe).indexOf(li);
    if (i >= 0) { aktifProfilIdx = i; onizleCiz(); }
  });

  // ---------- 2) Parça boyları çipleri ----------
  var boylarAlan = document.getElementById('boylar');
  var boyListe = form.querySelector('[data-boy-liste]');
  var boyBos = form.querySelector('[data-boy-bos]');
  var boyGirdi = form.querySelector('[data-boy-girdi]');
  var boyEkle = form.querySelector('[data-boy-ekle]');
  var boyHata = form.querySelector('[data-boy-hata]');

  function boylariOku() {
    var metin = boylarAlan ? boylarAlan.value : '';
    return H.boylariDuzenle(metin.split(/[;\s]+/).filter(Boolean));
  }
  var boylar = boylariOku();

  function boyHataYaz(m) {
    if (!boyHata) return;
    boyHata.textContent = m;
    boyHata.hidden = !m;
  }

  // Çip listesi (alanın metnine dokunmaz: yazılırken ya da hata sonrası ham metin olduğu gibi kalır)
  function cipleriYaz() {
    if (boyListe) {
      boyListe.textContent = '';
      boylar.forEach(function (b) {
        var li = document.createElement('li');
        li.className = 'y-pl-satir';
        var sp = document.createElement('span');
        sp.className = 'y-pl-boy';
        sp.textContent = H.m(b) + ' m';
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'y-metin-dugme y-tehlike';
        btn.setAttribute('data-boy-kaldir', String(b));
        btn.textContent = 'Sil';
        var gizli = document.createElement('span');
        gizli.className = 'gizli';
        gizli.textContent = ': ' + H.m(b) + ' m';
        btn.appendChild(gizli);
        li.appendChild(sp);
        li.appendChild(btn);
        boyListe.appendChild(li);
      });
    }
    if (boyBos) boyBos.hidden = boylar.length > 0;
  }

  // Düğmeyle ekle / sil: alan da güncellenir
  function boylariYaz() {
    if (boylarAlan) boylarAlan.value = boylar.map(H.m).join('; ');
    cipleriYaz();
  }

  // Alandan çıkınca biçimlendirilir; sunucunun reddedeceği bir parça varsa metin silinmez (lib/planlayici.js: 0,1–12 m)
  function boylariBicimle() {
    var bozuk = boylarAlan.value.split(/[;\s]+/).filter(Boolean).some(function (p) { var n = H.sayiOku(p); return !(n >= 0.1 && n <= 12); });
    if (bozuk) return;
    boylariYaz();
    form.dispatchEvent(new CustomEvent('y-izle-denetle'));
  }

  function boyEkleIsle() {
    if (!boyGirdi) return;
    var ham = boyGirdi.value.trim();
    if (!ham) { boyHataYaz(''); return; }
    var n = H.sayiOku(ham);
    if (!(n > 0 && n <= 12)) {
      boyHataYaz('Boy 0,1 ile 12 metre arasında bir sayı olmalı (ör. 2,5).');
      boyGirdi.focus();
      return;
    }
    var yuvarlak = Math.round(n * 100) / 100;
    if (yuvarlak < 0.1) {
      boyHataYaz('Boy en az 0,1 metre (10 cm) olmalı.');
      boyGirdi.focus();
      return;
    }
    boyHataYaz('');
    boylar = H.boylariDuzenle(boylar.concat([yuvarlak]));
    boylariYaz();
    boyGirdi.value = '';
    boyGirdi.focus();
    degisti();
  }

  if (boyEkle) boyEkle.addEventListener('click', boyEkleIsle);
  if (boyGirdi) {
    boyGirdi.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); boyEkleIsle(); }
    });
    boyGirdi.addEventListener('input', function () { boyHataYaz(''); });
  }
  if (boyListe) {
    boyListe.addEventListener('click', function (e) {
      var b = e.target.closest('[data-boy-kaldir]');
      if (!b) return;
      var deger = Number(b.getAttribute('data-boy-kaldir'));
      boylar = boylar.filter(function (x) { return Math.abs(x - deger) > 0.001; });
      boylariYaz();
      degisti();
      if (boyGirdi) boyGirdi.focus();
    });
  }

  // ---------- 3) Canlı önizleme (istemcide anında) ----------
  var onz = window.Onizleme && cerceve ? window.Onizleme.bagla({ cerceve: cerceve, form: form }) : null;
  // [Sitedeki] kayıtlı ayarla çizer. Kaynak sunucunun verdiği data-kayitli'dir: hata sonrası (422) formda duran geçersiz
  // taslak "sitedeki" sanılmasın.
  var kayitli = null;
  try { kayitli = JSON.parse(form.getAttribute('data-kayitli') || 'null'); } catch (e) { kayitli = null; }
  function sitedekiOku() {
    if (!kayitli) return null;
    var p = kayitli.profiller || [];
    return { gecerli: true, profil: p[aktifProfilIdx] || p[0] || { ad: 'Standart truss', kesit: 30 }, ayar: kayitli.ayar };
  }
  var kalip = 'kale';

  // lib/planlayici.js sayiAlan ile aynı sayı ayrıştırma
  function sayiOkuAlan(ad, enCok) {
    var el = form.elements[ad];
    var v = el ? String(el.value || '').trim().replace(/\s/g, '') : '';
    // Nokta yalnız tam binlik biçiminde (1.250 / 1.250.000,5) ayırıcıdır; başka yerde ondalıktır. Baştaki 0 binlik sayılmaz.
    if (/^[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(v)) v = v.replace(/\./g, '');
    if (!v) return { ok: true, deger: null };
    var n = H.sayiOku(v);
    if (!(n >= 0 && n <= enCok)) return { ok: false, deger: null };
    return { ok: true, deger: n };
  }

  function ayariOku() {
    var stok = sayiOkuAlan('stok', 1000000);
    var mf = sayiOkuAlan('metretul_fiyat', 1000000);
    var ku = sayiOkuAlan('kurulum_ucreti', 10000000);
    if (!stok.ok || !mf.ok || !ku.ok) return { gecerli: false };

    var satirlar = hepsi('[data-profil-satir]', profilListe);
    var profiller = [];
    for (var i = 0; i < satirlar.length; i++) {
      var ad = (satirlar[i].querySelector('input[name="profil_ad"]').value || '').trim();
      var ks = (satirlar[i].querySelector('input[name="profil_kesit"]').value || '').trim();
      if (!ad && !ks) continue;
      var kn = H.sayiOku(ks);
      if (!ad || !(kn >= 15 && kn <= 100)) return { gecerli: false };
      profiller.push({ ad: ad, kesit: kn, satir: i });
    }

    var seciliProfil = null;
    for (var j = 0; j < profiller.length; j++) {
      if (profiller[j].satir === aktifProfilIdx) { seciliProfil = profiller[j]; break; }
    }
    if (!seciliProfil) seciliProfil = profiller[0] || { ad: 'Standart truss', kesit: 30 };

    return {
      gecerli: true,
      profil: seciliProfil,
      ayar: {
        boylar: boylar,
        stok: stok.deger,
        metretulFiyat: mf.deger,
        kurulumUcreti: ku.deger,
        paraNotu: (form.elements.para_notu ? form.elements.para_notu.value : '').trim().slice(0, 200),
      },
    };
  }

  function uyariYaz(m) {
    if (!planUyari) return;
    planUyari.textContent = m;
    planUyari.hidden = !m;
  }

  function onizleCiz() {
    if (kapaliUyari && acikKutu) kapaliUyari.hidden = acikKutu.checked;
    if (!onz) return;
    var kok = onz.kok();
    if (!kok) return;

    var okunan = (onz.surum && onz.surum() === 'sitedeki' && sitedekiOku()) || ayariOku();
    if (!okunan.gecerli) {
      uyariYaz('Eksik ya da aralık dışı değer var; önizleme son geçerli hâliyle duruyor.');
      return;
    }
    uyariYaz('');

    var k = H.KALIPLAR[kalip] || H.KALIPLAR.kale;
    var h = H.hesapla(kalip, k.varsayilan, okunan.ayar, { gun: 1 });
    var cizim = kok.querySelector('[data-cizim]');
    if (cizim) cizim.innerHTML = H.svgCiz(h, { kesit: okunan.profil.kesit / 100 });
    H.ozetYaz(kok, h, okunan.profil.ad);

    // Fiyat notu (para_notu) canlı güncellensin
    var fiyatKutu = kok.querySelector('[data-h="fiyat-kutu"]');
    if (fiyatKutu) {
      var notP = fiyatKutu.querySelector('p.yardim');
      if (okunan.ayar.paraNotu && h.fiyat) {
        if (!notP) {
          notP = kok.ownerDocument.createElement('p');
          notP.className = 'yardim';
          fiyatKutu.appendChild(notP);
        }
        notP.textContent = okunan.ayar.paraNotu;
        notP.hidden = false;
      } else if (notP) {
        notP.hidden = true;
      }
    }

    onz.olc();
  }

  // Düğmeyle yapılan değişiklik (profil / boy ekle-sil) input olayı üretmez: [Sitedeki] açıksa Taslak'a elle dönülür
  function degisti() {
    form.dispatchEvent(new CustomEvent('y-izle-denetle'));
    form.dispatchEvent(new CustomEvent('onizle-yenile'));
    onizleCiz();
  }

  // Her tuşta anında güncelle (boy-yeni alanı yalnız Ekle / Enter ile eklenir)
  form.addEventListener('input', function (e) {
    if (e.target === boyGirdi) return;
    if (e.target === boylarAlan) { boylar = boylariOku(); cipleriYaz(); }
    onizleCiz();
  });
  form.addEventListener('change', function (e) {
    if (e.target === boyGirdi) return;
    if (e.target === boylarAlan) boylariBicimle();
    onizleCiz();
  });

  form.addEventListener('onizle-surum', function () { onizleCiz(); });

  // Örnek kalıp seçimi
  var kalipDugmeleri = hepsi('[data-kalip-sec]');
  kalipDugmeleri.forEach(function (b) {
    b.addEventListener('click', function () {
      var k = b.getAttribute('data-kalip-sec');
      if (!H.KALIPLAR[k]) return;
      kalip = k;
      kalipDugmeleri.forEach(function (d) { d.setAttribute('aria-pressed', String(d.getAttribute('data-kalip-sec') === kalip)); });
      onizleCiz();
    });
  });

  // İframe yüklenince ilk çizim (özellikle 422 hata dönüşünde formdaki değerlerle eşleşsin)
  var iframe = cerceve ? cerceve.querySelector('iframe') : null;
  if (iframe) iframe.addEventListener('load', onizleCiz);

  // Geri al: profilleri ve boy çiplerini ilk hâline döndür
  form.addEventListener('reset', function () {
    profilListe.innerHTML = ilkProfillerHtml;
    profilDurumYaz();
    boyHataYaz('');
    if (boyGirdi) boyGirdi.value = '';
    setTimeout(function () {
      boylar = boylariOku();
      cipleriYaz();
      onizleCiz();
      form.dispatchEvent(new CustomEvent('y-izle-denetle'));
    }, 0);
  });
  if (geri) {
    geri.disabled = true;
    form.addEventListener('y-izle', function (e) { geri.disabled = !e.detail.degisti; });
  }

  profilDurumYaz();
  cipleriYaz();
  onizleCiz();
})();
