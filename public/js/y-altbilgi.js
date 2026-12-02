// Alt bilgi fotoğraf yuvaları (yalnız /yonetim/vitrin?liste=imza). Kütüphanesiz; JS kapalıyken form yine kaydedilir (var olan seçim korunur).
// Yuva: gizli foto_<yuva> (çalışma numarası; boş = varsayılan) + odak_<yuva> (aralık 0–1). "Fotoğraf seç" ortak arama panelini yuvanın
// grubunun altına taşır ve /yonetim/vitrin/ara'yı kullanır. Odak değişince küçük kare aynı dikey yerde kırpılır (sitedeki kesimin yaklaşığı).
(function () {
  'use strict';
  var form = document.querySelector('[data-altbilgi]'); // yuvaların kökü; asıl <form> mod formudur (data-izle: Kaydedilmedi, Geri al)
  if (!form) return;
  var ana = form.closest('form');
  var hepsi = function (s, k) { return Array.prototype.slice.call((k || form).querySelectorAll(s)); };
  var panel = form.querySelector('[data-panel]');
  var girdi = panel.querySelector('[data-ara]');
  var durum = panel.querySelector('[data-durum]');
  var sonuc = panel.querySelector('[data-sonuc]');
  var aktif = null, sira = 0, zaman = 0;

  function kucuk(id, v) { return '/gorsel/' + id + '?boy=kucuk' + (v ? '&v=' + v : ''); }
  function degisti() { if (ana) ana.dispatchEvent(new CustomEvent('y-izle-denetle')); }

  function kareYaz(li, id, v, ad, alt) {
    var kare = li.querySelector('.y-ab-kare');
    var img = kare.querySelector('img');
    if (!id) {
      kare.innerHTML = '<span class="y-ab-bos">Fotoğraf yok</span>';
    } else {
      if (!img) {
        kare.textContent = '';
        img = document.createElement('img');
        img.alt = ''; img.width = 96; img.height = li.parentNode.classList.contains('y-ab-tek') ? 48 : 96;
        kare.appendChild(img);
      }
      img.src = kucuk(id, v);
    }
    li.querySelector('[data-ad]').firstChild.nodeValue = ad || 'Fotoğraf yok';
    li.querySelector('[data-alt]').textContent = alt || '';
    odakUygula(li);
  }
  function odakUygula(li) {
    var r = li.querySelector('[data-odak]');
    var img = li.querySelector('.y-ab-kare img');
    li.querySelector('[data-odak-yaz]').textContent = Number(r.value).toFixed(2);
    if (img) img.style.objectPosition = '50% ' + (Number(r.value) * 100).toFixed(1) + '%';
    var ozel = li.querySelector('[data-foto]').value !== '' || Math.abs(Number(r.value) - Number(li.dataset.varsayilanOdak)) > 0.0005;
    li.querySelector('[data-sifirla]').hidden = !ozel;
  }
  function varsayilanaDon(li) {
    li.querySelector('[data-foto]').value = '';
    li.querySelector('[data-odak]').value = li.dataset.varsayilanOdak;
    var id = li.dataset.varsayilanId;
    kareYaz(li, id, li.dataset.varsayilanV, li.dataset.varsayilanAd, id ? 'varsayılan · No. ' + id : '');
    degisti();
  }

  function kapat() {
    var onceki = aktif;
    if (aktif) { aktif.classList.remove('y-ab-acik'); aktif.querySelector('[data-sec]').setAttribute('aria-expanded', 'false'); }
    aktif = null; panel.hidden = true; sonuc.textContent = ''; durum.textContent = '';
    form.appendChild(panel);
    return onceki;
  }
  function ac(li) {
    var tekrar = aktif === li;
    kapat();
    if (tekrar) return;
    aktif = li; li.classList.add('y-ab-acik');
    li.querySelector('[data-sec]').setAttribute('aria-expanded', 'true');
    li.parentNode.insertAdjacentElement('afterend', panel);
    panel.hidden = false;
    girdi.value = '';
    ara();
    girdi.focus();
  }

  function sonucuCiz(liste) {
    sonuc.textContent = '';
    liste.forEach(function (r) {
      var yer = r.etkinlik && r.etkinlik !== r.sehir ? r.etkinlik : r.sehir;
      var son = [r.yil, 'No. ' + r.id].filter(Boolean).join(' · ');
      var li = document.createElement('li');
      li.innerHTML = '<img alt="" width="48" height="36" loading="lazy"><span class="y-vt-sonuc-ad"><b></b><small><span></span><span></span></small></span><button type="button" class="y-kucuk-dugme">Seç</button>';
      li.querySelector('img').src = kucuk(r.id, r.v);
      li.querySelector('b').textContent = r.musteri;
      var alt = li.querySelectorAll('small span');
      alt[0].textContent = yer || '';
      alt[1].textContent = (yer ? ' · ' : '') + son;
      var d = li.querySelector('button');
      d.setAttribute('aria-label', [r.musteri, yer, r.yil, 'No. ' + r.id].filter(Boolean).join(', ') + ': bu yuvaya seç');
      d.addEventListener('click', function () {
        var yuva = aktif;
        if (!yuva) return;
        yuva.querySelector('[data-foto]').value = String(r.id);
        kareYaz(yuva, r.id, r.v, r.musteri, 'No. ' + r.id);
        var btn = yuva.querySelector('[data-sec]');
        kapat();
        btn.focus();
        degisti();
      });
      sonuc.appendChild(li);
    });
  }
  function ara() {
    var n = ++sira;
    fetch('/yonetim/vitrin/ara?q=' + encodeURIComponent(girdi.value.trim()), { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (v) {
        if (n !== sira) return;
        sonucuCiz(v.sonuc);
        durum.textContent = v.sonuc.length ? v.sonuc.length + ' çalışma bulundu.' : 'Çalışma bulunamadı.';
      })
      .catch(function () { if (n === sira) durum.textContent = 'Arama yapılamadı; sayfayı yenileyip tekrar deneyin.'; });
  }
  girdi.addEventListener('input', function () { clearTimeout(zaman); zaman = setTimeout(ara, 300); });
  girdi.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); clearTimeout(zaman); ara(); }
    if (e.key === 'Escape') { e.preventDefault(); var li = kapat(); if (li) li.querySelector('[data-sec]').focus(); }
  });
  panel.querySelector('[data-kapat]').addEventListener('click', function () { var li = kapat(); if (li) li.querySelector('[data-sec]').focus(); });

  // Geri al (form sıfırlanınca değerler eski hâline döner; kare, ad ve odak yazısı da dönsün)
  var ilkler = hepsi('[data-yuva]').map(function (li) {
    return { li: li, kare: li.querySelector('.y-ab-kare').innerHTML, ad: li.querySelector('[data-ad]').firstChild.nodeValue, alt: li.querySelector('[data-alt]').textContent };
  });
  if (ana) ana.addEventListener('reset', function () {
    setTimeout(function () {
      kapat();
      ilkler.forEach(function (i) {
        i.li.querySelector('.y-ab-kare').innerHTML = i.kare;
        i.li.querySelector('[data-ad]').firstChild.nodeValue = i.ad;
        i.li.querySelector('[data-alt]').textContent = i.alt;
        odakUygula(i.li);
      });
    }, 0);
  });

  hepsi('[data-yuva]').forEach(function (li) {
    li.querySelector('[data-sec]').addEventListener('click', function () { ac(li); });
    li.querySelector('[data-sifirla]').addEventListener('click', function () { varsayilanaDon(li); });
    li.querySelector('[data-odak]').addEventListener('input', function () { odakUygula(li); degisti(); });
    odakUygula(li);
  });
  form.querySelector('[data-hepsi-varsayilan]').addEventListener('click', function () {
    kapat();
    hepsi('[data-yuva]').forEach(varsayilanaDon);
  });
})();
