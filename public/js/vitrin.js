// Vitrin yönetimi (yalnız /yonetim/vitrin). Kütüphanesiz; JS kapalıyken form yine kaydedilir (var olan seçim korunur).
//  1) Mod seçimi: ilgili bölümler görünür, açıklama değişir. "Kendim seçerim"e geçince liste boşsa o an önizlemede görünenlerle dolar.
//  2) Seçiciler: "sira" (numaralı; satır seçilince Başa / Öne / Geri / Çıkar, Alt + yukarı/aşağı, sürükle-bırak) ve "cip"
//     (sırasız; Çıkar). Ara-ekle. Sayıdan fazlası soluk. Düğmelerde ok yok (A yönü: paneldeki tek ok "Siteyi gör").
//     Açılış sekmesi (data-liste="hero"): 5 yuva, her biri tek çalışmalık "cip" seçici (data-tek) + yatay odak; mod / sayı yoktur.
//  3) Canlı önizleme (public/js/onizleme.js): ayar değişince sitenin gerçek kesiti kaydetmeden yenilenir; film şeridindeki kare
//     seçilince o fotoğraf sahneye gelir (açılışta: o sahne, düğmesi ve künyesiyle). Geri al formu ve listeleri sayfa açıldığındaki hâline döndürür.
(function () {
  'use strict';
  var form = document.querySelector('[data-vitrin-form]');
  if (!form) return;
  var ad = form.getAttribute('data-liste');
  var hepsi = function (s, k) { return Array.prototype.slice.call((k || form).querySelectorAll(s)); };
  var sinirAlan = form.querySelector('[name="sinir"]');
  var geri = form.querySelector('[data-izle-geri]');
  var seciciler = {}; // alan adı → { kok, liste, bos, bicim, ... }
  var sonKareler = filmdenOku(); // önizlemede şu an görünenler (sunucunun ilk çizimi, sonra her yanıt)
  var otoDoldu = false;          // "Kendim seçerim" listesi kod ile dolduruldu ve henüz elle değişmedi
  // Açılış: önizlemede açık tutulan sahnenin sırası (ilk hâlde sitenin açıldığı sahne)
  var ilkKare = document.querySelector('[data-film] [aria-pressed="true"]');
  var sahneSira = ilkKare ? Number(ilkKare.getAttribute('data-film-sira')) : 0;

  function sinir() { if (!sinirAlan) return Infinity; var n = parseInt(sinirAlan.value, 10); return isFinite(n) && n > 0 ? n : 1; }
  // Açılış yuvasının odak satırı: sayı yazısı; çalışma seçili değilken gizli
  function odakYaz(yuva) {
    var satir = yuva.querySelector('[data-odak]');
    if (!satir) return;
    satir.querySelector('output').textContent = satir.querySelector('input').value;
    satir.hidden = !yuva.querySelector('[data-liste] > li');
  }
  function mod() { var r = form.querySelector('input[name="mod"]:checked'); return r ? r.value : ''; }
  function kucuk(r) { return '/gorsel/' + r.id + '?boy=kucuk' + (r.v ? '&v=' + r.v : ''); }

  // Değişiklik: izleme (KAYDEDİLMEDİ, terk uyarısı) + sayı sınırı + önizleme
  function degisti(onizle) {
    form.dispatchEvent(new CustomEvent('y-izle-denetle'));
    asimYaz();
    if (onizle !== false) form.dispatchEvent(new CustomEvent('onizle-yenile'));
  }

  // Sayıdan fazlası sitede gösterilmez: soluk ve "gösterilmez" yazılı
  function asimYaz() {
    var n = sinir();
    Object.keys(seciciler).forEach(function (k) {
      Array.prototype.forEach.call(seciciler[k].liste.children, function (li, i) { li.classList.toggle('y-vt-asim', i >= n); });
    });
  }

  // ---------- 1) Mod ----------
  var oncekiMod = mod();
  function modUygula() {
    var m = mod();
    hepsi('[data-mod-goster]').forEach(function (b) { b.hidden = b.getAttribute('data-mod-goster').split(' ').indexOf(m) === -1; });
    var etiket = form.querySelector('input[name="mod"]:checked');
    var aciklama = form.querySelector('[data-mod-aciklama]');
    if (etiket && aciklama) aciklama.textContent = etiket.closest('label').getAttribute('data-aciklama') || '';
    hepsi('[data-baska-ornek]', document).forEach(function (b) { b.hidden = m !== 'rastgele'; });
  }
  hepsi('input[name="mod"]').forEach(function (r) {
    // Radyonun kendi dinleyicisi formunkinden önce çalışır: önizleme isteği doldurulmuş listeyle gider
    r.addEventListener('change', function () {
      var m = mod();
      var s = seciciler.secili;
      if (m === 'elle' && s && !s.liste.children.length && sonKareler.length) {
        sonKareler.forEach(function (k) { s.liste.appendChild(s.satirYap(k)); });
        s.bosYaz();
        otoDoldu = true;
        s.duyur('Liste, şu an sitede görünen ' + sonKareler.length + ' çalışmayla dolduruldu. Sırasını değiştirebilirsiniz.');
      } else if (oncekiMod === 'elle' && m !== 'elle' && otoDoldu && s) {
        s.liste.textContent = ''; s.bosYaz(); otoDoldu = false; // dokunulmamış otomatik dolum geri alınır
      }
      oncekiMod = m;
      modUygula();
      degisti(false);
    });
  });

  // ---------- 2) Seçiciler ----------
  hepsi('[data-secici]').forEach(function (kok) {
    var alan = kok.getAttribute('data-alan');
    var bicim = kok.getAttribute('data-bicim');
    var tek = kok.hasAttribute('data-tek'); // açılış yuvası: en çok bir çalışma
    var yuva = tek ? kok.closest('[data-yuva]') : null;
    var liste = kok.querySelector('[data-liste]');
    var bos = kok.querySelector('[data-bos]');
    var girdi = kok.querySelector('[data-ara]');
    var sonuc = kok.querySelector('[data-sonuc]');
    var durum = kok.querySelector('[data-durum]');
    var zamanlayici = null, sira = 0;

    function satirlar() { return Array.prototype.slice.call(liste.children); }
    function idler() { return satirlar().map(function (li) { return li.getAttribute('data-id'); }); }
    function duyur(metin) { durum.textContent = metin; }
    function bosYaz() { bos.hidden = liste.children.length > 0; }
    function adi(li) { return li.querySelector('.y-vt-ad b').textContent; }
    function elleDegisti() {
      if (alan === 'secili') otoDoldu = false;
      if (yuva) { sahneSira = Number(yuva.getAttribute('data-yuva')); odakYaz(yuva); }
      // Seçim gizli girdilerle tutulur (input / change olayı yok): yonetim.js bu olayla yuvanın hata metnini kaldırır
      kok.dispatchEvent(new CustomEvent('y-alan-degisti', { bubbles: true }));
      degisti();
    }

    function satirYap(r) {
      var li = document.createElement('li');
      li.setAttribute('data-id', r.id);
      var tasima = bicim === 'sira'
        ? '<button type="button" data-basa>Başa</button><button type="button" data-yukari>Öne</button><button type="button" data-asagi>Geri</button>'
        : '';
      if (bicim === 'sira') li.draggable = true;
      li.innerHTML =
        (bicim === 'sira' ? '<span class="y-vt-tutac" aria-hidden="true" title="Sürükleyerek sırala">⋮⋮</span>' : '') +
        '<img alt="" width="48" height="32">' +
        '<button class="y-vt-ad" type="button" data-sec aria-expanded="false"><b></b><small></small><em class="y-vt-gosterilmez">gösterilmez</em></button>' +
        '<span class="y-vt-dugmeler">' + tasima + '<button type="button" data-cikar>Çıkar</button></span><input type="hidden">';
      li.querySelector('img').src = kucuk(r);
      li.querySelector('b').textContent = r.musteri;
      li.querySelector('small').textContent = 'No. ' + r.id;
      Array.prototype.forEach.call(li.querySelectorAll('.y-vt-dugmeler button'), function (d) {
        var g = document.createElement('span'); g.className = 'gizli';
        g.textContent = (d.hasAttribute('data-cikar') ? ': ' : ' taşı: ') + r.musteri;
        d.appendChild(g);
      });
      var h = li.querySelector('input');
      h.name = alan; h.value = r.id;
      return li;
    }

    // Satır seçimi: seçili satırın altında taşıma düğmeleri görünür (aynı anda tek satır)
    function sec(li) {
      satirlar().forEach(function (x) {
        var s = x === li && !x.classList.contains('secili');
        x.classList.toggle('secili', s);
        var d = x.querySelector('[data-sec]');
        if (d) d.setAttribute('aria-expanded', String(s));
      });
    }

    function tasi(li, yon) {
      var hedef = yon === 'basa' ? liste.firstElementChild : (yon < 0 ? li.previousElementSibling : li.nextElementSibling);
      if (!hedef || hedef === li) return;
      if (yon === 'basa' || yon < 0) liste.insertBefore(li, hedef); else liste.insertBefore(hedef, li);
      duyur(adi(li) + ' ' + (satirlar().indexOf(li) + 1) + '. sıraya taşındı.');
      elleDegisti();
    }

    // Düğmeler (olay devri: sonradan eklenen satırlar da çalışır)
    liste.addEventListener('click', function (e) {
      var d = e.target.closest('button');
      if (!d) return;
      var li = d.closest('li');
      if (d.hasAttribute('data-sec')) { sec(li); return; }
      if (d.hasAttribute('data-basa')) { tasi(li, 'basa'); d.focus(); }
      else if (d.hasAttribute('data-yukari')) { tasi(li, -1); d.focus(); }
      else if (d.hasAttribute('data-asagi')) { tasi(li, 1); d.focus(); }
      else if (d.hasAttribute('data-cikar')) {
        var komsu = li.nextElementSibling || li.previousElementSibling;
        var a = adi(li);
        li.remove(); bosYaz(); duyur(a + ' listeden çıkarıldı.');
        if (tek) sonuc.textContent = ''; // boşalan yuvada odak aramaya döner, sonuçlar baştan gelir
        if (komsu) komsu.querySelector('[data-sec]').focus(); else girdi.focus();
        sonucuYenile();
        elleDegisti();
      }
    });
    if (bicim === 'sira') {
      // Klavye: satırdaki bir düğmedeyken Alt + ↑ / ↓ satırı taşır
      liste.addEventListener('keydown', function (e) {
        if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
        var li = e.target.closest('li');
        if (!li) return;
        e.preventDefault();
        tasi(li, e.key === 'ArrowUp' ? -1 : 1);
        (document.activeElement && li.contains(document.activeElement) ? document.activeElement : li.querySelector('button')).focus();
      });
      // Sürükle-bırak (fare); klavye ve telefon için düğmeler var
      var surukle = null, ilkSira = -1;
      liste.addEventListener('dragstart', function (e) {
        surukle = e.target.closest('li');
        if (!surukle) return;
        ilkSira = satirlar().indexOf(surukle);
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', surukle.getAttribute('data-id')); } catch (x) { /* eski tarayıcı */ }
        surukle.classList.add('y-vt-suruklenen');
      });
      liste.addEventListener('dragover', function (e) {
        if (!surukle) return;
        e.preventDefault();
        var ustunde = e.target.closest('li');
        if (!ustunde || ustunde === surukle) return;
        var k = ustunde.getBoundingClientRect();
        liste.insertBefore(surukle, e.clientY < k.top + k.height / 2 ? ustunde : ustunde.nextElementSibling);
      });
      liste.addEventListener('dragend', function () {
        if (surukle) {
          surukle.classList.remove('y-vt-suruklenen');
          var yeni = satirlar().indexOf(surukle);
          if (yeni !== ilkSira) { duyur(adi(surukle) + ' ' + (yeni + 1) + '. sıraya taşındı.'); elleDegisti(); }
        }
        surukle = null;
      });
      liste.addEventListener('drop', function (e) { e.preventDefault(); });
    }

    // Arama: yazdıkça (300 ms bekleyerek) /yonetim/vitrin/ara
    function sonucuCiz(sonuclar) {
      var secili = idler();
      sonuc.textContent = '';
      sonuclar.forEach(function (r) {
        var ekli = secili.indexOf(String(r.id)) !== -1;
        var li = document.createElement('li');
        // Aynı adlı kayıtlar ayrışsın: yer (lib/vitrin.js gosteriKaresi kuralı), yıl ve numara
        var yer = r.etkinlik && r.etkinlik !== r.sehir ? r.etkinlik : r.sehir;
        var son = [r.yil, 'No. ' + r.id].filter(Boolean).join(' · ');
        var tanim = [r.musteri, yer, r.yil, 'No. ' + r.id].filter(Boolean).join(', ');
        li.innerHTML = '<img alt="" width="48" height="36" loading="lazy"><span class="y-vt-sonuc-ad"><b></b><small><span></span><span></span></small></span><button type="button" class="y-kucuk-dugme"></button>';
        li.querySelector('img').src = kucuk(r);
        li.querySelector('b').textContent = r.musteri;
        var alt = li.querySelectorAll('small span');
        alt[0].textContent = yer || '';
        alt[1].textContent = (yer ? ' · ' : '') + son;
        var d = li.querySelector('button');
        d.textContent = tek ? (ekli ? 'Seçili' : 'Seç') : (ekli ? 'Eklendi' : 'Ekle');
        d.disabled = ekli;
        d.setAttribute('aria-label', tanim + (tek ? (ekli ? ': bu yuvada seçili' : ': bu yuvaya seç') : (ekli ? ': zaten listede' : ': listeye ekle')));
        d.addEventListener('click', function () {
          if (tek) { // yeni seçim eskisinin yerini alır; odak sahnenin varsayılanına döner, sonuçlar kapanır
            liste.textContent = '';
            liste.appendChild(satirYap(r));
            bosYaz();
            var aralik = yuva && yuva.querySelector('[data-odak] input');
            if (aralik) aralik.value = aralik.getAttribute('data-varsayilan');
            sonuc.textContent = ''; girdi.value = ''; sira++;
            duyur(r.musteri + ' seçildi.');
            elleDegisti();
            liste.querySelector('[data-cikar]').focus();
            return;
          }
          liste.appendChild(satirYap(r));
          bosYaz();
          d.textContent = 'Eklendi'; d.disabled = true;
          d.setAttribute('aria-label', tanim + ': zaten listede');
          duyur(r.musteri + ' eklendi' + (bicim === 'sira' ? ' (' + liste.children.length + '. sıra).' : '.'));
          elleDegisti();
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
          duyur(v.sonuc.length ? v.sonuc.length + ' çalışma bulundu.' : 'Çalışma bulunamadı.');
        })
        .catch(function () { if (n === sira) duyur('Arama yapılamadı; sayfayı yenileyip tekrar deneyin.'); });
    }
    function sonucuYenile() { if (sonuc.children.length) ara(); }
    girdi.addEventListener('input', function () { clearTimeout(zamanlayici); zamanlayici = setTimeout(ara, 300); });
    girdi.addEventListener('focus', function () { if (!sonuc.children.length) ara(); });
    girdi.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(zamanlayici); ara(); } });

    seciciler[alan] = { kok: kok, liste: liste, ilk: liste.innerHTML, satirYap: satirYap, bosYaz: bosYaz, duyur: duyur, sonuc: sonuc };
  });

  if (sinirAlan) sinirAlan.addEventListener('input', asimYaz);

  // Açılış yuvaları: yuvaya girince önizleme o sahneyi açar; odak sürgüsü fotoğrafı anında kaydırır (kesit ayrıca yenilenir)
  hepsi('[data-yuva]').forEach(function (yuva) {
    var i = Number(yuva.getAttribute('data-yuva'));
    yuva.addEventListener('focusin', function () { if (sahneSira !== i) kareGoster(i); });
    var aralik = yuva.querySelector('[data-odak] input');
    aralik.addEventListener('input', function () {
      sahneSira = i;
      odakYaz(yuva);
      var k = window.Onizleme && cerceve ? window.Onizleme.kok(cerceve) : null;
      var img = k && k.querySelectorAll('.hero-sahne img')[i];
      if (img) img.style.setProperty('--x', aralik.value + '%');
    });
  });

  // Geri al: form alanlarını tarayıcı, listeleri bu betik ilk hâline döndürür (yonetim.js data-izle-geri formu sıfırlar)
  form.addEventListener('reset', function () {
    Object.keys(seciciler).forEach(function (k) {
      var s = seciciler[k];
      s.liste.innerHTML = s.ilk; s.bosYaz(); s.sonuc.textContent = ''; s.duyur('');
    });
    otoDoldu = false;
    setTimeout(function () {
      oncekiMod = mod(); modUygula(); asimYaz(); hepsi('[data-yuva]').forEach(odakYaz);
      form.dispatchEvent(new CustomEvent('onizle-yenile'));
    }, 0);
  });
  if (geri) {
    geri.disabled = true;
    form.addEventListener('y-izle', function (e) { geri.disabled = !e.detail.degisti; });
  }

  // ---------- 3) Önizleme ve film şeridi ----------
  var cerceve = document.querySelector('[data-cerceve]');
  var film = document.querySelector('[data-film]');
  var filmOzet = document.querySelector('[data-film-ozet]');
  var seciliId = null;

  function filmdenOku() {
    return Array.prototype.map.call(document.querySelectorAll('[data-film] [data-film-sira]'), function (b) {
      return { id: Number(b.getAttribute('data-id')), v: b.getAttribute('data-v'), musteri: b.getAttribute('data-musteri'), ek: b.getAttribute('data-alt') };
      // (açılış sekmesinde bu liste kullanılmaz: orada "Kendim seçerim" yoktur)
    });
  }
  function filmCiz(kareler) {
    film.textContent = '';
    kareler.forEach(function (k, i) {
      var li = document.createElement('li');
      li.innerHTML = '<button type="button"><img alt="" width="156" height="88"><span class="y-vt-film-no"></span><span class="y-vt-film-ad"></span></button>';
      var b = li.querySelector('button');
      b.setAttribute('data-film-sira', i);
      b.setAttribute('data-id', k.id);
      if (k.sahne) b.setAttribute('data-sahne', k.sahne);
      b.setAttribute('aria-pressed', 'false');
      var img = li.querySelector('img');
      if (i > 7) img.loading = 'lazy';
      img.src = k.gorsel || kucuk(k); // açılış karesi: boş yuvada hazır fotoğraf (sunucu verir)
      li.querySelector('.y-vt-film-no').textContent = i + 1;
      li.querySelector('.y-vt-film-ad').textContent = k.musteri;
      film.appendChild(li);
    });
    var bos = !kareler.length;
    filmOzet.innerHTML = '';
    if (bos) filmOzet.textContent = 'Liste boş: bu bölüm sitede görünmez.';
    else if (ad === 'hero') {
      var s = document.createElement('b'); s.textContent = kareler.length;
      filmOzet.appendChild(s);
      filmOzet.appendChild(document.createTextNode(' sahne · ' + kareler.filter(function (k) { return k.id; }).length + ' yuvada seçtiğiniz fotoğraf'));
    } else {
      var b = document.createElement('b'); b.textContent = kareler.length;
      filmOzet.appendChild(b);
      filmOzet.appendChild(document.createTextNode(' çalışma görünüyor' + (mod() === 'rastgele' ? ' · bu bir örnek; sitede her açılışta değişir' : '')));
    }
    var sahneBos = document.querySelector('[data-sahne-bos]');
    if (sahneBos) sahneBos.hidden = !bos;
    cerceve.hidden = bos;
  }

  // Kesitte i. öğeyi göster: açılış ve gösteride fotoğraf sahneye gelir (bekleyen data-src yüklenir), şeritte kart ortaya kayar,
  // müşteri listesinde ad vurgulanır. Açılışta sitedeki düğme seçimiyle aynı alanlar yazılır (site.js heroSecici).
  function yukle(img) {
    if (!img) return;
    if (img.hasAttribute('data-srcset')) { img.setAttribute('srcset', img.getAttribute('data-srcset')); img.removeAttribute('data-srcset'); }
    if (img.hasAttribute('data-src')) { img.setAttribute('src', img.getAttribute('data-src')); img.removeAttribute('data-src'); }
  }
  function vurgula(k, el) {
    Array.prototype.forEach.call(k.querySelectorAll('.y-secili-oge'), function (x) { x.classList.remove('y-secili-oge'); });
    if (el) el.classList.add('y-secili-oge');
  }
  function kareGoster(i) {
    var k = window.Onizleme && cerceve ? window.Onizleme.kok(cerceve) : null;
    hepsi('[data-film-sira]', film).forEach(function (b) { b.setAttribute('aria-pressed', String(Number(b.getAttribute('data-film-sira')) === i)); });
    var secilen = film.querySelector('[data-film-sira="' + i + '"]');
    seciliId = secilen ? secilen.getAttribute('data-id') : null;
    if (ad === 'hero') sahneSira = i;
    if (!k) return;
    if (ad === 'hero') {
      var imgs = k.querySelectorAll('.hero-sahne img');
      if (!imgs[i]) return;
      yukle(imgs[i]);
      Array.prototype.forEach.call(imgs, function (x, j) { x.classList.toggle('aktif', j === i); });
      var d = k.querySelectorAll('[data-hero-sec]')[i];
      if (!d) return;
      Array.prototype.forEach.call(k.querySelectorAll('[data-hero-sec]'), function (x) { x.setAttribute('aria-pressed', String(x === d)); });
      var yaz = function (s, metin) { var el = k.querySelector(s); if (el) el.textContent = metin; };
      yaz('[data-hero-kelime]', d.textContent.trim());
      yaz('[data-hero-ad]', d.getAttribute('data-ad'));
      yaz('[data-hero-ek]', [d.getAttribute('data-yer'), d.getAttribute('data-yil')].filter(Boolean).map(function (x) { return ' · ' + x; }).join(''));
    } else if (ad === 'hakkimizda') {
      var kareler = k.querySelectorAll('.gosteri-kare');
      if (!kareler[i]) return;
      yukle(kareler[i].querySelector('img'));
      Array.prototype.forEach.call(kareler, function (x, j) { x.classList.toggle('aktif', j === i); });
      var gi = k.querySelector('.gosteri-isim'), ge = k.querySelector('.gosteri-ek'), gs = k.querySelector('.gosteri-sayac');
      if (gi) { var ga = gi.querySelector('a'); (ga || gi).textContent = kareler[i].getAttribute('data-isim') || ''; if (ga) ga.setAttribute('href', kareler[i].getAttribute('href') || ''); }
      if (ge) ge.textContent = kareler[i].getAttribute('data-alt') || '';
      if (gs) gs.textContent = String(i + 1).padStart(2, '0') + ' / ' + String(kareler.length).padStart(2, '0');
    } else if (ad === 'serit') {
      var serit = k.querySelector('.serit'), lis = k.querySelectorAll('.serit-ray > li');
      if (!serit || !lis[i]) return;
      serit.scrollLeft = Math.max(0, lis[i].offsetLeft - (serit.clientWidth - lis[i].offsetWidth) / 2);
      vurgula(k, lis[i].querySelector('.kart'));
      // Başlık satırındaki sayaç ve ilerleme izi (sitede site.js yazar); kesitte aynı hesap: "03 / 08", dolu kısım (i + 1) / n
      var sayac = k.querySelector('[data-serit-sayac]'), izDolu = k.querySelector('.serit-iz-dolu');
      if (sayac) sayac.textContent = String(i + 1).padStart(2, '0') + ' / ' + String(lis.length).padStart(2, '0');
      if (izDolu) izDolu.style.setProperty('--oran', ((i + 1) / lis.length).toFixed(4));
    } else {
      var adlar = k.querySelectorAll('.musteriler > li > a');
      vurgula(k, adlar[i]);
    }
  }
  if (film) {
    film.addEventListener('click', function (e) {
      var b = e.target.closest('[data-film-sira]');
      if (b) kareGoster(Number(b.getAttribute('data-film-sira')));
    });
  }

  if (window.Onizleme && cerceve) {
    var onz = window.Onizleme.bagla({
      cerceve: cerceve, form: form, kesit: ad, adres: '/yonetim/onizleme/vitrin',
      ek: function (g) { g.set('liste', ad); },
      ilk: mod() === 'rastgele', // karışık modda film şeridi kesitteki örnekle aynı olsun
    });
    onz.dinle(function (j) {
      sonKareler = (j.kareler || []).map(function (k) { return { id: k.id, v: k.v, musteri: k.musteri, ek: k.alt }; });
      filmCiz(j.kareler || []);
      if (ad === 'hero') { kareGoster(sahneSira); return; } // yuva sırası sabit: açık sahne açık kalır
      // Seçili kare yeni listede de varsa yeniden gösterilir; yoksa ilk kare
      var idx = 0;
      if (seciliId) sonKareler.forEach(function (k, i) { if (String(k.id) === String(seciliId)) idx = i; });
      if (sonKareler.length) kareGoster(idx);
    });
    hepsi('[data-baska-ornek]', document).forEach(function (b) { b.addEventListener('click', function () { onz.yenile(); }); });
  }

  // Boş sahnede "Otomatikten doldur": kaynak "En yeniler" olur (liste kendiliğinden dolar; kaydedince sitede görünür)
  var doldur = document.querySelector('[data-otomatik-doldur]');
  if (doldur) {
    doldur.addEventListener('click', function () {
      var r = form.querySelector('input[name="mod"][value="yeni"]');
      if (!r) return;
      r.checked = true;
      r.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }

  // Telefonda liste sekmeleri yatay kayar: etkin sekme görünür olsun
  var etkin = document.querySelector('.y-sekme a[aria-current]');
  if (etkin && etkin.parentNode.parentNode.scrollWidth > etkin.parentNode.parentNode.clientWidth) {
    var ul = etkin.parentNode.parentNode;
    var fark = etkin.getBoundingClientRect().left - ul.getBoundingClientRect().left;
    ul.scrollLeft = Math.max(0, ul.scrollLeft + fark - (ul.clientWidth - etkin.offsetWidth) / 2);
  }

  modUygula();
  asimYaz();
})();
