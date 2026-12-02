// Yönetimin canlı önizleme betikleri gerçekten ÇALIŞTIRILIR (D8, D15): küçük bir sahte DOM ile node:vm içinde.
// Tarayıcı ya da paket gerekmez; yalnız betiklerin kullandığı kadarı taklit edilir. Veritabanı gerekmez.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const H = require('../public/js/planla-hesap.js');

const betik = (ad) => fs.readFileSync(path.join(__dirname, '..', 'public', 'js', ad), 'utf8');

// Sahte öğe: bir = querySelector yanıtları, cok = querySelectorAll yanıtları
function oge({ nit = {}, bir = {}, cok = {}, ...ek } = {}) {
  const dinleyiciler = {};
  const e = {
    nit: { ...nit }, olaylar: [], hidden: false, value: '', innerHTML: '', textContent: '', style: { setProperty() {} },
    getAttribute: (a) => (a in e.nit ? e.nit[a] : null),
    setAttribute: (a, v) => { e.nit[a] = String(v); },
    removeAttribute: (a) => { delete e.nit[a]; },
    hasAttribute: (a) => a in e.nit,
    addEventListener: (t, fn) => { (dinleyiciler[t] = dinleyiciler[t] || []).push(fn); },
    dispatchEvent: (olay) => { e.olaylar.push(olay.type); (dinleyiciler[olay.type] || []).forEach((fn) => fn(olay)); return true; },
    tetikle: (type, ayrinti = {}) => e.dispatchEvent({ type, target: e, preventDefault() {}, ...ayrinti }),
    querySelector: (s) => bir[s] || null,
    querySelectorAll: (s) => cok[s] || [],
    closest: () => null,
    focus() {},
    ...ek,
  };
  return e;
}
class CustomEvent { constructor(type, o) { this.type = type; this.detail = o && o.detail; } }
const calistir = (ad, genel) => { vm.runInNewContext(betik(ad), { CustomEvent, setTimeout: () => 0, clearTimeout() {}, ...genel }, { filename: ad }); };

test('onizleme.js: [Sitedeki] kayıtlı alanları gönderir (formdaki hatalı taslağı değil), [Taslak] formu', () => {
  const alanlar = [['_csrf', 'jeton'], ['musteri', 'hatalı taslak'], ['tur', 'fuar']];
  const dugme = (ad) => oge({ nit: { 'data-surum-sec': ad } });
  const sitedeki = dugme('sitedeki'), taslak = dugme('taslak');
  const sahne = oge({ cok: { '[data-surum-sec]': [sitedeki, taslak] } });
  const cerceve = oge({ closest: (s) => (s === '.y-sahne' ? sahne : null), parentNode: { clientWidth: 800 } });
  const gonderilen = [];
  const window = { addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }), dispatchEvent() {} };
  calistir('onizleme.js', {
    window, URLSearchParams,
    document: { querySelectorAll: () => [], documentElement: oge() },
    MutationObserver: class { observe() {} },
    FormData: class { forEach(fn) { alanlar.forEach(([k, v]) => fn(v, k)); } },
    fetch: (adres, o) => { gonderilen.push(Object.fromEntries(o.body)); return new Promise(() => {}); },
  });
  window.Onizleme.bagla({ cerceve, form: oge(), adres: '/yonetim/onizleme/calisma', sitedeki: { musteri: 'Kayıtlı Müşteri', sehir: null } });
  sitedeki.tetikle('click');
  assert.deepStrictEqual(gonderilen.at(-1), { _csrf: 'jeton', musteri: 'Kayıtlı Müşteri', tur: 'fuar', sehir: '' });
  taslak.tetikle('click');
  assert.deepStrictEqual(gonderilen.at(-1), { _csrf: 'jeton', musteri: 'hatalı taslak', tur: 'fuar' });
});

