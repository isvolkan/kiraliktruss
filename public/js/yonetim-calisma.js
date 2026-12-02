// Yönetim: çalışma formu canlı önizleme ve yerel fotoğraf (yalnız /yonetim/projeler/yeni ve /:id/duzenle).
// Kütüphanesiz; JS kapalıyken form yine kaydedilir ve iframe kayıtlı çalışmayı (ya da yer tutucuyu) gösterir.
//  1) Yazdıkça (400 ms sonra) POST /yonetim/onizleme/calisma ile sitenin gerçek kartı ve sayfa üstü yenilenir (Onizleme.bagla).
//  2) [Kart ve sayfa | Kart | Sayfa üstü] seçimi iframe içindeki [data-kesit]'in data-gorunum niteliğini değiştirir (y-onizleme.css).
//  3) Seçilen yerel fotoğraf FileReader ile data: adresine çevrilir, hem formdaki küçük önizlemeye hem iframe içindeki
//     .kart-foto img ve .calisma-foto img öğelerine yazılır; her sunucu yanıtından sonra yeniden uygulanır (kaybolmaz).
(function () {
  'use strict';

  // Dosya seçilince sayı / boyut ön uyarısı (çalışma formu ve toplu içe aktarma): sunucu sınırı aşılırsa yükleme kesilir,
  // bu yüzden göndermeden önce söylenir. Sunucu denetimi asıl güvencedir; bu yalnız kolaylık. data-yukle-boy (bayt),
  // data-yukle-en-cok (dosya sayısı). Uyarı varken form yine gönderilebilir (sunucu doğru alanın altında hata verir).
  Array.prototype.slice.call(document.querySelectorAll('input[type="file"][data-yukle-boy]')).forEach(function (girdi) {
    var boyEnCok = Number(girdi.getAttribute('data-yukle-boy')) || 0;
    var adetEnCok = Number(girdi.getAttribute('data-yukle-en-cok')) || 0;
    var uyari = document.createElement('p');
    uyari.className = 'y-yukle-uyari';
    uyari.setAttribute('role', 'status');
    girdi.insertAdjacentElement('afterend', uyari);
    girdi.addEventListener('change', function () {
      var dosyalar = Array.prototype.slice.call(girdi.files || []);
      var iletiler = [];
      if (adetEnCok && dosyalar.length > adetEnCok) iletiler.push('En fazla ' + adetEnCok + ' dosya seçebilirsiniz; ' + dosyalar.length + ' seçtiniz.');
      var buyuk = dosyalar.filter(function (d) { return boyEnCok && d.size > boyEnCok; });
      if (buyuk.length) {
        iletiler.push((buyuk.length === 1 ? buyuk[0].name : buyuk.length + ' dosya') + ' ' + Math.round(boyEnCok / 1048576) + ' MB sınırını aşıyor.');
      }
      uyari.textContent = iletiler.join(' ');
    });
  });

  var form = document.querySelector('[data-calisma-form]');
  if (!form) return;
  var hepsi = function (s, k) { return Array.prototype.slice.call((k || document).querySelectorAll(s)); };

  var projeId = form.getAttribute('data-proje-id') || '';
  var cerceve = form.querySelector('[data-cerceve]');
  var geri = form.querySelector('[data-izle-geri]');
  var dosya = document.getElementById('gorsel');
  var fotoKutu = form.querySelector('[data-foto-kutu]');
  var fotoImg = fotoKutu ? fotoKutu.querySelector('img') : null;
  var fotoYazi = fotoKutu ? fotoKutu.querySelector('[data-foto-yazi]') : null;
  var ilkFotoAdres = fotoImg ? fotoImg.getAttribute('src') : '';
  var ilkFotoYazi = fotoYazi ? fotoYazi.textContent : '';

  var gorunum = 'hepsi';    // 'hepsi' | 'kart' | 'ust'
  var yerelFoto = null;     // FileReader data: adresi (kaydedilmemiş yeni fotoğraf)
  var fotoSira = 0;         // FileReader yarışı önleme sayacı

  function fotoyuUygula(kok) {
    if (!kok || !yerelFoto) return;
    ['.kart-foto img', '.calisma-foto img'].forEach(function (sec) {
      var img = kok.querySelector(sec);
      if (!img) return;
      img.removeAttribute('srcset');
      img.removeAttribute('sizes');
      img.src = yerelFoto;
    });
  }

  function gorunumuUygula(kok) {
    if (!kok) return;
    kok.setAttribute('data-gorunum', gorunum);
  }

  var onz = null;
  function taslakMi() { return !onz || !onz.surum || onz.surum() !== 'sitedeki'; }
  // Hata sonrası (422) sayfada sunucunun verdiği kayıtlı alanlar (data-kayitli)
  function kayitliOku() {
    try { return JSON.parse(form.getAttribute('data-kayitli') || 'null'); } catch (e) { return null; }
  }
  if (window.Onizleme && cerceve) {
    onz = window.Onizleme.bagla({
      cerceve: cerceve,
      form: form,
      kesit: 'calisma',
      adres: '/yonetim/onizleme/calisma',
      bekleme: 400,
      ilk: form.hasAttribute('data-ilk-yenile'),
      ek: function (g) { if (projeId) g.set('id', projeId); },
      sitedeki: kayitliOku(),
    });

    onz.dinle(function (j, kok) {
      gorunumuUygula(kok);
      if (taslakMi()) fotoyuUygula(kok); // [Sitedeki]: kaydedilmemiş fotoğraf gösterilmez
    });

    // İlk yüklemede kabukta data-gorunum yoktur: varsayılan "hepsi" görünümünü ve varsa yerel fotoğrafı uygula
    var iframe = cerceve.querySelector('iframe');
    function ilkUygula() {
      var k = onz.kok();
      if (!k) return;
      gorunumuUygula(k);
      if (taslakMi()) fotoyuUygula(k);
      onz.olc();
      setTimeout(onz.olc, 80);
    }
    if (iframe) iframe.addEventListener('load', ilkUygula);
    if (onz.kok()) ilkUygula();
  }

  // [Kart | Sayfa üstü] geçişi
  var gorunumDugmeleri = hepsi('[data-gorunum-sec]', form);
  gorunumDugmeleri.forEach(function (b) {
    b.addEventListener('click', function () {
      gorunum = ['kart', 'ust'].indexOf(b.getAttribute('data-gorunum-sec')) !== -1 ? b.getAttribute('data-gorunum-sec') : 'hepsi';
      gorunumDugmeleri.forEach(function (d) { d.setAttribute('aria-pressed', String(d.getAttribute('data-gorunum-sec') === gorunum)); });
      var adYazi = form.querySelector('[data-gorunum-ad]');
      if (adYazi) adYazi.textContent = { hepsi: 'Kart ve sayfa', kart: 'Kart', ust: 'Sayfa üstü' }[gorunum];
      if (onz) {
        gorunumuUygula(onz.kok());
        onz.olc();
        setTimeout(onz.olc, 60);
      }
    });
  });

  // Fotoğraf seçilince: form küçük resmi + canlı önizleme anında güncellenir (sunucuya dosya gönderilmez)
  function fotoSifirla() {
    yerelFoto = null;
    if (fotoImg) fotoImg.src = ilkFotoAdres || '';
    if (fotoYazi) fotoYazi.textContent = ilkFotoYazi;
    if (fotoKutu) fotoKutu.hidden = !ilkFotoAdres;
  }

  if (dosya && window.FileReader) {
    dosya.addEventListener('change', function () {
      var d = dosya.files && dosya.files[0];
      var s = ++fotoSira;
      if (!d || !/^image\/(jpeg|png|webp)$/.test(d.type)) {
        fotoSifirla();
        if (onz) onz.yenile();
        return;
      }
      var okuyucu = new FileReader();
      okuyucu.onload = function () {
        if (s !== fotoSira) return; // daha yeni bir seçim yapıldıysa eski okuma yok sayılır
        yerelFoto = okuyucu.result;
        if (fotoImg) fotoImg.src = yerelFoto;
        if (fotoYazi) fotoYazi.textContent = 'Yeni fotoğraf (kaydedince yüklenir)';
        if (fotoKutu) fotoKutu.hidden = false;
        if (onz) {
          // [Sitedeki] açıkken yeni fotoğraf seçilirse Taslak'a dönülür (yanıt gelince fotoğraf uygulanır)
          if (!taslakMi()) form.dispatchEvent(new CustomEvent('onizle-yenile'));
          else fotoyuUygula(onz.kok());
          onz.olc();
          setTimeout(onz.olc, 60);
        }
      };
      okuyucu.readAsDataURL(d);
    });
  }

  // Geri al: yerel fotoğrafı temizler, form sıfırlanınca önizlemeyi yeniler
  form.addEventListener('reset', function () {
    fotoSira++;
    fotoSifirla();
    setTimeout(function () { if (onz) onz.yenile(); }, 0);
  });
  if (geri) {
    geri.disabled = true;
    form.addEventListener('y-izle', function (e) { geri.disabled = !e.detail.degisti; });
  }
})();
