/* Kiralık Truss — Çalışmalar: süzgeç etkileşimleri sayfayı yenilemeden (views/calismalar.ejs, [data-yerinde]).
   Aşamalı geliştirme: bağlantılar ve form JS'siz olduğu gibi çalışır. JS varken tür, yıl, il (harita, il şeridi, il listesi),
   arama, "temizle", Izgara/Liste ve sayfalama tıklamaları yakalanır; aynı adres fetch ile istenir (sunucu tam sayfayı döner),
   gelen HTML DOMParser ile çözülür ve YALNIZ değişen bölgeler güncellenir:
     - süzgeç durumu: seçili tür / yıl / il, etkin etiketi, temizle bağlantısı (aç/kapat düğmesi ve durumu korunur), sayılar, gizli alanlar, il listesi ve arama kutusu
     - harita: il / yay / daire / il şeridi durumu (SVG yeniden çizilmez) ve il kartı
     - sonuç satırı, kartlar (ızgara ya da liste, boş durum), sayfalama
   Başlık, harita SVG'si ve yıl kirişi yeniden kurulmaz; giriş animasyonları (harf yükselişi, kiriş çubukları, yaylar) yeniden oynamaz.
   history.pushState ile adres güncellenir; popstate aynı yoldan çalışır. Yanıt gelmezse, hata olursa ya da sayfa yapısı beklenenden
   farklıysa olağan tam sayfa gezinmesine düşülür. Yükleyici (erken.js) bu etkileşimlerde açılmaz. */
