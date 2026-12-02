// 3D Truss Planlayıcı — hesap ve 2D çizim çekirdeği. Tek dosya iki yerde çalışır:
//  - sunucu: lib/planlayici.js require eder (teklif kaydı, ilk 2D çizim, testler)
//  - tarayıcı: /planla sayfası <script> ile yükler (window.PlanlaHesap), 3D modül de bunu kullanır.
// Böylece sitede görünen hesap ile teklif kaydına giden hesap hep aynıdır. Yük kapasitesi HESAPLANMAZ.
(function (kok, fabrika) {
  if (typeof module === 'object' && module.exports) module.exports = fabrika();
  else kok.PlanlaHesap = fabrika();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---- Kalıplar ----
  // sinir: [en az, en çok] metre; varsayilan: ilk açılış ölçüleri. olculer: formda görünen alanlar.
  var KALIPLAR = {
    duz: {
      ad: 'Düz kiriş', kisa: 'Tek parça kiriş; asma ya da yerde.',
      olculer: ['en'], sinir: { en: [1, 30] }, varsayilan: { en: 7 },
    },
    kale: {
      ad: 'Kale', kisa: 'İki ayak ve üst kiriş; giriş kapısı, afiş.',
      olculer: ['en', 'yukseklik'], sinir: { en: [2, 20], yukseklik: [2, 8] }, varsayilan: { en: 6, yukseklik: 4 },
    },
    cerceve: {
      ad: 'Çerçeve', kisa: 'Dört ayak ve üst çerçeve; fuar standı.',
      olculer: ['en', 'boy', 'yukseklik'], sinir: { en: [2, 20], boy: [2, 20], yukseklik: [2, 6] }, varsayilan: { en: 6, boy: 4, yukseklik: 3 },
    },
    sahne: {
      ad: 'Sahne çatısı', kisa: 'Dört kule ve üst ızgara (ground support).',
      olculer: ['en', 'boy', 'yukseklik'], sinir: { en: [4, 20], boy: [3, 16], yukseklik: [3, 10] }, varsayilan: { en: 10, boy: 8, yukseklik: 6 },
      orta: true, // isteğe bağlı orta kiriş
    },
    daire: {
      ad: 'Daire / silindir', kisa: 'Yay parçalı halka ya da silindir.',
      olculer: ['cap', 'yukseklik'], sinir: { cap: [2, 12], yukseklik: [1, 8] }, varsayilan: { cap: 4, yukseklik: 3 },
      // yapı seçimi: ad = sonuçta ve teklifte görünen ad, secim = formdaki düğme yazısı
      tipler: {
        halka: { ad: 'Daire halka', secim: 'Yalnız halka' },
        ayakli: { ad: 'Ayaklı daire', secim: 'Ayaklı' },
        silindir: { ad: 'Silindir', secim: 'Silindir (iki halka)' },
      },
      varsayilanTip: 'ayakli',
    },
  };
  var OLCU_ADI = { cap: 'Çap', en: 'En', boy: 'Boy', yukseklik: 'Yükseklik' };

  // ---- Küçük yardımcılar ----
  // "7,5" ya da 7.5 → 7.5; geçersizse NaN
  function sayiOku(v) {
    if (typeof v === 'number') return v;
    if (typeof v !== 'string') return NaN;
    var s = v.trim().replace(',', '.');
    // 8 tam basamak: yönetimdeki stok / fiyat / kurulum ücreti 10.000 ve üzeri olabilir (ölçüler ayrıca sınırlanır)
    return /^\d{1,8}(\.\d{1,3})?$/.test(s) ? Number(s) : NaN;
  }
  // 10 cm'ye yuvarla ve sınırla
  function sinirla(v, aralik, yedek) {
    var n = sayiOku(v);
    if (!isFinite(n)) n = yedek;
    n = Math.round(n * 10) / 10;
    return Math.min(aralik[1], Math.max(aralik[0], n));
  }
  // 7 → "7", 7.5 → "7,5"
  function m(v) { return String(Math.round(v * 100) / 100).replace('.', ','); }
  // 12500 → "12.500"
  function binlik(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
  // Yüzde ekinin Türkçe uyumu: "%3’ü", "%10’u", "%40’ı" (yüzde üç-ü, on-u, kırk-ı)
  function yuzdeEki(n) {
    n = Math.round(n);
    if (n % 100 === 0 && n > 0) return '’ü';
    var bir = n % 10, on = Math.floor(n / 10) % 10;
    if (bir) return '’' + ['', 'i', 'si', 'ü', 'ü', 'i', 'sı', 'si', 'i', 'u'][bir];
    return '’' + ['', 'u', 'si', 'u', 'ı', 'si', 'ı', 'i', 'i', 'ı'][on];
  }
  function stokYazi(y) {
    return y > 100 ? 'Bu kurulum stoğumuzun üzerinde; ekibimiz seçenekleri sizinle konuşur.' : 'Bu kurulum stoğumuzun ~%' + y + yuzdeEki(y);
  }
  function cm(v) { return Math.round(v * 100); }
  function ebob(a, b) { while (b) { var t = b; b = a % b; a = t; } return a; }

  // Kalıp adı geçerli mi; değilse varsayılan kalıp
  function kalipSec(k) { return Object.prototype.hasOwnProperty.call(KALIPLAR, k) ? k : 'kale'; }

  // Yapı seçimi olan kalıpta (daire) geçerli tip; öbür kalıplarda ''
  function tipSec(kalip, tip) {
    var k = KALIPLAR[kalipSec(kalip)];
    if (!k.tipler) return '';
    return Object.prototype.hasOwnProperty.call(k.tipler, tip) ? tip : k.varsayilanTip;
  }
  // Kalıbın (ve tipin) kullandığı ölçü adları: yalnız halkada yükseklik yoktur
  function olcuListesi(kalip, tip) {
    var k = KALIPLAR[kalipSec(kalip)];
    return tipSec(kalip, tip) === 'halka' ? ['cap'] : k.olculer;
  }

  // Ölçüleri kalıbın sınırlarına çeker; kullanılmayan ölçüler 0 olur (cap yalnız daire kalıbında bulunur)
  function olculeriDuzenle(kalip, girdi, tip) {
    var k = KALIPLAR[kalipSec(kalip)];
    var g = girdi || {};
    var o = { en: 0, boy: 0, yukseklik: 0 };
    olcuListesi(kalip, tip).forEach(function (ad) { o[ad] = sinirla(g[ad], k.sinir[ad], k.varsayilan[ad]); });
    return o;
  }

  // ---- Dairesel halka ----
  // Halka eşit yay parçalarından kurulur. Yay sayısı 4'ün katıdır (ayaklar çeyrek noktalardaki birleşimlere gelir) ve
  // hiçbir yay en uzun düz parçadan (tanım yoksa 3 m) uzun olmaz.
  function yayDilimi(cap, boylar) {
    var b = boylariDuzenle(boylar);
    var azami = b.length ? b[0] : 3;
    return Math.min(64, 4 * Math.max(1, Math.ceil(Math.PI * cap / azami / 4 - 1e-9)));
  }

  // Parça boyları listesini temizler: pozitif, en çok 12 m, tekrarsız, büyükten küçüğe (metre)
  function boylariDuzenle(boylar) {
    var gor = {};
    var l = [];
    (Array.isArray(boylar) ? boylar : []).forEach(function (b) {
      var n = sayiOku(typeof b === 'number' ? b : String(b));
      if (!isFinite(n) || n <= 0 || n > 12) return;
      var c = cm(n);
      if (c < 10 || gor[c]) return;
      gor[c] = 1;
      l.push(c / 100);
    });
    return l.sort(function (a, b) { return b - a; });
  }

  // ---- Parça bölme ----
  // Bir uzunluğu stoktaki boylarla EN AZ parçayla böler (kombinasyon: dinamik programlama, santimetre).
  // Eşit sayıda parçalı seçenekler arasında büyük parçalı olan seçilir: 7 m → 3 + 3 + 1.
  // Uzunluk boylarla tam tutturulamıyorsa (ör. 2,7 m, boylar 0,5'in katı) tutturulabilen en yakın BÜYÜK uzunluk alınır.
  // Dönüş: { parcalar: [3, 3, 1], toplam: 7, fazla: 0 } — boy listesi boşsa null.
  function parcalaraBol(uzunluk, boylar) {
    var b = boylariDuzenle(boylar);
    if (!b.length || !(uzunluk > 0)) return null;
    var birim = b.map(cm).reduce(ebob);                   // ortak adım (0,5'lik boylarda 50 cm)
    var para = b.map(function (x) { return cm(x) / birim; });
    var hedef = Math.ceil(cm(uzunluk) / birim - 1e-9);     // tutturulamayan artık yukarı yuvarlanır
    var ust = hedef + para[0];                             // en çok bir parça kadar fazlası aranır
    var SONSUZ = 1e9;
    var dp = new Array(ust + 1);
    dp[0] = 0;
    for (var t = 1; t <= ust; t++) {
      dp[t] = SONSUZ;
      for (var i = 0; i < para.length; i++) if (para[i] <= t && dp[t - para[i]] + 1 < dp[t]) dp[t] = dp[t - para[i]] + 1;
    }
    var bul = hedef;
    while (bul <= ust && dp[bul] >= SONSUZ) bul++;
    if (bul > ust) return null; // olmaz (en küçük boy ortak adımdır) ama güvenlik için
    var parcalar = [];
    var kalan = bul;
    while (kalan > 0) {
      for (var j = 0; j < para.length; j++) { // büyükten küçüğe: en az parçayı koruyan ilk (en büyük) boy
        if (para[j] <= kalan && dp[kalan - para[j]] === dp[kalan] - 1) { parcalar.push(para[j] * birim / 100); kalan -= para[j]; break; }
      }
    }
    var toplam = bul * birim / 100;
    return { parcalar: parcalar, toplam: toplam, fazla: Math.round((toplam - uzunluk) * 100) / 100 };
  }

  // ---- Yapı (geometri) ----
  // Eksenler: x = en, y = yukarı, z = boy; yapı (0,0,0) etrafında ortalanır. Ölçüler eksen ölçüsüdür (köşe blokları dahil).
  // uyeler: truss parçaları (a → b), dugumler: köşe / T blokları, plakalar: ayak plakaları, olcu: ölçü okları.
  // Dairede her yay ayrı üyedir (yay: { y, r, a0, a1 }, açılar radyan, x = r·cos, z = r·sin).
  function yapi(kalip, o, secenek) {
    kalip = kalipSec(kalip);
    var s = secenek || {};
    var E = o.en, B = o.boy, H = o.yukseklik;
    var x = E / 2, z = B / 2;
    var uyeler = [], dugumler = [], plakalar = [], olcu = [];
    function uye(ad, a, b) { uyeler.push({ ad: ad, a: a, b: b }); }
    if (kalip === 'duz') {
      var yk = 0.15;
      uye('Kiriş', [-x, yk, 0], [x, yk, 0]);
      olcu.push({ ad: 'en', a: [-x, 0, 0.6], b: [x, 0, 0.6] });
    } else if (kalip === 'kale') {
      uye('Ayak', [-x, 0, 0], [-x, H, 0]);
      uye('Ayak', [x, 0, 0], [x, H, 0]);
      uye('Üst kiriş', [-x, H, 0], [x, H, 0]);
      dugumler.push({ tur: 'kose', p: [-x, H, 0] }, { tur: 'kose', p: [x, H, 0] });
      plakalar.push([-x, 0, 0], [x, 0, 0]);
      olcu.push({ ad: 'en', a: [-x, 0, 0.9], b: [x, 0, 0.9] }, { ad: 'yukseklik', a: [-x - 0.9, 0, 0], b: [-x - 0.9, H, 0] });
    } else if (kalip === 'daire') {
      var tip = tipSec(kalip, s.tip);
      var r = o.cap / 2;
      var n = s.dilim || 4;
      var alt = 0.15; // yerdeki halkanın eksen yüksekliği (düz kirişle aynı)
      var katlar = tip === 'halka' ? [alt] : tip === 'ayakli' ? [H] : [alt, H];
      var nokta = function (a, yk2) {
        var c = Math.cos(a), si = Math.sin(a);
        return [Math.abs(c) < 1e-9 ? 0 : r * c, yk2, Math.abs(si) < 1e-9 ? 0 : r * si];
      };
      katlar.forEach(function (kat) {
        for (var i = 0; i < n; i++) {
          var a0 = i * 2 * Math.PI / n, a1 = (i + 1) * 2 * Math.PI / n;
          uyeler.push({ ad: 'Yay', a: nokta(a0, kat), b: nokta(a1, kat), yay: { y: kat, r: r, a0: a0, a1: a1 }, boy: r * (a1 - a0) });
        }
      });
      if (tip !== 'halka') {
        [0, 1, 2, 3].forEach(function (i) {
          var a = i * Math.PI / 2;
          // ayak boyu eksen ölçüsüdür (silindirde alt halkanın bloğu bu ölçünün içindedir)
          uyeler.push({ ad: 'Ayak', a: nokta(a, tip === 'silindir' ? alt : 0), b: nokta(a, H), boy: H });
          katlar.forEach(function (kat) { dugumler.push({ tur: 'kose', p: nokta(a, kat) }); });
          if (tip === 'ayakli') plakalar.push(nokta(a, 0));
        });
        olcu.push({ ad: 'yukseklik', a: [-r - 0.9, 0, 0], b: [-r - 0.9, H, 0] });
      }
      olcu.unshift({ ad: 'cap', a: [-r, 0, 0], b: [r, 0, 0] });
    } else {
      // çerçeve ve sahne çatısı: dört köşede ayak / kule, üstte dikdörtgen
      var kule = kalip === 'sahne';
      var yu = kule ? Math.max(H - Math.min(1, H * 0.15), 2) : H; // sahnede ızgara kule tepesinin biraz altında asılı
      var koseler = [[-x, -z], [x, -z], [x, z], [-x, z]];
      koseler.forEach(function (k) {
        uye(kule ? 'Kule' : 'Ayak', [k[0], 0, k[1]], [k[0], kule ? H : yu, k[1]]);
        dugumler.push({ tur: kule ? 'kayar' : 'kose', p: [k[0], yu, k[1]] });
        plakalar.push([k[0], 0, k[1]]);
      });
      uye('Ön kiriş', [-x, yu, z], [x, yu, z]);
      uye('Arka kiriş', [-x, yu, -z], [x, yu, -z]);
      if (kule && s.orta) {
        // orta kiriş: yan kirişlerin ortasına T blokla bağlanır; yan kirişler ikiye bölünür
        uye('Yan kiriş', [-x, yu, -z], [-x, yu, 0]); uye('Yan kiriş', [-x, yu, 0], [-x, yu, z]);
        uye('Yan kiriş', [x, yu, -z], [x, yu, 0]); uye('Yan kiriş', [x, yu, 0], [x, yu, z]);
        uye('Orta kiriş', [-x, yu, 0], [x, yu, 0]);
        dugumler.push({ tur: 't', p: [-x, yu, 0] }, { tur: 't', p: [x, yu, 0] });
      } else {
        uye('Yan kiriş', [-x, yu, -z], [-x, yu, z]);
        uye('Yan kiriş', [x, yu, -z], [x, yu, z]);
      }
      olcu.push(
        { ad: 'en', a: [-x, 0, z + 1], b: [x, 0, z + 1] },
        { ad: 'boy', a: [x + 1, 0, -z], b: [x + 1, 0, z] },
        { ad: 'yukseklik', a: [-x - 1, 0, z], b: [-x - 1, H, z] }
      );
    }
    uyeler.forEach(function (u) {
      if (u.boy !== undefined) { u.uzunluk = u.boy; return; } // yay boyu ve daire ayağı: yuvarlanmadan toplanır
      var d = [u.b[0] - u.a[0], u.b[1] - u.a[1], u.b[2] - u.a[2]];
      u.uzunluk = Math.round(Math.sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]) * 100) / 100;
    });
    return { kalip: kalip, uyeler: uyeler, dugumler: dugumler, plakalar: plakalar, olcu: olcu };
  }

  // ---- Hesap ----
  // ayar: { boylar: [m], stok: m|null, metretulFiyat: ₺|null, kurulumUcreti: ₺|null }
  // Dönüş: metretül, parça listesi (boy → adet), blok / plaka / kule sayıları, stok yüzdesi (stok yoksa null),
  // tahmini fiyat aralığı (metretül fiyatı yoksa null).
  function hesapla(kalip, girdi, ayar, secenek) {
    kalip = kalipSec(kalip);
    var a = ayar || {};
    var s = secenek || {};
    var tip = tipSec(kalip, s.tip);
    var o = olculeriDuzenle(kalip, girdi, tip);
    var orta = !!(KALIPLAR[kalip].orta && s.orta);
    var boylar = boylariDuzenle(a.boylar);
    var daire = kalip === 'daire';
    // kayıtlı plan yeniden çizilirken yay sayısı kayıttan gelir (secenek.dilim)
    var dilim = !daire ? 0 : (s.dilim >= 4 && s.dilim <= 64 && s.dilim % 4 === 0 ? s.dilim : yayDilimi(o.cap, boylar));
    var y = yapi(kalip, o, { orta: orta, tip: tip, dilim: dilim });
    var metretul = 0, parcaToplam = 0, ekYeri = 0, parcaSayisi = 0;
    var sayac = {}, yayAdet = 0;
    y.uyeler.forEach(function (u) {
      metretul += u.uzunluk;
      if (u.yay) {
        // yay bölünmez: kendisi bir parçadır. Boy listesi yoksa parça listesi bütünüyle gizlidir.
        u.parcalar = boylar.length ? [u.uzunluk] : null;
        if (!boylar.length) return;
        parcaToplam += u.uzunluk;
        yayAdet++; parcaSayisi++;
        return;
      }
      var bol = parcalaraBol(u.uzunluk, boylar);
      u.parcalar = bol ? bol.parcalar : null;
      if (!bol) return;
      parcaToplam += bol.toplam;
      ekYeri += bol.parcalar.length - 1;
      bol.parcalar.forEach(function (p) { sayac[p] = (sayac[p] || 0) + 1; parcaSayisi++; });
    });
    metretul = Math.round(metretul * 100) / 100;
    var parcalar = Object.keys(sayac).map(Number).sort(function (p, q) { return q - p; })
      .map(function (b) { return { boy: b, adet: sayac[b] }; });
    if (yayAdet) {
      parcalar.unshift({ boy: Math.round(Math.PI * o.cap / dilim * 100) / 100, adet: yayAdet, yay: true, aci: Math.round(3600 / dilim) / 10 });
      // yay birleşimleri: her halkada yay sayısı kadar; ayağın bağlandığı yerde ek yerine blok vardır
      ekYeri += yayAdet - y.dugumler.length;
    }

    // Dairesel truss için stok oranı ve fiyat gösterilmez: yönetimde girilen stok ve metretül fiyatı düz parçalar içindir
    var stok = !daire && Number(a.stok) > 0 ? Number(a.stok) : null;
    var stokYuzde = stok ? Math.max(1, Math.round(metretul / stok * 100)) : null;

    var fiyat = null;
    var mf = Number(a.metretulFiyat);
    if (!daire && a.metretulFiyat !== null && a.metretulFiyat !== '' && mf > 0) {
      var gun = Math.min(60, Math.max(1, Math.round(Number(s.gun) || 1)));
      var ku = Number(a.kurulumUcreti) > 0 ? Number(a.kurulumUcreti) : 0;
      // Fiyat gerçekten kiralanan parça metresi üzerinden (parça boyları yüzünden çizimdeki metretülden fazla olabilir);
      // boy listesi yoksa (parça hesaplanamıyorsa) çizimdeki metretül kullanılır.
      var fiyatMetre = parcaToplam > 0 ? Math.round(parcaToplam * 100) / 100 : metretul;
      var taban = Math.ceil(fiyatMetre - 1e-9) * mf * gun + ku;
      // Bilgi amaçlı aralık: tabanın %10 altı – %15 üstü. Yuvarlama adımı tutara göre (1 / 10 / 100 ₺): küçük tutarda alt sınır
      // 0'a düşmez, en az bir adım ve en çok taban olur.
      var adim = taban < 100 ? 1 : taban < 1000 ? 10 : 100;
      var alt = Math.min(Math.floor(taban), Math.max(adim, Math.floor(taban * 0.9 / adim) * adim));
      fiyat = { alt: Math.max(1, alt), ust: Math.ceil(taban * 1.15 / adim) * adim, gun: gun, metre: fiyatMetre };
    }

    return {
      kalip: kalip, kalipAdi: tip ? KALIPLAR[kalip].tipler[tip].ad : KALIPLAR[kalip].ad, olculer: o, orta: orta,
      tip: tip, dilim: dilim,
      metretul: metretul,
      metretulTam: Math.ceil(metretul - 1e-9),            // teklif formundaki tam sayı alan için
      parcalar: parcalar, parcaSayisi: parcaSayisi,
      parcaToplam: Math.round(parcaToplam * 100) / 100,
      boyTanimsiz: !boylar.length,
      ekYeri: ekYeri,
      koseBlok: y.dugumler.length,
      ayakPlakasi: y.plakalar.length,
      kule: kalip === 'sahne' ? 4 : 0,
      stokYuzde: stokYuzde,
      fiyat: fiyat,
      yapi: y,
    };
  }

  // Tek satırlık özet: "Kale — en 6 m, yükseklik 4 m; 14 m truss"
  function ozet(h) {
    var o = olcuListesi(h.kalip, h.tip).map(function (ad) { return OLCU_ADI[ad].toLowerCase() + ' ' + m(h.olculer[ad]) + ' m'; }).join(', ');
    return h.kalipAdi + (h.orta ? ' (orta kirişli)' : '') + ' — ' + o + '; ' + m(h.metretul) + ' m truss';
  }
  // Sahne üst bilgisindeki kısa ölçü: "6 × 4 m", dairede "çap 4 × 3 m"
  function olcuKisa(h) {
    return (h.kalip === 'daire' ? 'çap ' : '') + olcuListesi(h.kalip, h.tip).map(function (ad) { return m(h.olculer[ad]); }).join(' × ') + ' m';
  }
  // Parça listesindeki bir satırın adı: "3 m" ya da "1,57 m yay (45°)"
  function parcaAdi(p) { return m(p.boy) + ' m' + (p.yay ? ' yay (' + m(p.aci) + '°)' : ''); }
  // "3 m × 4, 1 m × 2"
  function parcaYazi(parcalar) {
    return parcalar.map(function (p) { return parcaAdi(p) + ' × ' + p.adet; }).join(', ');
  }

  // ---- 2D çizim (SVG) ----
  // Teknik çizim dili: izometrik görünüş, truss iki çizgi + zikzak örgü, köşe blokları kare, ölçüler okla.
  // 3D'nin yüklenemediği, WebGL'in olmadığı ya da hareket azaltmanın açık olduğu durumda, teklif sayfasında ve
  // 3D yüklenene kadar bu çizim görünür. Sonuç düz SVG metnidir (yalnız sayı içerir; kullanıcı metni yok).
  function svgCiz(h, secenek) {
    var s = secenek || {};
    var y = h.yapi;
    var duz = h.kalip === 'duz' || h.kalip === 'kale';
    var c30 = Math.cos(Math.PI / 6), s30 = 0.5;
    // Düz kiriş ve kale önden (cephe) çizilir; çerçeve, sahne ve daire izometrik.
    // Daire çizimde hafif döndürülür: yoksa ön ve arka ayaklar üst üste binip iki ayak görünür.
    var don = h.kalip === 'daire' ? -Math.PI / 8 : 0, dc = Math.cos(don), ds = Math.sin(don);
    function izd(p) {
      if (duz) return [p[0], -p[1]];
      var x = p[0] * dc - p[2] * ds, z = p[0] * ds + p[2] * dc;
      return [(x - z) * c30, (x + z) * s30 - p[1]];
    }
    // yay üzerindeki nokta (t: 0 → 1)
    function yayNokta(u, t) {
      var a = u.yay.a0 + (u.yay.a1 - u.yay.a0) * t;
      return [u.yay.r * Math.cos(a), u.yay.y, u.yay.r * Math.sin(a)];
    }
    var noktalar = [];
    y.uyeler.forEach(function (u) {
      noktalar.push(izd(u.a), izd(u.b));
      if (u.yay) for (var i = 1; i < 6; i++) noktalar.push(izd(yayNokta(u, i / 6)));
    });
    y.olcu.forEach(function (o) { noktalar.push(izd(o.a), izd(o.b)); });
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    noktalar.forEach(function (p) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); });
    var G = s.genislik || 640, Y = s.yukseklik || 420, kenar = s.kenar || 46;
    var olcek = Math.min((G - 2 * kenar) / Math.max(maxX - minX, 0.5), (Y - 2 * kenar) / Math.max(maxY - minY, 0.5));
    var ox = (G - (maxX - minX) * olcek) / 2 - minX * olcek;
    var oy = (Y - (maxY - minY) * olcek) / 2 - minY * olcek;
    function P(p) { var q = izd(p); return [ox + q[0] * olcek, oy + q[1] * olcek]; }
    function f(n) { return Math.round(n * 10) / 10; }
    var kesit = Math.max(0.2, Math.min(0.6, Number(s.kesit) || 0.3));
    var w = Math.max(3, Math.min(9, kesit * olcek / 2)); // ekranda truss yarı genişliği
    var cizgi = [], orgu = [], bloklar = [], eks = [], oklar = [], yazilar = [];

    var dugumde = function (p) {
      return y.dugumler.some(function (d) { return Math.abs(d.p[0] - p[0]) + Math.abs(d.p[1] - p[1]) + Math.abs(d.p[2] - p[2]) < 0.01; });
    };
    // Yay: izdüşümde eğri; iki kenar çizgisi, zikzak örgü ve (blok yoksa) bitişteki ek çizgisi
    function yayCiz(u) {
      var N = 12, orta = [], i;
      for (i = 0; i <= N; i++) orta.push(P(yayNokta(u, i / N)));
      var normal = function (j) {
        var once = orta[Math.max(0, j - 1)], sonra = orta[Math.min(N, j + 1)];
        var dx = sonra[0] - once[0], dy = sonra[1] - once[1], L = Math.sqrt(dx * dx + dy * dy) || 1;
        return [-dy / L * w, dx / L * w];
      };
      [1, -1].forEach(function (yon) {
        cizgi.push(orta.map(function (p, j) { var nr = normal(j); return (j ? 'L' : 'M') + f(p[0] + nr[0] * yon) + ' ' + f(p[1] + nr[1] * yon); }).join(''));
      });
      var d = '';
      for (i = 0; i <= N; i += 2) {
        var nr = normal(i), sg = (i / 2) % 2 ? -1 : 1;
        d += (i ? 'L' : 'M') + f(orta[i][0] + nr[0] * sg) + ' ' + f(orta[i][1] + nr[1] * sg);
      }
      orgu.push(d);
      if (u.parcalar && !dugumde(u.b)) { // parça boyu tanımsızsa ek çizgisi yok
        var son = normal(N);
        eks.push('M' + f(orta[N][0] + son[0] * 1.6) + ' ' + f(orta[N][1] + son[1] * 1.6) + 'L' + f(orta[N][0] - son[0] * 1.6) + ' ' + f(orta[N][1] - son[1] * 1.6));
      }
    }

    y.uyeler.forEach(function (u) {
      if (u.yay) { yayCiz(u); return; }
      var a = P(u.a), b = P(u.b);
      var dx = b[0] - a[0], dy = b[1] - a[1], L = Math.sqrt(dx * dx + dy * dy) || 1;
      var nx = -dy / L * w, ny = dx / L * w;
      cizgi.push('M' + f(a[0] + nx) + ' ' + f(a[1] + ny) + 'L' + f(b[0] + nx) + ' ' + f(b[1] + ny));
      cizgi.push('M' + f(a[0] - nx) + ' ' + f(a[1] - ny) + 'L' + f(b[0] - nx) + ' ' + f(b[1] - ny));
      var adim = Math.max(1, Math.round(L / (w * 2.2)));
      var d = 'M' + f(a[0] + nx) + ' ' + f(a[1] + ny);
      for (var i = 1; i <= adim; i++) {
        var t = i / adim, sg = i % 2 ? -1 : 1;
        d += 'L' + f(a[0] + dx * t + nx * sg) + ' ' + f(a[1] + dy * t + ny * sg);
      }
      orgu.push(d);
      // parça birleşim yerleri (ek): kısa dik çizgi
      if (u.parcalar && u.parcalar.length > 1) {
        var top = 0, tum = u.parcalar.reduce(function (p, q) { return p + q; }, 0);
        for (var j = 0; j < u.parcalar.length - 1; j++) {
          top += u.parcalar[j];
          var r = Math.min(1, top / tum);
          var ex = a[0] + dx * r, ey = a[1] + dy * r;
          eks.push('M' + f(ex + nx * 1.6) + ' ' + f(ey + ny * 1.6) + 'L' + f(ex - nx * 1.6) + ' ' + f(ey - ny * 1.6));
        }
      }
    });
    y.dugumler.forEach(function (d) {
      var p = P(d.p), r = w * 1.35;
      bloklar.push('<rect x="' + f(p[0] - r) + '" y="' + f(p[1] - r) + '" width="' + f(2 * r) + '" height="' + f(2 * r) + '"/>');
    });
    y.plakalar.forEach(function (pl) {
      var p = P(pl), r = w * 2.2;
      bloklar.push('<rect x="' + f(p[0] - r) + '" y="' + f(p[1] - 2) + '" width="' + f(2 * r) + '" height="4"/>');
    });
    y.olcu.forEach(function (o) {
      var a = P(o.a), b = P(o.b);
      var dx = b[0] - a[0], dy = b[1] - a[1], L = Math.sqrt(dx * dx + dy * dy) || 1;
      var ux = dx / L, uy = dy / L, k = 7;
      oklar.push('M' + f(a[0]) + ' ' + f(a[1]) + 'L' + f(b[0]) + ' ' + f(b[1]));
      // ok uçları ve sınır çizgileri
      oklar.push('M' + f(a[0] + ux * k - uy * k / 2) + ' ' + f(a[1] + uy * k + ux * k / 2) + 'L' + f(a[0]) + ' ' + f(a[1]) + 'L' + f(a[0] + ux * k + uy * k / 2) + ' ' + f(a[1] + uy * k - ux * k / 2));
      oklar.push('M' + f(b[0] - ux * k - uy * k / 2) + ' ' + f(b[1] - uy * k + ux * k / 2) + 'L' + f(b[0]) + ' ' + f(b[1]) + 'L' + f(b[0] - ux * k + uy * k / 2) + ' ' + f(b[1] - uy * k - ux * k / 2));
      oklar.push('M' + f(a[0] - uy * 6) + ' ' + f(a[1] + ux * 6) + 'L' + f(a[0] + uy * 6) + ' ' + f(a[1] - ux * 6));
      oklar.push('M' + f(b[0] - uy * 6) + ' ' + f(b[1] + ux * 6) + 'L' + f(b[0] + uy * 6) + ' ' + f(b[1] - ux * 6));
      var mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      var dik = Math.abs(dx) < Math.abs(dy) * 0.3;
      var tx = dik ? mx - 10 : mx, ty = dik ? my : my + 20;
      yazilar.push('<text x="' + f(tx) + '" y="' + f(ty) + '"' + (dik ? ' text-anchor="end"' : ' text-anchor="middle"') + '>' + (o.ad === 'cap' ? 'çap ' : '') + m(h.olculer[o.ad]) + ' m</text>');
    });
    var baslik = s.baslik === false ? '' : '<title>' + ozet(h).replace(/[<&]/g, '') + '</title>';
    return '<svg class="pl-cizim" viewBox="0 0 ' + G + ' ' + Y + '" role="img" xmlns="http://www.w3.org/2000/svg">' + baslik +
      '<g class="pl-c-orgu" fill="none" stroke="currentColor" stroke-width="1" stroke-linejoin="round">' + orgu.map(function (d) { return '<path d="' + d + '"/>'; }).join('') + '</g>' +
      '<g class="pl-c-kiris" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square">' + cizgi.map(function (d) { return '<path d="' + d + '"/>'; }).join('') + '</g>' +
      '<g class="pl-c-ek" fill="none" stroke="currentColor" stroke-width="2.5">' + eks.map(function (d) { return '<path d="' + d + '"/>'; }).join('') + '</g>' +
      '<g class="pl-c-blok" fill="currentColor">' + bloklar.join('') + '</g>' +
      '<g class="pl-c-olcu" fill="none" stroke-width="1.25">' + oklar.map(function (d) { return '<path d="' + d + '"/>'; }).join('') + '</g>' +
      '<g class="pl-c-yazi">' + yazilar.join('') + '</g></svg>';
  }

  // Plan özeti panelini (views/parca/plan-ozeti.ejs) hesaba göre günceller. Yalnız tarayıcıda: kok, [data-h] alanlarını
  // içeren öğe (/planla formu ya da yönetim önizlemesindeki kesit). profilAdi: özet satırındaki profil adı.
  // data-gizlenebilir taşıyan stok / fiyat kutuları (yalnız yönetim önizlemesinde basılır) değere göre gösterilir / gizlenir.
  function ozetYaz(kok, h, profilAdi) {
    var alan = function (ad) { return kok.querySelector('[data-h="' + ad + '"]'); };
    alan('ozet').textContent = h.kalipAdi + (h.orta ? ' (orta kirişli)' : '') + ' · ' + profilAdi;
    alan('metretul').textContent = m(h.metretul);

    alan('parca-kutu').hidden = h.boyTanimsiz;
    alan('parcalar').innerHTML = h.parcalar.map(function (x) { return '<tr><td>' + parcaAdi(x) + '</td><td>' + x.adet + '</td></tr>'; }).join('');
    if (alan('yay-not')) alan('yay-not').hidden = !h.dilim;
    var not = h.parcaSayisi + ' parça' + (h.ekYeri ? ' · ' + h.ekYeri + ' ek yeri' : '');
    if (h.parcaToplam > h.metretul + 0.001) not += ' · parça boyları yüzünden ' + m(h.parcaToplam - h.metretul) + ' m fazla';
    alan('parca-not').textContent = not;

    [['kose', h.koseBlok], ['plaka', h.ayakPlakasi], ['kule', h.kule]].forEach(function (s) {
      alan(s[0] + '-satir').hidden = !s[1];
      alan(s[0]).textContent = s[1];
    });
    var stokKutu = alan('stok-kutu'), fiyatKutu = alan('fiyat-kutu');
    if (stokKutu) stokKutu.hidden = !h.stokYuzde;
    if (fiyatKutu) fiyatKutu.hidden = !h.fiyat;
    if (alan('stok') && h.stokYuzde) {
      alan('stok').textContent = stokYazi(h.stokYuzde);
      alan('stok-cubuk').style.width = Math.min(100, h.stokYuzde) + '%';
    }
    if (alan('fiyat') && h.fiyat) alan('fiyat').innerHTML = fiyatYazi(h);
  }

  // Fiyat satırının HTML'i (tarayıcı ve sunucu çizimi aynı metni kullansın): hangi metre üzerinden hesaplandığı da yazılır
  function fiyatYazi(h) {
    if (!h || !h.fiyat) return '';
    var f = h.fiyat;
    var metre = f.metre != null ? f.metre : h.metretul;
    return 'Tahmini: ' + binlik(f.alt) + '–' + binlik(f.ust) + ' ₺ <span class="pl-fiyat-not">(' + m(Math.ceil(metre - 1e-9)) +
      ' m kiralık parça · KDV hariç, bilgi amaçlı)</span>';
  }

  return {
    KALIPLAR: KALIPLAR, OLCU_ADI: OLCU_ADI,
    sayiOku: sayiOku, kalipSec: kalipSec, tipSec: tipSec, olcuListesi: olcuListesi, olculeriDuzenle: olculeriDuzenle,
    boylariDuzenle: boylariDuzenle, yayDilimi: yayDilimi, olcuKisa: olcuKisa, parcaAdi: parcaAdi,
    parcalaraBol: parcalaraBol, yapi: yapi, hesapla: hesapla, ozet: ozet, parcaYazi: parcaYazi, svgCiz: svgCiz,
    m: m, binlik: binlik, yuzdeEki: yuzdeEki, stokYazi: stokYazi, ozetYaz: ozetYaz, fiyatYazi: fiyatYazi,
  };
});