test('yonetim-calisma.js: seçilen yerel fotoğraf [Sitedeki] görünümüne yazılmaz; yeni seçim Taslak\'a döndürür', () => {
  const kartFoto = oge({ src: '/gorsel/1?v=1' });
  const kok = oge({ bir: { '.kart-foto img': kartFoto } });
  let surum = 'taslak', dinleyici = null, secenek = null;
  const cerceve = oge();
  const form = oge({ nit: { 'data-proje-id': '1', 'data-kayitli': JSON.stringify({ musteri: 'Kayıtlı' }) }, bir: { '[data-cerceve]': cerceve } });
  const dosya = oge({ files: [{ type: 'image/png' }] });
  class FileReader { readAsDataURL() { this.result = 'data:image/png;base64,YERELFOTO'; this.onload(); } }
  const window = {
    FileReader,
    Onizleme: { bagla: (s) => { secenek = s; return { dinle: (fn) => { dinleyici = fn; }, kok: () => kok, olc() {}, yenile() {}, surum: () => surum }; } },
  };
  calistir('yonetim-calisma.js', { window, FileReader, document: { querySelector: () => form, querySelectorAll: () => [], getElementById: () => dosya } });
  assert.deepStrictEqual({ ...secenek.sitedeki }, { musteri: 'Kayıtlı' });
  dosya.tetikle('change');
  assert.strictEqual(kartFoto.src, 'data:image/png;base64,YERELFOTO', 'taslakta yeni fotoğraf');

  surum = 'sitedeki';
  kartFoto.src = '/gorsel/1?v=1'; // sunucunun [Sitedeki] kesiti
  dinleyici({}, kok);
  assert.strictEqual(kartFoto.src, '/gorsel/1?v=1', 'sitedeki görünümde kayıtlı fotoğraf kalır');
  form.olaylar.length = 0;
  dosya.tetikle('change');
  assert.ok(form.olaylar.includes('onizle-yenile'), 'Taslak\'a dönülür');
  assert.strictEqual(kartFoto.src, '/gorsel/1?v=1');
  surum = 'taslak';
  dinleyici({}, kok);
  assert.strictEqual(kartFoto.src, 'data:image/png;base64,YERELFOTO');
});

test('yonetim-planlayici.js: düğmeyle boy ekleme Taslak\'a döndürür; [Sitedeki] kayıtlı ayarla çizer', () => {
  const kayitli = { profiller: [{ ad: 'Kayıtlı profil', kesit: 40 }], ayar: { boylar: [3], stok: 500, metretulFiyat: null, kurulumUcreti: null, paraNotu: '' } };
  const profilListe = oge();
  const boyGirdi = oge(), boyEkle = oge();
  const cizim = oge();
  const kok = oge({ bir: { '[data-cizim]': cizim } });
  const cerceve = oge();
  const form = oge({
    nit: { 'data-kayitli': JSON.stringify(kayitli) }, // 422 sayfası: formdaki değerler hatalı olsa da kayıtlı veri gelir
    bir: { '[data-cerceve]': cerceve, '[data-profil-liste]': profilListe, '[data-boy-girdi]': boyGirdi, '[data-boy-ekle]': boyEkle, '[data-hata-ozet]': oge() },
    elements: { stok: { value: '-1' } },
  });
  const boylarAlan = oge({ value: '3; 2' });
  let surum = 'sitedeki';
  const cizimler = [];
  const window = {
    PlanlaHesap: { ...H, hesapla: (kalip, olcu, ayar) => { cizimler.push(ayar); return H.hesapla(kalip, olcu, ayar); }, ozetYaz: (k, h, ad) => cizimler.push(ad) },
    Onizleme: { bagla: () => ({ surum: () => surum, kok: () => kok, olc() {} }) },
  };
  calistir('yonetim-planlayici.js', { window, document: { querySelector: () => form, getElementById: (id) => (id === 'boylar' ? boylarAlan : null) } });
  assert.deepStrictEqual([...cizimler.at(-2).boylar], [3]);
  assert.strictEqual(cizimler.at(-2).stok, 500);
  assert.strictEqual(cizimler.at(-1), 'Kayıtlı profil');
  assert.match(cizim.innerHTML, /<svg/);

  // Formda 'onizle-yenile' gelince onizleme.js sürümü Taslak yapar; burada taklidi
  form.addEventListener('onizle-yenile', () => { surum = 'taslak'; });
  form.elements.stok.value = '800';
  boyGirdi.value = '1,5';
  boyEkle.tetikle('click');
  assert.ok(form.olaylar.includes('onizle-yenile'));
  assert.deepStrictEqual([...cizimler.at(-2).boylar], [3, 2, 1.5], 'taslak: formdaki boylar');
  assert.strictEqual(cizimler.at(-2).stok, 800);

  // Nokta sunucudaki kuralla okunur (lib/planlayici.js sayiAlan): yalnız tam binlik biçiminde ayırıcıdır
  for (const [yazi, beklenen] of [['1.250', 1250], ['1.000.000', 1000000], ['1.250,5', 1250.5], ['12.5', 12.5], ['0.500', 0.5]]) {
    form.elements.stok.value = yazi;
    form.tetikle('input');
    assert.strictEqual(cizimler.at(-2).stok, beklenen, yazi);
  }
});