(function () {
  'use strict';
  const kok = document.querySelector('[data-yerinde]');
  const form = document.querySelector('[data-suzgec]');
  const govde = document.querySelector('[data-sonuc-govde]');
  const ust = document.querySelector('[data-sonuc-ust]');
  if (!kok || !form || !govde || !ust) return;
  if (!window.fetch || !window.URL || !window.DOMParser || !window.AbortController || !history.pushState) return;

  const YOL = '/calismalar';
  const GECICI = new Set(['uzerinde']); // harita.js'in fare/odak vurgusu: yeni durumla ezilmez
  const hepsi = (secici, kap) => Array.from((kap || document).querySelectorAll(secici));
  const azHareket = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const anahtar = (u) => u.pathname + u.search;
  const duyuru = document.querySelector('[data-suzgec-duyuru]');

  let sonAdres = anahtar(location); // ekranda gösterilen durum (yol + sorgu; #çapa sayılmaz)
  let istek = null, bekleme = 0, sayac = 0, gelenZaman = 0, duyuruZaman = 0;
  document.documentElement.classList.add('yerinde'); // erken.js: bu bölgenin aynı sayfa bağlantılarında yükleyici açılmaz

  // ---------- Yardımcılar ----------
  const aktar = (dugumler) => Array.from(dugumler).map((n) => document.importNode(n, true));

  // Bağlantı / öğe durumunu yeni sürümden alır; öğe yerinde kalır (odak, hover, animasyon korunur). Yalnız değişen yazılır.
  function senkOge(e, y, metin) {
    for (const a of ['href', 'aria-label', 'aria-current']) {
      const v = y.getAttribute(a);
      if (v === null) { if (e.hasAttribute(a)) e.removeAttribute(a); } else if (e.getAttribute(a) !== v) e.setAttribute(a, v);
    }
    const yeni = new Set((y.getAttribute('class') || '').split(/\s+/).filter(Boolean));
    for (const c of Array.from(e.classList)) if (!yeni.has(c) && !GECICI.has(c)) e.classList.remove(c);
    for (const c of yeni) if (!e.classList.contains(c)) e.classList.add(c);
    if (metin !== false && e.textContent.replace(/\s+/g, ' ').trim() !== y.textContent.replace(/\s+/g, ' ').trim()) e.replaceChildren(...aktar(y.childNodes));
  }
  // Aynı sırada, aynı sayıda öğe çiftleri; sayı tutmazsa (beklenmeyen yapı) false → tam gezinme
  function ciftler(secici, eKap, yKap) {
    const e = hepsi(secici, eKap), y = hepsi(secici, yKap);
    return e.length === y.length ? e.map((x, i) => [x, y[i]]) : null;
  }
  function metinYaz(e, y) { if (e && y && e.textContent !== y.textContent) e.textContent = y.textContent; }

  // Şerit içinde (tür / yıl) seçili öğe tamamen dışarıdaysa ortalanır; ok / solma durumu scroll olayıyla yenilenir (site.js seritler)
  function seritleriYenile(goster) {
    hepsi('[data-ks-serit-kap]', form).forEach((kap) => {
      const oge = kap.querySelector('[aria-current], .ks-dugum.icerir');
      if (goster && oge) {
        const k = kap.getBoundingClientRect(), r = oge.getBoundingClientRect();
        if (r.right <= k.left + 1 || r.left >= k.right - 1) kap.scrollBy({ left: r.left + r.width / 2 - (k.left + k.width / 2), behavior: azHareket() ? 'auto' : 'smooth' });
      }
      kap.dispatchEvent(new Event('scroll'));
    });
  }

  // ---------- Bölge güncellemeleri (hepsi: false → yapı uyumsuz, tam gezinme) ----------
  function ustBilgi(doc) {
    document.title = doc.title;
    ['meta[name="description"]', 'meta[property="og:description"]', 'meta[name="twitter:description"]', 'meta[property="og:title"]',
      'meta[name="twitter:title"]', 'link[rel="canonical"]', 'meta[property="og:url"]'].forEach((s) => {
      const a = document.querySelector(s), b = doc.querySelector(s);
      const n = a && a.tagName === 'LINK' ? 'href' : 'content';
      if (a && b && b.getAttribute(n) !== null) a.setAttribute(n, b.getAttribute(n));
    });
  }

  function suzgecDurumu(doc) {
    const yform = doc.querySelector('[data-suzgec]');
    if (!yform) return false;
    // Başlık satırı: "Filtre · N etkin" ve "Filtreleri temizle" (yoksa kalkar)
    // Aç / kapat düğmesi ([data-suzgec-dugme], site.js) yerinde kalır: durumu (aria-expanded, yazı) JS'te; eşitleme yalnız onun dışını yazar
    const eUst = form.querySelector('.ks-ust'), yUst = yform.querySelector('.ks-ust');
    if (!eUst || !yUst) return false;
    const DUGME = '[data-suzgec-dugme]';
    const digerleri = (k) => Array.from(k.childNodes).filter((n) => !(n.nodeType === 1 && n.matches(DUGME)));
    const dizgi = (k) => digerleri(k).map((n) => (n.nodeType === 1 ? n.outerHTML : n.textContent)).join('');
    if (dizgi(eUst) !== dizgi(yUst)) {
      const eDugme = eUst.querySelector(DUGME);
      digerleri(eUst).forEach((n) => n.remove());
      const yeni = aktar(digerleri(yUst));
      if (eDugme) eDugme.before(...yeni); else eUst.append(...yeni);
    }
    // Gizli alanlar (tür, yıl, aralık, görünüm, önizleme): form gönderilince bu durum taşınır
    hepsi('input[type="hidden"]', form).forEach((i) => i.remove());
    form.prepend(...aktar(hepsi('input[type="hidden"]', yform)));
    // Tür levhaları (Tümü + şerit)
    const turler = ciftler('.tur-satir a.tur-levha', form, yform);
    if (!turler) return false;
    turler.forEach(([e, y]) => senkOge(e, y));
    // Yıl kirişi: düğüm durumu ve sayılar; çubuk mevcut yerinden yeni yüksekliğe geçer (CSS height geçişi), kiriş yeniden çizilmez
    const eYil = form.querySelector('.ks-yil'), yYil = yform.querySelector('.ks-yil');
    if (!eYil !== !yYil) return false;
    if (eYil) {
      const eEt = eYil.querySelector('#ks-yil-ad'), yEt = yYil.querySelector('#ks-yil-ad');
      if (!eEt || !yEt) return false;
      if (eEt.innerHTML !== yEt.innerHTML) eEt.replaceChildren(...aktar(yEt.childNodes));
      const yillar = ciftler('.ks-yillar > li', eYil, yYil);
      if (!yillar) return false;
      for (const [e, y] of yillar) {
        const ed = e.querySelector('.ks-dugum'), yd = y.querySelector('.ks-dugum');
        if (!ed || !yd) return false;
        if (ed.tagName !== yd.tagName) { e.replaceWith(...aktar([y])); continue; } // işi olan/olmayan yıl değişti (nadir): yalnız o düğüm
        const h = y.style.getPropertyValue('--h');
        if (e.style.getPropertyValue('--h') !== h) e.style.setProperty('--h', h);
        senkOge(ed, yd, false);
        metinYaz(ed.querySelector('.ks-adet'), yd.querySelector('.ks-adet'));
      }
      const ey = eYil.querySelector('.ks-kiris path'), yy = yYil.querySelector('.ks-kiris path');
      if (ey && yy && ey.getAttribute('d') !== yy.getAttribute('d')) ey.setAttribute('d', yy.getAttribute('d'));
    }
    // İl listesi ve arama kutusu: yazılan/seçilen değer sunucunun gördüğüyle aynı olur (geri/ileri, paylaşılan adres)
    const il = form.querySelector('#s-sehir'), yIl = yform.querySelector('#s-sehir');
    if (!il !== !yIl) return false;
    if (il) {
      if (il.innerHTML !== yIl.innerHTML) il.replaceChildren(...aktar(yIl.childNodes));
      const sec = yIl.value;
      Array.from(il.options).forEach((o) => { o.defaultSelected = sec !== '' && o.value === sec; }); // "Tüm iller": sunucu da selected yazmaz
      il.value = sec;
      const deger = form.querySelector('.ks-deger');
      if (deger && il.selectedIndex >= 0) deger.textContent = il.options[il.selectedIndex].text;
    }
    const ara = form.querySelector('input[type="search"]'), yAra = yform.querySelector('input[type="search"]');
    if (ara && yAra) { ara.defaultValue = yAra.defaultValue; if (ara.value !== yAra.value) ara.value = yAra.value; }
    return true;
  }

  function haritaDurumu(doc) {
    const eH = kok.querySelector('[data-harita]'), yH = doc.querySelector('[data-harita]');
    if (!eH !== !yH) return false;
    if (!eH) return true;
    // İl şekilleri, yaylar, daireler, il şeridi: yalnız durum (aktif sınıfı, bağlantı adresi, aria); öğeler yerinde kalır
    for (const secici of ['.il-veri', '.h-yay', '.h-dokun', '.h-isaret', '.hi-il']) {
      const c = ciftler(secici, eH, yH);
      if (!c) return false;
      for (const [e, y] of c) {
        if (e.getAttribute('data-kod') !== y.getAttribute('data-kod')) return false;
        senkOge(e, y, secici === '.hi-il');
      }
    }
    // Seçili ilin çerçevesi (yoksa kalkar, yeni seçimde eklenir)
    const eS = eH.querySelector('.il-vurgu.secili'), yS = yH.querySelector('.il-vurgu.secili');
    if (yS) {
      if (eS) { if (eS.getAttribute('d') !== yS.getAttribute('d')) eS.setAttribute('d', yS.getAttribute('d')); }
      else { const hedef = eH.querySelector('.il-vurgu.uzerinde'); if (!hedef) return false; hedef.before(document.importNode(yS, true)); }
    } else if (eS) eS.remove();
    // İl kartı: sabit (seçili il) içerik değişir; kartın açık/kapalı durumu sınıfla, hover önizlemesi (onizlemede) korunur
    const eK = eH.querySelector('[data-harita-kart]'), yK = yH.querySelector('[data-harita-kart]');
    if (!eK || !yK) return false;
    const eSabit = eK.querySelector('[data-hk-sabit]'), ySabit = yK.querySelector('[data-hk-sabit]');
    if (ySabit) {
      const yeni = document.importNode(ySabit, true);
      if (eSabit) eSabit.replaceWith(yeni); else eK.prepend(yeni);
    } else if (eSabit) eSabit.remove();
    eK.classList.toggle('sabit', yK.classList.contains('sabit'));
    eK.classList.toggle('acik', yK.classList.contains('acik') || eK.classList.contains('onizlemede'));
    const eVeri = document.getElementById('harita-veri'), yVeri = doc.getElementById('harita-veri');
    if (eVeri && yVeri) eVeri.textContent = yVeri.textContent;
    window.dispatchEvent(new Event('harita-yenile')); // harita.js: önizleme verisi, sabit kart, kayar bölgeler
    return true;
  }

  function sonucDurumu(doc) {
    const yGovde = doc.querySelector('[data-sonuc-govde]'), yUst = doc.querySelector('[data-sonuc-ust]');
    if (!yGovde || !yUst) return false;
    metinYaz(document.querySelector('.sonuc-sayisi'), doc.querySelector('.sonuc-sayisi'));
    // Sonuç satırı: özet yazısı; Izgara / Liste bağlantıları yerinde kalır (odak korunur)
    const eOzet = ust.querySelector('.sonuc-ozet'), yOzet = yUst.querySelector('.sonuc-ozet');
    if (eOzet && yOzet && eOzet.innerHTML !== yOzet.innerHTML) eOzet.replaceChildren(...aktar(yOzet.childNodes));
    const gorunum = ciftler('.gorunum a', ust, yUst);
    if (!gorunum) return false;
    gorunum.forEach(([e, y]) => senkOge(e, y));
    // Kartlar (ızgara / liste / boş durum) ve sayfalama
    govde.replaceChildren(...aktar(yGovde.childNodes));
    hepsi('h2', govde).forEach((h) => h.classList.add('goruldu')); // "Son çalışmalar" başlığı bölüm gözcüsünü beklemesin
    govde.classList.remove('gelen');
    void govde.offsetWidth;
    govde.classList.add('gelen');
    clearTimeout(gelenZaman);
    gelenZaman = setTimeout(() => govde.classList.remove('gelen'), 450);
    return true;
  }

  // ---------- Odak ----------
  function odakKaydet() {
    const e = document.activeElement;
    if (!e || e === document.body || !kok.contains(e)) return null;
    const bosTemizle = e.hasAttribute('data-bos-temizle'); // boş sonuçtaki "Filtreleri temizle": sayfalama değil, süzgeç başlığı
    return {
      e,
      etiket: govde.contains(e) && !bosTemizle ? (e.getAttribute('aria-label') || '') : null,
      yedek: bosTemizle ? '#suzgec-baslik' : e.closest('.hk-alt') ? '.hi-tumu' : e.closest('.ks-ust') ? '#suzgec-baslik' : e.closest('.ks-yil') ? '#ks-yil-ad' : null,
    };
  }
  function odakVer(el) {
    if (!el) return;
    if (!el.matches('a, button, input, select, textarea, [tabindex]')) el.tabIndex = -1;
    el.focus({ preventScroll: true });
  }
  function odakGeriVer(k) {
    if (!k) return;
    if (k.e.isConnected) { if (document.activeElement !== k.e) odakVer(k.e); return; }
    let hedef = null;
    if (k.etiket !== null) {
      // Sayfalama yenilendi: aynı etiketli bağlantı (Sayfa 3, Sonraki sayfa); yoksa geçerli sayfa; yoksa gövdenin kendisi
      hedef = k.etiket && hepsi('.sayfalama a', govde).find((a) => a.getAttribute('aria-label') === k.etiket)
        || govde.querySelector('.sayfalama [aria-current="page"]') || govde;
    } else if (k.yedek) hedef = document.querySelector(k.yedek);
    odakVer(hedef || ust);
  }

  // ---------- Duyuru, kaydırma ----------
  function duyur() {
    if (!duyuru) return;
    const ozet = ust.querySelector('.sonuc-ozet');
    const sayfa = govde.querySelector('.sayfalama [aria-current="page"]');
    const metin = (ozet ? ozet.textContent.replace(/\s+/g, ' ').trim() : '') + (sayfa ? ', ' + sayfa.getAttribute('aria-label') : '');
    duyuru.textContent = '';
    clearTimeout(duyuruZaman);
    duyuruZaman = setTimeout(() => { duyuru.textContent = metin; }, 60); // aynı metin yinelense de okunsun
  }
  function kartBasinaKaydir() {
    const bar = document.querySelector('header.ust');
    const pay = (bar ? bar.getBoundingClientRect().height : 0) + 16;
    const hedef = window.scrollY + ust.getBoundingClientRect().top - pay;
    window.scrollTo({ top: Math.max(0, hedef), behavior: azHareket() ? 'auto' : 'smooth' });
  }

  // ---------- Gezinme ----------
  function bekleBitti() {
    clearTimeout(bekleme);
    govde.classList.remove('bekle');
    govde.removeAttribute('aria-busy');
  }
  // Bekleyen istek bırakılınca form kontrolleri (il listesi + görünen değer) ekrandaki son uygulanan duruma döner
  function formuEsle() {
    const il = form.querySelector('#s-sehir'), deger = form.querySelector('.ks-deger');
    if (!il) return;
    const i = Array.from(il.options).findIndex((o) => o.defaultSelected);
    il.selectedIndex = i < 0 ? 0 : i;
    if (deger && il.selectedIndex >= 0) deger.textContent = il.options[il.selectedIndex].text;
  }
  function iptal() { sayac++; if (istek) { istek.abort(); istek = null; } bekleBitti(); formuEsle(); }
  function tamGezinme(u, geriGit) {
    bekleBitti();
    if (window.yukleyici) window.yukleyici.git();
    if (geriGit) location.reload(); else location.assign(u.href);
  }

  async function git(u, secenek) {
    const kaynak = secenek && secenek.kaynak;
    const it = !secenek || secenek.it !== false; // false: popstate (adres zaten değişti)
    const no = ++sayac;
    if (istek) istek.abort();
    const ac = istek = new AbortController();
    const zamanAsimi = setTimeout(() => ac.abort(), 15000);
    govde.setAttribute('aria-busy', 'true');
    clearTimeout(bekleme);
    bekleme = setTimeout(() => govde.classList.add('bekle'), 120); // hızlı yanıtta bekleme hiç görünmez
    let doc;
    try {
      const r = await fetch(u.pathname + u.search, { headers: { 'X-Requested-With': 'calismalar-yerinde', Accept: 'text/html' }, credentials: 'same-origin', signal: ac.signal });
      if (!r.ok || r.redirected || new URL(r.url).pathname !== YOL || !/html/i.test(r.headers.get('content-type') || '')) throw new Error('yanit');
      doc = new DOMParser().parseFromString(await r.text(), 'text/html');
    } catch (_) {
      clearTimeout(zamanAsimi);
      if (no !== sayac) return; // daha yeni bir istek bunun yerini aldı
      return tamGezinme(u, !it);
    }
    clearTimeout(zamanAsimi);
    if (no !== sayac) return;
    istek = null;
    const odak = odakKaydet();
    const paginasyon = !!(kaynak && kaynak.closest && kaynak.closest('.sayfalama'));
    try {
      ustBilgi(doc);
      if (!(suzgecDurumu(doc) && haritaDurumu(doc) && sonucDurumu(doc))) throw new Error('yapi');
    } catch (_) {
      return tamGezinme(u, !it);
    }
    bekleBitti();
    if (it) history.pushState({ yerinde: 1 }, '', u.pathname + u.search + u.hash);
    sonAdres = anahtar(u);
    odakGeriVer(odak);
    seritleriYenile(true);
    duyur();
    if (paginasyon) kartBasinaKaydir();
  }

  // Bölgedeki /calismalar bağlantıları (tür, yıl, il, Izgara/Liste, sayfalama, temizle, harita)
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || !kok.contains(a)) return;
    const hedef = a.getAttribute('target');
    if ((hedef && hedef !== '_self') || a.hasAttribute('download')) return;
    let u;
    try { u = new URL(a.getAttribute('href'), location.href); } catch (_) { return; }
    if (u.origin !== location.origin || u.pathname !== YOL) return;
    e.preventDefault();
    if (anahtar(u) === sonAdres) { iptal(); return; } // zaten bu durumdayız (ör. seçili olana tıklama); sıçrama yok
    git(u, { kaynak: a });
  });

  // Süzgeç formu (il seçimi, Enter, Ara): boş alanlar adrese yazılmaz
  document.addEventListener('submit', (e) => {
    if (e.defaultPrevented || e.target !== form) return;
    const u = new URL(form.getAttribute('action') || YOL, location.href);
    if (u.origin !== location.origin || u.pathname !== YOL) return;
    const p = new URLSearchParams();
    new FormData(form).forEach((v, k) => { if (typeof v === 'string' && v.trim() !== '') p.append(k, v); });
    u.search = p.toString();
    e.preventDefault();
    if (anahtar(u) === sonAdres) { iptal(); return; }
    git(u, { kaynak: e.submitter || document.activeElement });
  });

  // Geri / ileri: aynı yoldan, adres zaten değişti. Yalnız #çapa değiştiyse dokunulmaz (ama bekleyen istek bırakılır)
  window.addEventListener('popstate', () => {
    const u = new URL(location.href);
    if (anahtar(u) === sonAdres) { iptal(); return; }
    git(u, { it: false });
  });
})();
