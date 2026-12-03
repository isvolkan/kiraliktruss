// Kiralık Truss — sayfa davranışları. Çerçeve yok; her bölüm kendi küçük işlevinde.
// Not: id'li öğeler tarayıcıda global değişken olur; değişken adları id'lerle çakışmasın diye her şey bu işlevin içinde.
(function () {
  'use strict';
  const azHareket = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const hepsi = (secici, kap) => Array.from((kap || document).querySelectorAll(secici));

  // 1) Bölüm başlıkları (h2) görünüme girince bir kez yükselir
  (function basliklar() {
    const h2ler = hepsi('main h2').filter(h => !h.closest('legend'));
    if (azHareket || !('IntersectionObserver' in window)) { h2ler.forEach(h => h.classList.add('goruldu')); return; }
    const gozcu = new IntersectionObserver((girdiler) => {
      for (const g of girdiler) if (g.isIntersecting) { g.target.classList.add('goruldu'); gozcu.unobserve(g.target); }
    }, { threshold: 0.1 });
    h2ler.forEach(h => gozcu.observe(h));
  })();

  // 2) Telefon/tablet menüsü: tam ekran mavi panel; Esc kapatır, odak panelde kalır, arka plan kaymaz
  (function mobilMenu() {
    const acDugme = document.querySelector('.menu-ac');
    const panel = document.getElementById('mobil-menu');
    if (!acDugme || !panel) return;
    const kapatDugme = panel.querySelector('.menu-kapat');
    const odaklanabilir = () => hepsi('a[href], button', panel);

    function ac() {
      panel.classList.add('acik');
      acDugme.setAttribute('aria-expanded', 'true');
      document.documentElement.classList.add('menu-acik');
      kapatDugme.focus();
    }
    function kapat(odakGeri) {
      if (!panel.classList.contains('acik')) return;
      panel.classList.remove('acik');
      acDugme.setAttribute('aria-expanded', 'false');
      document.documentElement.classList.remove('menu-acik');
      if (odakGeri) acDugme.focus();
    }
    acDugme.addEventListener('click', ac);
    acDugme.addEventListener('touchstart', () => {}, { passive: true }); // iOS Safari :active'i (basınca dolar) ancak böyle uygular
    kapatDugme.addEventListener('click', () => kapat(true));
    panel.addEventListener('click', (e) => { if (e.target.closest('a')) kapat(false); }); // bağlantıya tıklanınca panel kapanır
    document.addEventListener('keydown', (e) => {
      if (!panel.classList.contains('acik')) return;
      if (e.key === 'Escape') { kapat(true); return; }
      if (e.key !== 'Tab') return;
      // Odak tuzağı: sondan başa, baştan sona döner
      const ogeler = odaklanabilir();
      const ilk = ogeler[0], son = ogeler[ogeler.length - 1];
      if (e.shiftKey && document.activeElement === ilk) { e.preventDefault(); son.focus(); }
      else if (!e.shiftKey && document.activeElement === son) { e.preventDefault(); ilk.focus(); }
    });
    // Ekran genişleyip masaüstü menüsü görünürse paneli kapat
    window.matchMedia('(min-width: 1024px)').addEventListener('change', (m) => { if (m.matches) kapat(false); });
  })();

  // 3) Ana sayfa hero "Ne için?": seçim başlıktaki kelimeyi, fotoğrafı, künyeyi, "Teklif iste" bağlantısındaki etkinlik türünü
  // değiştirir; satır içi teklif formunun "Ne için" seçimini de aynı türe getirir (3b). Fotoğraf düğmesine gelinince / odaklanınca indirilmeye başlar; çözülünce (en çok 1,5 sn beklenir) yumuşak saydamlık
  // geçişiyle gelir (CSS .hero-sahne img). Hareket azaltmada geçiş CSS'te kapalı.
  (function heroSecici() {
    const hero = document.querySelector('[data-hero]');
    if (!hero) return;
    const dugmeler = hepsi('[data-hero-sec]', hero);
    const fotolar = hepsi('.hero-sahne img', hero);
    const bul = (s) => hero.querySelector(s);
    let istenen = '';

    function indir(f) {
      if (f.dataset.src && !f.getAttribute('src')) f.src = f.dataset.src;
      return f.decode ? f.decode().catch(() => {}) : Promise.resolve();
    }
    function uygula(d, foto) {
      const { ad, yer, yil, tur, heroSec } = d.dataset;
      const kelime = d.textContent.trim();
      fotolar.forEach((f) => f.classList.toggle('aktif', f === foto));
      bul('[data-hero-kelime]').textContent = kelime;
      bul('[data-hero-ad]').textContent = ad;
      bul('[data-hero-ek]').textContent = [yer, yil].filter(Boolean).map((x) => ' · ' + x).join('');
      bul('[data-hero-teklif]').href = '/teklif?etkinlik_turu=' + encodeURIComponent(tur);
      bul('[data-hero-duyuru]').textContent = kelime + ' için truss kiralıyoruz. Fotoğraf: ' + [ad, yer, yil].filter(Boolean).join(', ') + '.';
      hero.dataset.secili = heroSec;
    }
    dugmeler.forEach((d) => {
      const foto = fotolar.find((f) => f.dataset.sahne === d.dataset.heroSec);
      if (!foto) return;
      d.addEventListener('pointerenter', () => indir(foto), { passive: true });
      d.addEventListener('focus', () => indir(foto));
      d.addEventListener('click', () => {
        istenen = d.dataset.heroSec;
        dugmeler.forEach((x) => x.setAttribute('aria-pressed', String(x === d))); // basılı hâl beklemeden
        // Satır içi teklif formu: fotoğrafı beklemeden seçilir
        const turSecimi = bul('[data-htf-tur]');
        if (turSecimi) turSecimi.value = d.dataset.tur;
        Promise.race([indir(foto), new Promise((r) => setTimeout(r, 1500))])
          .then(() => { if (istenen === d.dataset.heroSec) uygula(d, foto); }); // arada başka seçim yapıldıysa eskisi uygulanmaz
      });
    });
  })();

  // 3a) Ana sayfa hero "Teklif iste": düğme yerinde sağa doğru uzayıp tek satırlık forma döner [Ne için] [Ne zaman] [Hangi şehir] [Devam];
  // ≤768 px'te aşağı doğru açılır, alanlar alt alta. Form GET /teklif'tir (etkinlik_turu, tarih, sehir): teklif sayfası önceden dolar.
  // JS yoksa form gizli kalır, düğme /teklif bağlantısıdır. Genişlik / yükseklik hedefleri (--fw, --fh) açılırken ölçülür; hareket CSS'te
  // (site.css .hero-teklif: clip-path silmesi + sıralı belirme). Esc ya da X kapatır, odak düğmeye döner. Boş tarih / şehir adrese yazılmaz.
  (function heroTeklif() {
    const kap = document.querySelector('[data-hero-teklif-kap]');
    if (!kap) return;
    const tetik = kap.querySelector('[data-hero-teklif]');
    const form = kap.querySelector('[data-hero-form]');
    const eylem = kap.parentElement;
    if (!tetik || !form || !eylem) return;
    const kapat = form.querySelector('[data-htf-kapat]');
    const ilkAlan = form.querySelector('select, input');
    const tarih = form.querySelector('input[type="date"]');
    const sehir = form.querySelector('input[name="sehir"]');
    const dar = window.matchMedia('(max-width: 768px)');
    let acik = false;

    tetik.setAttribute('role', 'button');
    tetik.setAttribute('aria-expanded', 'false');
    tetik.setAttribute('aria-controls', form.id);

    // Kapalı düğmenin genişliği (uzama buradan başlar), açık genişlik ve yükseklik
    function olc() {
      kap.style.setProperty('--kw', Math.ceil(tetik.getBoundingClientRect().width) + 'px');
      // Açık genişlik: hero içeriğinin genişliği (en çok 960); sağdaki künye sütununun üstüne taşabilir, altında telefon satırı kalır
      const ic = kap.closest('.hero-ic') || eylem, st = getComputedStyle(ic);
      const en = Math.min(960, Math.floor(ic.clientWidth - (parseFloat(st.paddingLeft) || 0) - (parseFloat(st.paddingRight) || 0)));
      kap.style.setProperty('--fw', (dar.matches ? Math.min(en, 480) : en) + 'px');
      kap.style.setProperty('--fh', form.scrollHeight + 'px');
    }
    function ac() {
      if (acik) return;
      acik = true;
      olc();
      void kap.offsetWidth; // ölçülen px genişlik işlensin: geçiş "auto"dan değil düğmenin kendi genişliğinden başlar
      eylem.classList.add('satir-acik');
      kap.classList.add('acik');
      tetik.setAttribute('aria-expanded', 'true');
      // Telefonda form ekranda görünsün (alta yaslı hero uzar)
      if (dar.matches && kap.scrollIntoView) setTimeout(() => kap.scrollIntoView({ block: 'nearest', behavior: azHareket ? 'auto' : 'smooth' }), 80);
      // Odak ilk alana: alan görünür olunca (visibility geçişi) taşınır
      setTimeout(() => { if (acik && ilkAlan) ilkAlan.focus({ preventScroll: true }); }, azHareket ? 0 : 60);
    }
    function kapa(odak) {
      if (!acik) return;
      acik = false;
      eylem.classList.remove('satir-acik');
      kap.classList.remove('acik');
      tetik.setAttribute('aria-expanded', 'false');
      if (odak) tetik.focus({ preventScroll: true });
    }

    tetik.addEventListener('click', (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // yeni sekmede açma bozulmasın
      e.preventDefault();
      ac();
    });
    tetik.addEventListener('keydown', (e) => { if (e.key === ' ') { e.preventDefault(); ac(); } }); // role="button": boşluk da açar
    kapat.addEventListener('click', () => kapa(true));
    document.addEventListener('keydown', (e) => { if (acik && e.key === 'Escape') { e.preventDefault(); kapa(true); } });
    window.addEventListener('resize', () => { if (acik) olc(); });

    // Boş tarih / şehir adreste görünmesin (sunucu zaten yok sayardı): gönderirken devre dışı, sayfaya dönülünce geri açılır
    form.addEventListener('submit', () => {
      [tarih, sehir].forEach((a) => { if (a && !a.value.trim()) a.disabled = true; });
    });
    window.addEventListener('pageshow', () => { [tarih, sehir].forEach((a) => { if (a) a.disabled = false; }); });

    // Tarih alanı: odakta değilken yerel yazının (gg.aa.yyyy) yerine "Ne zaman?" / "15 Mayıs 2027" (CSS .ozel; desteklemeyen tarayıcıda yerel alan kalır)
    const tarihKap = tarih && tarih.closest('[data-htf-tarih-kap]');
    const tarihYazi = tarihKap && tarihKap.querySelector('.htf-tarih-yazi');
    if (tarihYazi && window.CSS && CSS.supports && CSS.supports('selector(::-webkit-datetime-edit)')) {
      const uzun = (v) => {
        const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + 'T00:00:00Z') : null;
        return d && !isNaN(d) ? d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';
      };
      const guncelle = () => {
        const m = uzun(tarih.value);
        tarihYazi.textContent = m || 'Ne zaman?';
        tarihYazi.classList.toggle('bos', !m);
      };
      tarihKap.classList.add('ozel');
      ['input', 'change', 'blur'].forEach((o) => tarih.addEventListener(o, guncelle));
      window.addEventListener('pageshow', guncelle);
      tarih.addEventListener('click', function () {
        if (window.matchMedia('(pointer: fine)').matches && this.showPicker) { try { this.showPicker(); } catch (_) { /* desteklenmiyor */ } }
      });
      guncelle();
    }
  })();

  // 3b) Mobil "Ara / Teklif iste" çubuğu: ana sayfada (body.hero-formlu) çubuk CSS'te baştan gizlidir; hero'daki çağrı (Teklif iste +
  // telefon) ekrandan çıkınca html'e .cubuk-acik eklenir ve çubuk belirir (aynı çağrıyı yinelemesin). Diğer sayfalarda gözcü
  // kurulmaz, çubuk hep görünür. IntersectionObserver yoksa çubuk hemen açılır. Geçiş CSS'te (hareket azaltmada geçişsiz).
  (function heroCagriGozcusu() {
    const cagri = document.querySelector('.hero-eylem');
    if (!cagri || !document.body.classList.contains('hero-formlu')) return;
    const kok = document.documentElement;
    if (!('IntersectionObserver' in window)) { kok.classList.add('cubuk-acik'); return; }
    const gorunen = new Set();
    const gozcu = new IntersectionObserver((girdiler) => {
      for (const g of girdiler) { if (g.isIntersecting) gorunen.add(g.target); else gorunen.delete(g.target); }
      kok.classList.toggle('cubuk-acik', !gorunen.size);
    });
    gozcu.observe(cagri);
  })();

  // 5) Son kurulumlar şeridi: kendiliğinden akan sonsuz şerit. Ray, kartların önüne ve arkasına eklenen birer kopyayla
  // transform ile kayar; bir tur dolunca konum bir tur geri sarılır, göz fark etmez. Üstüne gelince akış durur; fareyle /
  // parmakla sürüklenir, bırakınca kayarak yavaşlar; şerit odaktayken ← → bir kart ilerletir; yatay tekerlek çalışır.
  // Ok düğmesi yok: başlık satırındaki ince ilerleme izi + "01 / 08" sayacı nerede olunduğunu gösterir, ize tıklamak o karta götürür.
  // Faresi olan cihazda üstüne gelinen (ya da klavyeyle odaklanılan) kart büyür, diğerleri küçülüp solar (CSS: ray.secili,
  // li.one). Yalnız .kart'ın transform ve opacity'si değişir; li'lerin yeri ve ölçüleri, dolayısıyla ölçümler hiç değişmez.
  // Başa sarmada sınıf, farenin altına gelen kopyaya geçişsiz taşınır (nabız olmasın).
  (function serit() {
    const kap = document.querySelector('.serit');
    const ray = kap && kap.querySelector('.serit-ray');
    if (!ray) return;
    const asil = Array.from(ray.children);
    const n = asil.length;
    if (n < 2) return;

    // Kopyalar ekran okuyucudan ve klavyeden gizli
    function kopya() {
      const parca = document.createDocumentFragment();
      asil.forEach((li) => {
        const k = li.cloneNode(true);
        k.setAttribute('aria-hidden', 'true');
        k.querySelectorAll('a').forEach(a => { a.tabIndex = -1; });
        k.querySelectorAll('img').forEach(im => { im.loading = 'lazy'; });
        parca.appendChild(k);
      });
      return parca;
    }
    ray.insertBefore(kopya(), ray.firstChild);
    ray.appendChild(kopya());
    const kartlar = Array.from(ray.children);
    const fare = window.matchMedia('(hover: hover) and (pointer: fine)');
    const oto = azHareket ? 0 : Number(kap.dataset.oto || 0);

    // Ray içindeki konum (transform'dan bağımsız, kesirli piksel)
    const rayKonum = () => ray.getBoundingClientRect().left;
    const sol = (el) => el.getBoundingClientRect().left - rayKonum();

    let tur = 0;       // bir tam turun genişliği (durağan hâlde ölçülür)
    let adim = 0;      // bir kartın kapladığı yer (kart + boşluk)
    let kapW = 0;
    let pencere = 0;   // durağan hâlde x, [pencere, pencere + tur) aralığında tutulur: görünenin ortası asıl kartlar
    let x0 = 0;        // ilk asıl kartın başlık hizasında olduğu konum (sayaç ve ize tıklama bundan sayar)
    let olcBekle = false;
    function olc() {
      tur = sol(kartlar[2 * n]) - sol(kartlar[n]);
      adim = sol(kartlar[n + 1]) - sol(kartlar[n]);
      kapW = kap.clientWidth;
      pencere = tur - kapW / 2;
      olcBekle = false;
    }
    olc();
    // Başlangıç: ilk asıl kart başlıkla aynı hizada
    const bas = kap.closest('section').querySelector('.bolum-bas');
    const ilkX = () => sol(kartlar[n]) - (bas ? bas.getBoundingClientRect().left - kap.getBoundingClientRect().left : 0);
    const sar = (v) => pencere + ((((v - pencere) % tur) + tur) % tur); // konumu [pencere, pencere + tur) aralığına sarar
    let x = ilkX();
    // offsetLeft transform'dan etkilenmez (kartlar kayarken de doğru); ray dolgusu JS'te 0
    const x0Bul = () => { x0 = kartlar[n].offsetLeft - kartlar[0].offsetLeft - (bas ? bas.getBoundingClientRect().left - kap.getBoundingClientRect().left : 0); };
    x0Bul();
    // Yalnız genişlik değişince yeniden ölç: iOS Safari dikey kaydırırken adres çubuğu küçülüp büyüdükçe resize gönderir
    // (yükseklik değişir); her seferinde yeniden kurulan şerit yana sıçrıyordu.
    let sonGen = kap.clientWidth;
    window.addEventListener('resize', () => { const g = kap.clientWidth; if (g !== sonGen) { sonGen = g; olcBekle = true; } });

    let hiz = 0;          // bırakıldıktan sonraki savrulma hızı (piksel/sn)
    let kalan = 0;        // oklarla / odakla istenen, henüz gidilmemiş yol
    let tutuluyor = false, suruklenen = 0, ustunde = false, odakta = false, odakKart = null, ustKart = null;
    let sonTekerlek = -1e9;
    let gorunur = false, rafId = 0;
    let son = performance.now();

    // Öne çıkan kart
    let acik = null, sonIsabet = -1e9;
    function ac(li) {
      if (li === acik) return;
      if (acik) acik.classList.remove('one');
      if (li) li.classList.add('one');
      ray.classList.toggle('secili', !!li);
      acik = li;
    }
    // Başa sarma: ray k tur kaydı, farenin altına açık kartın kopyası geldi. Sınıfı ona geçişsiz taşı.
    function tasi(k) {
      const yeni = kartlar[kartlar.indexOf(acik) - k * n];
      if (!yeni) { ac(null); return; }
      const eski = acik;
      const a = eski.firstElementChild, b = yeni.firstElementChild;
      a.style.transition = b.style.transition = 'none';
      eski.classList.remove('one'); yeni.classList.add('one'); acik = yeni;
      if (ustKart === eski) ustKart = yeni;
      void ray.offsetWidth;
      a.style.transition = b.style.transition = '';
    }

    // Öne çıkacak kart: pointer olaylarıyla izlenen farenin altındaki kart (elementFromPoint yok) ya da klavye odağındaki.
    // Fare iki kart arasındaki boşluktaysa son kart kısa süre korunur: komşuya geçerken şerit bir an normale dönüp titremesin.
    function hedefKart(simdi) {
      if (!fare.matches || (tutuluyor && suruklenen > 6) || hiz || simdi - sonTekerlek < 300) return null;
      if (ustunde) {
        if (ustKart) { sonIsabet = simdi; return ustKart; }
        if (acik && acik !== odakKart && simdi - sonIsabet < 220) return acik;
      }
      return odakKart;
    }

    // Kendiliğinden akış: tarayıcının compositor'ında çalışan sonsuz bir Web Animation. Ana iş parçacığı meşgulken
    // (hero fotoğraf geçişi, görsel çözme, rakam rulosu) bile akış takılmaz; JS her karede transform yazmaz.
    // Etkileşim (üstüne gelme, sürükleme, ok, tekerlek, odak) başlayınca animasyon durdurulur ve konum JS'e geçer;
    // etkileşim bitince kaldığı yerden yeniden oynar. Animasyon yoksa (eski tarayıcı) eski yol: JS her karede kaydırır.
    // Ray değil, her kart ayrı ayrı (aynı animasyon, aynı başlangıç zamanı) kayar: ray binlerce piksel genişliğinde tek bir
    // katman olurdu; iOS Safari onu karolar hâlinde çizerken yetişemiyor, kayarken titriyordu. Kart başına küçük katman sorunsuz.
    let akisAnim = null, akisSure = 0;
    function grup(animler) {
      return {
        get playState() { return animler[0].playState; },
        get currentTime() { return animler[0].currentTime; },
        set currentTime(t) { animler.forEach(a => { a.currentTime = t; }); },
        // Hepsi aynı başlangıç zamanıyla oynar: kartlar arasında bir kare bile kayma olmaz
        play() { const t = Number(animler[0].currentTime) || 0; const bas = document.timeline.currentTime - t; animler.forEach(a => { a.startTime = bas; }); },
        pause() { animler.forEach(a => a.pause()); },
        cancel() { animler.forEach(a => a.cancel()); },
      };
    }
    function akisKur() {
      if (akisAnim) { akisAnim.cancel(); akisAnim = null; }
      if (!oto || !tur || typeof ray.animate !== 'function' || !document.timeline) return;
      akisSure = tur / oto * 1000;
      const kf = [{ transform: 'translate3d(' + (-pencere) + 'px,0,0)' }, { transform: 'translate3d(' + (-(pencere + tur)) + 'px,0,0)' }];
      akisAnim = grup(kartlar.map(li => li.animate(kf, { duration: akisSure, iterations: Infinity })));
      akisAnim.pause();
      akisAnim.currentTime = (x - pencere) / tur * akisSure;
      ray.style.transform = '';
    }
    const akisX = () => pencere + ((Number(akisAnim.currentTime) || 0) % akisSure) / akisSure * tur;
    // Kullanıcı x'i doğrudan değiştirmeden önce: akış oynuyorsa konumu ondan al ve durdur
    function akisDurdur() { if (akisAnim && akisAnim.playState === 'running') { x = akisX(); akisAnim.pause(); } }

    const calisabilir = () => gorunur && !document.hidden;
    function baslat() {
      if (rafId || !calisabilir()) return;
      son = performance.now();
      rafId = requestAnimationFrame(kare);
    }
    function durdur() {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      if (akisAnim && akisAnim.playState === 'running') { x = akisX(); akisAnim.pause(); }
    }

    function kare(simdi) {
      rafId = 0;
      if (!calisabilir()) { durdur(); return; }
      const dt = Math.min(0.05, (simdi - son) / 1000);
      son = simdi;
      if (!document.documentElement.classList.contains('tema-anlik')) {
        // WebKit (iOS Safari) betik çalıştığında yerleşimi henüz bitirmemiş olabiliyor: ilk ölçüm 0 çıkarsa burada yeniden ölç
        if (olcBekle || !tur) {
          akisDurdur(); // akış oynuyorsa x eskidir: önce gerçek konumu animasyondan al
          const ilk = !tur, oran = tur ? (x - pencere) / tur : 0;
          olc();
          if (tur) { x = ilk ? sar(ilkX()) : pencere + oran * tur; x0Bul(); akisKur(); }
        }
        ac(hedefKart(simdi));
        siraYaz();
        const serbest = !((tutuluyor && !yonBekle) || ustunde || odakta || kalan || hiz);
        if (akisAnim && serbest) {
          if (akisAnim.playState !== 'running') { akisAnim.currentTime = (x - pencere) / tur * akisSure; akisAnim.play(); }
        } else {
          if (akisAnim && akisAnim.playState === 'running') { x = akisX(); akisAnim.pause(); }
          if (!tutuluyor) {
            const git = kalan * Math.min(1, dt * 7);
            kalan -= git;
            if (Math.abs(kalan) < 0.5) kalan = 0;
            const akis = (!serbest || akisAnim) ? 0 : oto;
            x += git + hiz * dt + akis * dt;
            hiz *= Math.pow(0.04, dt);
            if (Math.abs(hiz) < 4) hiz = 0;
          }
          if (tur) {
            const sarilmis = pencere + ((((x - pencere) % tur) + tur) % tur);
            const k = Math.round((x - sarilmis) / tur);
            x = sarilmis;
            if (k && acik && acik !== odakKart) tasi(k);
          }
          if (akisAnim) akisAnim.currentTime = (x - pencere) / tur * akisSure;
          else ray.style.transform = 'translate3d(' + (-x).toFixed(2) + 'px,0,0)';
        }
      }
      rafId = requestAnimationFrame(kare);
    }
    if (tur) { const sarilmis = pencere + ((((x - pencere) % tur) + tur) % tur); x = sarilmis; }
    ray.style.transform = 'translate3d(' + (-x).toFixed(2) + 'px,0,0)';
    akisKur();
    if ('IntersectionObserver' in window) {
      new IntersectionObserver((g) => {
        gorunur = g[g.length - 1].isIntersecting;
        if (calisabilir()) baslat(); else durdur();
      }).observe(kap);
    } else {
      gorunur = true;
      baslat();
    }
    document.addEventListener('visibilitychange', () => {
      if (calisabilir()) baslat(); else durdur();
    });

    // Sürükleme (fare ve parmak). 6 pikselden fazla sürüklendiyse karta tıklama sayılmaz ve büyüme kapanır.
    // Dokunmatikte parmak şeridin üstündeyken sayfa dikey kaydırılabilir: yön belli olana dek (ilk 8 px) şerit kıpırdamaz;
    // hareket dikeyse sürükleme hiç başlamaz, akış kaldığı yerden sürer.
    let basX = 0, basY = 0, sonPX = 0, sonPT = 0, yonBekle = false;
    kap.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      tutuluyor = true; suruklenen = 0; hiz = 0; kalan = 0;
      yonBekle = e.pointerType !== 'mouse';
      if (!yonBekle) akisDurdur();
      basX = sonPX = e.clientX; basY = e.clientY; sonPT = performance.now();
    });
    window.addEventListener('pointermove', (e) => {
      if (!tutuluyor) return;
      if (yonBekle) {
        const dx = Math.abs(e.clientX - basX), dy = Math.abs(e.clientY - basY);
        if (dx < 8 && dy < 8) return;
        if (dy >= dx) { tutuluyor = false; yonBekle = false; return; } // dikey kaydırma: şeride dokunma
        yonBekle = false; akisDurdur(); sonPX = e.clientX; sonPT = performance.now();
      }
      suruklenen = Math.max(suruklenen, Math.abs(e.clientX - basX));
      if (suruklenen > 6) kap.classList.add('tutuluyor');
      x -= e.clientX - sonPX;
      const t = performance.now();
      if (t > sonPT) hiz = hiz * 0.6 + (-(e.clientX - sonPX) / ((t - sonPT) / 1000)) * 0.4;
      sonPX = e.clientX; sonPT = t;
    });
    function birak() {
      if (!tutuluyor) return;
      if (yonBekle) { tutuluyor = false; yonBekle = false; return; } // yalnız dokunup bıraktı
      tutuluyor = false;
      kap.classList.remove('tutuluyor');
      if (suruklenen <= 6 || performance.now() - sonPT > 120) hiz = 0; // tıklama ya da durup bırakma: savrulma yok
      hiz = Math.max(-3500, Math.min(3500, hiz));
    }
    window.addEventListener('pointerup', birak);
    window.addEventListener('pointercancel', birak);
    kap.addEventListener('click', (e) => { if (suruklenen > 6) { e.preventDefault(); e.stopPropagation(); } }, true);
    kap.addEventListener('dragstart', (e) => e.preventDefault());

    // Yatay tekerlek / dokunmatik yüzey (pasif: dikey kaydırmayı bloklamaz; overscroll-behavior-x geri/ileri jestini tutar)
    kap.style.overscrollBehaviorX = 'contain';
    kap.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      akisDurdur(); x += e.deltaX; hiz = 0; kalan = 0;
      sonTekerlek = performance.now();
    }, { passive: true });

    ray.addEventListener('pointerover', (e) => {
      if (e.pointerType !== 'mouse') return;
      const li = e.target.closest('.serit-ray > li');
      if (li) { ustKart = li; sonIsabet = performance.now(); }
    });
    ray.addEventListener('pointerout', (e) => {
      if (e.pointerType !== 'mouse') return;
      const li = e.target.closest('.serit-ray > li');
      if (li && li === ustKart && (!e.relatedTarget || !li.contains(e.relatedTarget))) ustKart = null;
    });
    kap.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') ustunde = true; });
    kap.addEventListener('pointerleave', () => { ustunde = false; ustKart = null; });

    // İlerleme izi + "01 / 08" sayacı (başlık satırında). Sıra: başlık hizasındaki asıl kart. Yalnız sıra değişince yazılır.
    const iz = document.querySelector('[data-serit-iz]');
    const izDolu = iz && iz.querySelector('.serit-iz-dolu');
    const sayac = document.querySelector('[data-serit-sayac]');
    const iki = (v) => String(v).padStart(2, '0');
    let sira = -1;
    const anlikX = () => (akisAnim && akisAnim.playState === 'running' ? akisX() : x);
    const siraBul = (v) => ((Math.round((v - x0) / adim) % n) + n) % n;
    function siraYaz() {
      if (!adim) return;
      const s = siraBul(anlikX() + kalan);
      if (s === sira) return;
      sira = s;
      if (izDolu) izDolu.style.setProperty('--oran', ((s + 1) / n).toFixed(4));
      if (sayac) sayac.textContent = iki(s + 1) + ' / ' + iki(n);
    }
    // d kart ileri / geri: hedef, kart başlık hizasına oturacak biçimde yuvarlanır
    function kartGit(d) {
      if (!adim) return; // ölçüm henüz yok (adim 0): bölme NaN üretmesin
      akisDurdur(); hiz = 0;
      const hedef = x0 + (Math.round((x + kalan - x0) / adim) + d) * adim;
      kalan = hedef - x;
      if (azHareket) { x += kalan; kalan = 0; } // hareket azaltma: kayma animasyonu yok, doğrudan yerine geçer (kaydırma behavior: 'auto' karşılığı)
    }
    // İze tıklayınca o konuma kayar (sonsuz şerit: en kısa yoldan)
    if (iz) iz.addEventListener('click', (e) => {
      const r = iz.getBoundingClientRect();
      if (!r.width || !adim) return; // gizli ya da ölçülmemiş iz: NaN olmasın
      const t = Math.min(n - 1, Math.max(0, Math.floor((e.clientX - r.left) / r.width * n)));
      let d = (((t - siraBul(anlikX() + kalan)) % n) + n) % n;
      if (d > n / 2) d -= n;
      kartGit(d);
    });

    // Klavye: şerit odaklanabilir (tabindex=0), ← → bir kart kaydırır. Tarayıcı kabı kaydırmasın; odaklanılan kartı biz
    // ortaya getiririz (asıl kartlar hep görünenin ortasında). Odak şeritteyken akış durur.
    kap.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      kartGit(e.key === 'ArrowRight' ? 1 : -1);
    });
    kap.addEventListener('focusin', (e) => {
      kap.scrollLeft = 0;
      odakta = true;
      const li = e.target.closest('.serit-ray > li');
      if (!li) return;
      let klavye = true;
      try { klavye = e.target.matches(':focus-visible'); } catch (_) { /* eski tarayıcı: klavye say */ }
      odakKart = klavye ? li : null;
      const k = li.getBoundingClientRect(), c = kap.getBoundingClientRect();
      hiz = 0; kalan = (k.left + k.width / 2) - (c.left + c.width / 2);
      if (azHareket) { x += kalan; kalan = 0; }
    });
    kap.addEventListener('focusout', (e) => { odakKart = null; if (!kap.contains(e.relatedTarget)) odakta = false; });
  })();

  // 8) "Çalıştığımız işlerden" listesi: masaüstünde adın üstüne gelince imleci izleyen fotoğraf önizlemesi
  (function musteriOnizleme() {
    const liste = document.querySelector('.musteriler');
    if (!liste || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    const resim = document.createElement('img');
    resim.className = 'onizleme';
    resim.alt = '';
    resim.setAttribute('aria-hidden', 'true');
    document.body.appendChild(resim);
    const G = 280, Y = 210, PAY = 20;
    liste.addEventListener('pointerover', (e) => {
      const a = e.target.closest('a[data-onizleme]');
      if (!a) return;
      if (resim.getAttribute('src') !== a.dataset.onizleme) resim.src = a.dataset.onizleme; // yalnız üstüne gelince yüklenir
      resim.classList.add('gorunur');
    });
    liste.addEventListener('pointerout', (e) => {
      const a = e.target.closest('a[data-onizleme]');
      if (a && !a.contains(e.relatedTarget)) resim.classList.remove('gorunur');
    });
    liste.addEventListener('pointermove', (e) => {
      // Ekranın dışına taşmasın: sağda/altta yer yoksa imlecin öbür yanına geç
      const x = e.clientX + PAY + G > innerWidth ? e.clientX - PAY - G : e.clientX + PAY;
      const y = e.clientY + PAY + Y > innerHeight ? e.clientY - PAY - Y : e.clientY + PAY;
      resim.style.transform = 'translate(' + x + 'px,' + y + 'px)';
    });
  })();

  // 9) Çalışmalar süzgeci: şehir ya da yıl seçilince form kendiliğinden gönderilir; Ara'da Enter gönderir. Bu yüzden JS varken
  // "Filtrele" düğmesi görünmez (form.oto → CSS). JS yoksa düğme görünür ve form olağan biçimde gönderilir.
  (function suzgec() {
    const form = document.querySelector('[data-suzgec]');
    if (!form) return;
    form.classList.add('oto');
    // requestSubmit: "submit" olayını da üretir; js/calismalar-yerinde.js onu yakalayıp sayfayı yenilemeden günceller (yakalamazsa olağan gönderim)
    const gonder = () => (form.requestSubmit ? form.requestSubmit() : form.submit());
    hepsi('select', form).forEach(s => s.addEventListener('change', gonder));
    // İl: görünen yazı seçimle birlikte değişir; geri tuşuyla önbellekten dönülünce form ve yazı ekrandaki sonuçlara döner
    const il = form.querySelector('#s-sehir'), deger = form.querySelector('.ks-deger');
    if (il && deger) {
      il.addEventListener('change', () => { deger.textContent = il.options[il.selectedIndex].text; });
      // bfcache dönüşünde form varsayılana (yerinde güncellemeyle senkronlanan seçili ile) döner; görünen yazı da ona uyar
      window.addEventListener('pageshow', (e) => { if (e.persisted) { form.reset(); deger.textContent = il.options[il.selectedIndex].text; } });
    }
    const ara = form.querySelector('input[type="search"]');
    if (ara) {
      ara.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        gonder();
      });
      // × ile boşaltınca ("search" olayı) süzgeç kalkar: Filtrele gizli olduğundan form kendiliğinden gitmeli
      ara.addEventListener('search', () => { if (ara.value === '' && ara.defaultValue !== '') gonder(); });
    }
  })();

  // 9a) Çalışmalar filtresini aç / kapat (views/calismalar.ejs [data-suzgec-dugme]; calismalar.css .ks-sar): html.suzgec-kapali sınıfı
  // (erken.js kayıtlı seçimi 'kt-suzgec' = 'kapali' çizimden önce uygular). Animasyon CSS'te (ızgara 0fr↔1fr + clip-path perde);
  // burada sınıf, aria-expanded, yazı, kayıt ve inert (kapalı gövde odaklanamaz, okunmaz). Düğme yerinde güncellemede (calismalar-yerinde.js)
  // yerinde kalır; durum sınıftan okunur. JS yoksa düğme görünmez, filtre açık.
  (function suzgecAcKapa() {
    const dugme = document.querySelector('[data-suzgec-dugme]');
    const sar = document.querySelector('[data-suzgec-sar]');
    if (!dugme || !sar) return;
    const H = document.documentElement.classList;
    const yazi = dugme.querySelector('[data-suzgec-dugme-yazi]');
    const durum = () => {
      const kapali = H.contains('suzgec-kapali');
      dugme.setAttribute('aria-expanded', String(!kapali));
      if (yazi) yazi.textContent = kapali ? 'Filtreyi göster' : 'Filtreyi gizle';
      if (kapali) sar.setAttribute('inert', ''); else sar.removeAttribute('inert');
    };
    durum();
    dugme.addEventListener('click', () => {
      const kapali = H.toggle('suzgec-kapali');
      try { localStorage.setItem('kt-suzgec', kapali ? 'kapali' : 'acik'); } catch (e) { /* kayıt yoksa yalnız bu sayfa */ }
      durum();
    });
  })();

  // 9b) Süzgeç şeritleri (tür ve yıl; views/calismalar.ejs [data-ks-serit], calismalar.css .ks-serit): taşınca tek satırda yatay kayar.
  // Oklar (aria-label'lı düğmeler; uçta aria-disabled), kayacak içerik olan kenarda solma (sol-var / sag-var → mask-image),
  // dikey teker yatay kaydırmaya çevrilir (yalnız şerit kayabiliyor ve o yönde uçta değilken; yoksa sayfa kayar), masaüstünde fareyle
  // sürükleme (sürüklemeden sonra tıklama yutulur), bırakınca en yakın öğeye oturur. Dokunmatikte tarayıcının kendi kaydırması.
  // Yıl şeridi rtl kapta (ilk boyamada en yeni yıl sağda); konum hesabı yönden bağımsız. Seçili öğe görünür alana getirilir.
  (function seritler() {
    hepsi('[data-ks-serit]').forEach((serit) => {
      const kap = serit.querySelector('[data-ks-serit-kap]');
      if (!kap) return;
      const oklar = hepsi('[data-ks-serit-ok]', serit);
      const rtl = getComputedStyle(kap).direction === 'rtl';
      const ogeler = () => hepsi('li', kap);
      const davranis = azHareket ? 'auto' : 'smooth';
      // sol / sag: o yönde kalan kaydırma (px); rtl'de scrollLeft 0 (sağ uç) ile -enCok arasında
      const konum = () => {
        const enCok = Math.max(0, kap.scrollWidth - kap.clientWidth);
        const x = rtl ? enCok + kap.scrollLeft : kap.scrollLeft;
        return { sol: Math.max(0, x), sag: Math.max(0, enCok - x), enCok };
      };
      let kare = 0;
      const guncelle = () => {
        kare = 0;
        // Öngörülmeyen taşma (sunucu "kayar" demediği hâlde): ok yerini aç. Ok yeri şeridi daraltır; yalnız ona bağlı taşma sayılmaz.
        const oklarGen = () => oklar.reduce((t, ok) => t + ok.offsetWidth, 0);
        const yedek = serit.classList.contains('tasiyor') ? oklarGen() : 0;
        serit.classList.toggle('tasiyor', kap.scrollWidth - kap.clientWidth - yedek > 1);
        const { sol, sag, enCok } = konum();
        const tasar = enCok > 1;
        serit.classList.toggle('sol-var', tasar && sol > 1);
        serit.classList.toggle('sag-var', tasar && sag > 1);
        oklar.forEach((ok) => {
          const kapali = !tasar || (+ok.dataset.ksSeritOk < 0 ? sol <= 1 : sag <= 1);
          ok.setAttribute('aria-disabled', String(kapali));
        });
      };
      const iste = () => { if (!kare) kare = requestAnimationFrame(guncelle); };
      kap.addEventListener('scroll', iste, { passive: true });
      if ('ResizeObserver' in window) {
        const gozcu = new ResizeObserver(iste);
        gozcu.observe(kap);
        if (kap.firstElementChild) gozcu.observe(kap.firstElementChild); // yazı tipi yüklenince kelime genişliği değişir
      } else window.addEventListener('resize', iste);

      // Serbest kaydırma (teker / sürükleme): yaslama kapalı; bitince en yakın öğe kenarına (ya da uca) oturur
      let serbestSure = 0;
      const yerlestir = () => {
        const k = kap.getBoundingClientRect(), { sol, sag } = konum();
        let fark = sol <= sag ? -sol : sag; // uçlar da aday
        for (const li of ogeler()) {
          const r = li.getBoundingClientRect();
          const d = rtl ? r.right - k.right : r.left - k.left;
          if (Math.abs(d) < Math.abs(fark)) fark = d;
        }
        if (Math.abs(fark) > 0.5) kap.scrollBy({ left: fark, behavior: davranis });
        clearTimeout(serbestSure);
        serbestSure = setTimeout(() => serit.classList.remove('serbest'), azHareket ? 0 : 450);
      };
      const serbest = () => { clearTimeout(serbestSure); serit.classList.add('serbest'); };

      // Oklar: bir sayfa (görünür genişlik eksi bir öğe) kaydırır
      oklar.forEach((ok) => ok.addEventListener('click', () => {
        if (ok.getAttribute('aria-disabled') === 'true') return;
        const ilk = ogeler()[0];
        const oge = ilk ? ilk.getBoundingClientRect().width : 0;
        const adim = Math.max(oge, kap.clientWidth - oge);
        kap.scrollBy({ left: +ok.dataset.ksSeritOk * adim, behavior: davranis });
      }));

      // Teker: dikey hareket şerit üstünde yatay kaydırma olur; şerit kaymıyorsa ya da o yönde uçtaysa sayfa kayar
      let tekerSure = 0;
      kap.addEventListener('wheel', (e) => {
        if (e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return; // yatay teker / dokunmatik yüzey: tarayıcının kendisi
        const { sol, sag, enCok } = konum();
        if (enCok <= 1 || (e.deltaY < 0 ? sol <= 1 : sag <= 1)) return;
        e.preventDefault();
        serbest();
        kap.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? kap.clientWidth : 1);
        clearTimeout(tekerSure);
        tekerSure = setTimeout(yerlestir, 140);
      }, { passive: false });

      // Fareyle sürükleme (dokunmatik ve kalem tarayıcının kendi kaydırmasında)
      let bas = null, suruk = false;
      kap.addEventListener('dragstart', (e) => { if (konum().enCok > 1) e.preventDefault(); }); // bağlantı sürüklenmesin
      kap.addEventListener('pointerdown', (e) => {
        if (e.pointerType !== 'mouse' || e.button !== 0 || konum().enCok <= 1) return;
        bas = { x: e.clientX, sol: kap.scrollLeft, id: e.pointerId };
        suruk = false;
      });
      kap.addEventListener('pointermove', (e) => {
        if (!bas || e.pointerId !== bas.id) return;
        const dx = e.clientX - bas.x;
        if (!suruk) {
          if (Math.abs(dx) < 6) return;
          suruk = true;
          serbest();
          serit.classList.add('suruk');
          try { kap.setPointerCapture(e.pointerId); } catch (_) { /* yoksa da sürer */ }
        }
        kap.scrollLeft = bas.sol - dx;
      });
      const birak = () => {
        if (!bas) return;
        bas = null;
        if (!suruk) return;
        suruk = false;
        serit.classList.remove('suruk');
        // Sürüklemenin sonundaki tıklama bağlantıyı açmasın (yalnız bu bir tıklama; sonra kendiliğinden kalkar)
        const yut = (e) => { e.preventDefault(); e.stopPropagation(); };
        kap.addEventListener('click', yut, { capture: true, once: true });
        setTimeout(() => kap.removeEventListener('click', yut, { capture: true }), 0);
        yerlestir();
      };
      kap.addEventListener('pointerup', birak);
      kap.addEventListener('pointercancel', birak);
      kap.addEventListener('lostpointercapture', birak);

      // Seçili öğe (tür ya da yıl) görünür alanda değilse ortalanır; anlık (ilk açılış). Yıl şeridi zaten en yeni yılda açılır.
      const secili = kap.querySelector('[aria-current], .ks-dugum.icerir');
      if (secili) {
        const k = kap.getBoundingClientRect(), r = secili.getBoundingClientRect();
        if (r.left < k.left || r.right > k.right) kap.scrollBy({ left: r.left + r.width / 2 - (k.left + k.width / 2), behavior: 'instant' });
      }
      guncelle();
    });
  })();

  // 10) Hız sınırı (429) vb. genel hata uyarısı varsa odaklan ve görünür alana kaydır
  (function hataliAlan() {
    const ilk = document.querySelector('.genel-hata[tabindex="-1"]');
    if (!ilk) return;
    try { ilk.focus({ preventScroll: true }); } catch (e) { ilk.focus(); }
    const kucult = matchMedia('(prefers-reduced-motion: reduce)').matches;
    ilk.scrollIntoView({ block: 'center', behavior: kucult ? 'auto' : 'smooth' });
  })();

  // 11) Yapışık üst çubuk: sayfa biraz kayınca altına çizgi/gölge gelir (html.kaydi; rAF ile karede tek okuma).
  // Şeffaf barlı sayfada (body.ust-seffaf, hero fotoğrafının üstünde) html.kaydi aynı zamanda barın dolu/şeffaf anahtarıdır: eşik 40 px
  (function ustCubuk() {
    const k = document.documentElement;
    const esik = document.body.classList.contains('ust-seffaf') ? 40 : 8;
    let kayik = null, bekliyor = false;
    const bak = () => {
      bekliyor = false;
      const v = scrollY > esik;
      if (v !== kayik) { kayik = v; k.classList.toggle('kaydi', v); }
    };
    const planla = () => { if (!bekliyor) { bekliyor = true; requestAnimationFrame(bak); } };
    addEventListener('scroll', planla, { passive: true });
    bak();
  })();

  // 12) Açık / karanlık mod. Seçim localStorage'da; ilk açılışta sistem tercihi (erken.js). View Transitions varsa
  // yeni tema düğmeden büyüyen bir daireyle açılır; yoksa renkler yumuşakça geçer.
  (function tema() {
    const k = document.documentElement;
    const dugme = document.querySelector('.tema-dugme');
    if (!dugme) return;
    const yaz = () => {
      const koyu = k.dataset.tema === 'koyu';
      dugme.setAttribute('aria-pressed', String(koyu));
      dugme.setAttribute('aria-label', koyu ? 'Açık moda geç' : 'Karanlık moda geç');
    };
    yaz();
    function uygula(t) {
      k.dataset.tema = t;
      try { localStorage.setItem('v6-tema', t); } catch (_) { /* kayıt yoksa yalnız bu sayfa */ }
      yaz();
    }
    dugme.addEventListener('click', () => {
      const yeni = k.dataset.tema === 'koyu' ? 'acik' : 'koyu';
      if (azHareket) { uygula(yeni); return; }
      if (!document.startViewTransition) {
        k.classList.add('tema-gecis');
        uygula(yeni);
        setTimeout(() => k.classList.remove('tema-gecis'), 450);
        return;
      }
      const r = dugme.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const yari = Math.hypot(Math.max(cx, innerWidth - cx), Math.max(cy, innerHeight - cy));
      // Geçiş sürerken sayfadaki öteki animasyonlar (şerit) durur: yeni görünüm canlı bir katman olduğundan
      // her karede yeniden çizilmesinler. Tema değişimi sırasında CSS geçişleri de kapalı (html.tema-anlik).
      // Kaydırmaya bağlı animasyonlar (bar çizgisi, footer) kendiliğinden ilerlemez: onlara dokunulmaz
      const duranlar = document.getAnimations().filter(a => a.playState === 'running' && a.timeline === document.timeline);
      duranlar.forEach(a => a.pause());
      k.classList.add('tema-anlik');
      const gecis = document.startViewTransition(() => uygula(yeni));
      gecis.ready.then(() => {
        k.animate({ clipPath: ['circle(0px at ' + cx + 'px ' + cy + 'px)', 'circle(' + yari + 'px at ' + cx + 'px ' + cy + 'px)'] },
          { duration: 520, easing: 'cubic-bezier(.3,.6,.2,1)', pseudoElement: '::view-transition-new(root)' });
      }).catch(() => {});
      gecis.finished.finally(() => { k.classList.remove('tema-anlik'); duranlar.forEach(a => { try { a.play(); } catch (_) {} }); });
    });
    // Kullanıcı hiç seçmediyse sistem teması değişince izle
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const izle = (e) => { let kayitli = null; try { kayitli = localStorage.getItem('v6-tema'); } catch (_) {} if (!kayitli) { k.dataset.tema = e.matches ? 'koyu' : 'acik'; yaz(); } };
    if (mq.addEventListener) mq.addEventListener('change', izle);
  })();

  // 13) Footer perdesi: sayfa içeriği bir perde gibi yukarı kalkar, altındaki footer açılır; dev imzanın harfleri açıldıkça
  // sırayla aşağıdan yükselir. Hareketin kendisi CSS'te (kaydırma zaman çizelgesi, compositor): JS yalnız ölçer ve perdeyi
  // açıp kapatır (yükleme ve yeniden boyutlandırmada). Footer ekrana sığmıyorsa (telefon, kısa pencere) perde yok; harfler yine yükselir.
  (function footerPerde() {
    const alt = document.querySelector('footer.alt');
    if (!alt || azHareket) return;
    const k = document.documentElement;
    // Kaydırma animasyonları (perde-ic, perde-harf): --alt-h ya da perde değişince Chrome aralığı eski değerle tutabiliyor.
    // Sayfa en alttayken yenilenince (F5) harfler yarı yolda kalıp aşağı kayık görünüyordu; ölçü değişince yeniden kurulur.
    const hareketliler = alt.querySelectorAll('.ic, .dev-imza .harf');
    function yenidenKur() {
      hareketliler.forEach((e) => { e.style.animation = 'none'; });
      void alt.offsetWidth;
      hareketliler.forEach((e) => { e.style.animation = ''; });
    }
    let sonH = -1, sonPerde = null;
    function olc() {
      // Footer sabitken de yüksekliği aynıdır; ölçmek için perdeyi kaldırmaya gerek yok (kaldırmak sayfayı kısaltıp
      // kaydırma konumunu yukarı itiyordu)
      const altH = alt.offsetHeight;
      const perde = altH <= innerHeight - 40 && innerWidth >= 768;
      k.style.setProperty('--alt-h', altH + 'px');
      k.classList.toggle('perde', perde);
      if (altH !== sonH || perde !== sonPerde) { yenidenKur(); sonH = altH; sonPerde = perde; }
    }
    // Telefon/dokunmatik için tek seferlik açılış (CSS .alt-acildi): footer'ın %15'i görünür olunca
    if ('IntersectionObserver' in window) {
      const g = new IntersectionObserver((e) => { if (e.some(x => x.isIntersecting)) { alt.classList.add('alt-acildi'); g.disconnect(); } }, { threshold: 0.15 });
      g.observe(alt);
    } else alt.classList.add('alt-acildi');
    let bekle = 0;
    addEventListener('resize', () => { clearTimeout(bekle); bekle = setTimeout(olc, 150); });
    addEventListener('load', olc);
    olc();
  })();

  // 13b) Çalışma fotoğrafı ışık kutusu: bağlantı JS yokken resmi doğrudan açar; burada yerel dialog ile tam boy gösterilir
  (function fotoKutu() {
    const t = document.querySelector('[data-foto-ac]');
    const kutu = document.querySelector('dialog.foto-kutu');
    if (!t || !kutu || typeof kutu.showModal !== 'function') return;
    const img = kutu.querySelector('img');
    const kapat = kutu.querySelector('.foto-kapat');
    t.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button > 0) return; // yeni sekmede açma isteği bozulmasın
      e.preventDefault();
      if (!img.getAttribute('src')) img.src = img.dataset.src;
      kutu.showModal();
      kapat.focus();
    });
    kapat.addEventListener('click', () => kutu.close());
    // Arka plana (dialog'un kendisine) ya da resme tıklayınca kapanır
    kutu.addEventListener('click', (e) => { if (e.target === kutu || e.target === img) kutu.close(); });
    kutu.addEventListener('close', () => t.focus());
  })();

  // 14) Yukarı çık düğmesi: bir ekran boyu aşağı inince belirir; basınca başa yumuşakça kayar (rAF ile karede tek okuma)
  (function yukari() {
    const d = document.querySelector('.yukari');
    if (!d) return;
    const k = document.documentElement;
    let acik = null, bekliyor = false, esik = innerHeight * 0.9;
    addEventListener('resize', () => { esik = innerHeight * 0.9; }, { passive: true });
    const bak = () => {
      bekliyor = false;
      const v = scrollY > esik;
      if (v === acik) return;
      acik = v; k.classList.toggle('yukari-var', v); d.tabIndex = v ? 0 : -1;
    };
    const planla = () => { if (!bekliyor) { bekliyor = true; requestAnimationFrame(bak); } };
    addEventListener('scroll', planla, { passive: true });
    bak();
    d.addEventListener('click', () => {
      scrollTo({ top: 0, behavior: azHareket ? 'auto' : 'smooth' });
      d.blur(); // düğme kaybolurken odak onda kalmasın
    });
  })();
})();