// Ana sayfa hero "Teklif iste" satır içi formu (site.js heroTeklif): betiğin yalnız o işlevi, küçük bir sahte DOM ile çalıştırılır
function heroTeklifDom({ dar = false } = {}) {
  const kaynak = betik('site.js');
  const bas = kaynak.indexOf('(function heroTeklif() {');
  const son = kaynak.indexOf('})();', bas) + 5;
  assert.ok(bas > 0 && son > bas, 'heroTeklif işlevi bulunamadı');
  const odaklar = [];
  const sinifli = (ad, ek = {}) => {
    const sinif = new Set();
    return oge({
      classList: { add: (c) => sinif.add(c), remove: (c) => sinif.delete(c), contains: (c) => sinif.has(c), toggle: (c, v) => (v ? sinif.add(c) : sinif.delete(c)) },
      focus: () => { odaklar.push(ad); }, ...ek,
    });
  };
  const tetik = sinifli('tetik', { getBoundingClientRect: () => ({ width: 190 }) });
  const kapatma = sinifli('kapat');
  const tur = sinifli('tur');
  const tarih = sinifli('tarih', { closest: () => null });
  const sehir = sinifli('sehir', { value: '' });
  const ic = sinifli('ic', { clientWidth: 1400 });
  const eylem = sinifli('eylem', { clientWidth: 1200, closest: () => ic });
  const form = sinifli('form', { id: 'hero-teklif-form', scrollHeight: 271 });
  form.querySelector = (s) => ({ '[data-htf-kapat]': kapatma, 'select, input': tur, 'input[type="date"]': tarih, 'input[name="sehir"]': sehir }[s] || null);
  const stil = {};
  const kap = sinifli('kap', {
    parentElement: eylem, offsetWidth: 190, style: { setProperty: (k, v) => { stil[k] = v; } },
    closest: (s) => (s === '.hero-ic' ? ic : null),
    querySelector: (s) => ({ '[data-hero-teklif]': tetik, '[data-hero-form]': form }[s] || null),
    scrollIntoView() {},
  });
  const belge = oge({ querySelector: (s) => (s === '[data-hero-teklif-kap]' ? kap : null) });
  const pencere = oge({ matchMedia: (q) => ({ matches: /max-width: 768px/.test(q) ? dar : false }) });
  vm.runInNewContext(kaynak.slice(bas, son), {
    document: belge, window: pencere, azHareket: true, getComputedStyle: () => ({ paddingLeft: '40px', paddingRight: '40px' }),
    CSS: undefined, setTimeout: (fn) => { fn(); return 0; },
  }, { filename: 'site.js#heroTeklif' });
  const olay = (hedef, tur2, ek = {}) => {
    let engellendi = false;
    hedef.dispatchEvent({ type: tur2, target: hedef, button: 0, preventDefault: () => { engellendi = true; }, ...ek });
    return engellendi;
  };
  return { belge, pencere, kap, eylem, tetik, kapatma, tarih, sehir, form, stil, odaklar, olay };
}

test('site.js heroTeklif: "Teklif iste" yerinde forma açılır (aria-expanded, odak ilk alana); Esc ve X kapatır, odak düğmeye döner', () => {
  const d = heroTeklifDom();
  assert.strictEqual(d.tetik.nit.role, 'button');
  assert.strictEqual(d.tetik.nit['aria-expanded'], 'false');
  assert.strictEqual(d.tetik.nit['aria-controls'], 'hero-teklif-form');
  assert.strictEqual(d.olay(d.tetik, 'click', { ctrlKey: true }), false, 'Ctrl+tık bağlantıya kalır');
  assert.ok(!d.kap.classList.contains('acik'));
  const kapatmalar = [() => d.olay(d.belge, 'keydown', { key: 'Escape' }), () => d.olay(d.kapatma, 'click')];
  for (const kapat of kapatmalar) {
    assert.strictEqual(d.olay(d.tetik, 'click'), true, 'bağlantı izlenmez, sayfa değişmez');
    assert.ok(d.kap.classList.contains('acik') && d.eylem.classList.contains('satir-acik'));
    assert.strictEqual(d.tetik.nit['aria-expanded'], 'true');
    assert.strictEqual(d.odaklar.at(-1), 'tur', 'odak ilk alanda');
    kapat();
    assert.ok(!d.kap.classList.contains('acik') && !d.eylem.classList.contains('satir-acik'));
    assert.strictEqual(d.tetik.nit['aria-expanded'], 'false');
    assert.strictEqual(d.odaklar.at(-1), 'tetik', 'odak düğmeye döner');
  }
  assert.strictEqual(d.stil['--kw'], '190px', 'uzama düğmenin kendi genişliğinden başlar');
  assert.strictEqual(d.stil['--fw'], '960px', 'masaüstünde açık genişlik en çok 960');
  assert.strictEqual(d.stil['--fh'], '271px');
});

test('site.js heroTeklif: telefonda genişlik en çok 480 px; boş tarih / şehir adrese yazılmaz, sayfaya dönülünce geri açılır', () => {
  const d = heroTeklifDom({ dar: true });
  d.olay(d.tetik, 'click');
  assert.strictEqual(d.stil['--fw'], '480px');
  d.tarih.value = '2027-05-15';
  d.olay(d.form, 'submit');
  assert.strictEqual(d.tarih.disabled, undefined, 'dolu alan gönderilir');
  assert.strictEqual(d.sehir.disabled, true, 'boş şehir gönderilmez');
  d.pencere.dispatchEvent({ type: 'pageshow' });
  assert.strictEqual(d.sehir.disabled, false);
});
