// Kiralık Truss — footer'daki dev imzanın fotoğraf dolgusu (görünüm: public/css/footer-imza.css).
// Yalnız fareli geniş ekranda çalışır: sayfa yüklendikten sonra boşta fotoğraf listesini (/footer-foto.json) ve
// fotoğrafları indirir, hazır olanı harfe verir; "Tek fotoğraf" modunda büyük karenin her harfe düşen parçasını ölçer;
// mod (harf | tek) yönetimden gelir: sunucu .dev-imza'nın data-mod'una yazar (Vitrin · Alt bilgi ayarı, site geneli);
// ziyaretçi seçemez, tarayıcıda hiçbir şey saklanmaz.
(function footerImza() {
  const imza = document.querySelector('footer.alt .dev-imza');
  if (!imza) return;
  // Footer'ı gizlenen sayfada (planlayıcı) fotoğraf indirilmez
  if (getComputedStyle(imza.closest('footer')).display === 'none') return;
  const harfler = Array.from(imza.querySelectorAll('.harf'));

  const fareli = matchMedia('(min-width: 1024px) and (hover: hover)');
  const resimler = new Map(); // adres → Promise<Image> (nesne tutulur: indirilen kare bellekte kalsın)
  let liste = null; // { harfler: [adres], tek: { adres, odak } }
  const mod = imza.dataset.mod === 'tek' ? 'tek' : 'harf';

  function indir(adres) {
    let s = resimler.get(adres);
    if (!s) {
      s = new Promise((tamam, hata) => {
        const r = new Image();
        r.onload = () => tamam(r);
        r.onerror = () => { resimler.delete(adres); hata(new Error('fotoğraf inmedi')); };
        r.src = adres;
      });
      resimler.set(adres, s);
    }
    return s;
  }

  // Büyük kare yazının bütün kutusunu kaplar (cover); yatayda ortalı, dikeyde listedeki odak'a göre.
  // offsetLeft / offsetTop yerleşim ölçüsüdür: açılış animasyonundaki transform'lardan etkilenmez.
  let buyuk = null;
  function olc() {
    if (!buyuk || mod !== 'tek' || !fareli.matches) return;
    const kutular = harfler.map((h) => ({ x: h.offsetLeft, y: h.offsetTop, en: h.offsetWidth, boy: h.offsetHeight }));
    const sol = Math.min(...kutular.map((k) => k.x)), ust = Math.min(...kutular.map((k) => k.y));
    const en = Math.max(...kutular.map((k) => k.x + k.en)) - sol, boy = Math.max(...kutular.map((k) => k.y + k.boy)) - ust;
    if (!en || !boy) return;
    // Harf kopyaları kutudan biraz taşar (css): kare de her yandan o kadar büyük, kenarda boş şerit kalmasın
    const pay = parseFloat(getComputedStyle(imza).fontSize) * 0.06;
    const olcek = Math.max((en + 2 * pay) / buyuk.naturalWidth, (boy + 2 * pay) / buyuk.naturalHeight);
    const gEn = buyuk.naturalWidth * olcek, gBoy = buyuk.naturalHeight * olcek;
    const x = sol + (en - gEn) / 2;
    const y = ust - pay + (boy + 2 * pay - gBoy) * liste.tek.odak;
    imza.style.setProperty('--bg-en', gEn.toFixed(1) + 'px');
    imza.style.setProperty('--bg-boy', gBoy.toFixed(1) + 'px');
    harfler.forEach((h, i) => {
      h.style.setProperty('--bx', (x - kutular[i].x).toFixed(1) + 'px');
      h.style.setProperty('--by', (y - kutular[i].y).toFixed(1) + 'px');
    });
  }

  // Açılış yarıda kesilmez: fare ne kadar kısa değerse değsin .acik, açılış bitene kadar (ve kısa bir duraksama) kalır.
  // Süre css'teki opacity geçişiyle aynı. Kapanırken fare dönerse .acik geri gelir, geçiş bulunduğu yerden açılır.
  const SURE = 600, BEKLE = 180;
  const azHareket = matchMedia('(prefers-reduced-motion: reduce)'); // hareket azaltmada dolgu fareyi anında izler
  function tutucu(el) {
    let ustunde = false, basi = 0, saat = 0;
    const kapat = () => { clearTimeout(saat); el.classList.remove('acik'); };
    function planla() {
      clearTimeout(saat);
      if (ustunde || !el.classList.contains('acik')) return;
      if (azHareket.matches) kapat();
      else saat = setTimeout(kapat, Math.max(0, basi + SURE - performance.now()) + BEKLE);
    }
    return {
      gir() {
        ustunde = true;
        clearTimeout(saat);
        if (!el.classList.contains('acik')) { basi = performance.now(); el.classList.add('acik'); }
      },
      cik() { ustunde = false; planla(); },
      tazele() { basi = performance.now(); planla(); }, // fotoğraf yeni verildi: açılış şimdi başlıyor
    };
  }
  const tumu = tutucu(imza); // "Tek fotoğraf": bir harfe değmek bütün yazıyı açar
  const tekler = harfler.map((h) => tutucu(h)); // "Harf başına"
  harfler.forEach((h, i) => {
    h.addEventListener('pointerenter', () => { tekler[i].gir(); tumu.gir(); });
    h.addEventListener('pointerleave', () => { tekler[i].cik(); tumu.cik(); });
  });

  let tumuTazelendi = false;
  function ver(h, adres, odak) {
    h.style.setProperty('--foto', 'url("' + adres + '")');
    // Dikey odak (0 üst … 1 alt; yalnız "Harf başına"): yönetimden gelir, yoksa ortada
    if (typeof odak === 'number' && odak >= 0 && odak <= 1) h.style.setProperty('--oy', (odak * 100).toFixed(1) + '%');
    // Zemin bir kare boyandıktan sonra .hazir: imleç o sırada üstündeyse dolgu aniden değil geçişle açılır
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (h.classList.contains('hazir')) return;
      h.classList.add('hazir');
      tekler[harfler.indexOf(h)].tazele();
      // Bütün-yazı tutucusunun saati yalnız ilk harfte tazelenir; geç inen her harf kapanmayı ileri atmasın
      if (!tumuTazelendi) { tumuTazelendi = true; tumu.tazele(); }
    }));
  }

  // Yönetimde seçili modun fotoğraflarını harflere yerleştirir (inmiş olan hemen, diğerleri inince)
  function uygula() {
    if (!liste || !fareli.matches) return;
    if (mod === 'tek') {
      if (!liste.tek) return;
      indir(liste.tek.adres).then((r) => {
        buyuk = r;
        olc();
        harfler.forEach((h) => ver(h, liste.tek.adres));
      }).catch(() => {});
      return;
    }
    harfler.forEach((h, i) => {
      const adres = liste.harfler[i % liste.harfler.length];
      const odak = liste.odaklar ? liste.odaklar[i % liste.harfler.length] : undefined;
      if (adres) indir(adres).then(() => ver(h, adres, odak)).catch(() => {});
    });
  }

  // Seçili modun fotoğrafları önden iner: üstüne gelmede bekleme olmaz (öbür modunkiler hiç inmez)
  let basladi = false;
  function onYukle() {
    if (basladi || !fareli.matches) return;
    basladi = true;
    // no-cache: yönetimden yeni fotoğraf seçilince ziyaretçi 5 dakika eskisini görmesin (ETag ile doğrulanır, değişmediyse 304)
    fetch('/footer-foto.json', { cache: 'no-cache' })
      .then((y) => { if (!y.ok) throw new Error('liste alınamadı'); return y.json(); })
      .then((veri) => {
        liste = veri;
        uygula();
      })
      .catch(() => { basladi = false; }); // imza düz kalır; fare yazıya yeniden gelince yine denenir
  }
  const bosta = () => {
    if ('requestIdleCallback' in window) requestIdleCallback(onYukle, { timeout: 3000 });
    else setTimeout(onYukle, 600);
  };

  imza.addEventListener('pointerenter', onYukle); // boşta sıra gelmeden fare yazıya ulaşırsa hemen başla
  if (document.readyState === 'complete') bosta(); else addEventListener('load', bosta, { once: true });
  // Pencere sonradan genişlerse / fare bağlanırsa
  if (fareli.addEventListener) fareli.addEventListener('change', () => { if (liste) uygula(); else onYukle(); });

  // Yazı ölçüsü pencereyle ve yazı tipi gelince değişir
  if ('ResizeObserver' in window) new ResizeObserver(olc).observe(imza);
  else addEventListener('resize', olc);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(olc);
})();
