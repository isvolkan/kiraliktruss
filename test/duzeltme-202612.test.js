// [duzeltme-202612] Uçtan uca testte bulunan 4 küçük sorun:
//  1) CSV'de başlıktan fazla hücre sessizce atılıyordu  2) hata metni alan düzeltilince kalkmıyordu
//  3) kapak fotoğrafı etiketi gerçek kuralı söylemiyordu  4) 422 sonrası yenileme "yeniden gönder" soruyordu
// Veritabanına kayıt YAZMAZ (yalnız GET ve doğrulamada 422 dönen istekler).
// Çalıştırma: node --test test/duzeltme-202612.test.js (yerel veritabanı açık olmalı)
require('dotenv').config();
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const pool = require('../db/pool');
const kayitIzle = require('./kayit-temizle');
const ia = require('../lib/iceaktar');
const { girisYap } = require('./yardimci/yonetim');

const KOK = path.join(__dirname, '..');
let ortak;
let kayitTemizle = async () => {};
async function yonetici() {
  if (!ortak) { kayitTemizle = await kayitIzle(pool); ortak = await girisYap(); }
  return ortak;
}
after(async () => { await kayitTemizle(); await pool.end(); });

// ---- 1) CSV: başlıktan fazla hücre ----
const oku = (metin) => ia.csvOku(Buffer.from(metin, 'utf8'));

test('1: fotograflar son sütunsa tırnaksız ";" ile bölünen adlar fotoğraf listesine katılır', () => {
  const o = oku('yil;sehir;musteri;etkinlik;tur;aciklama;fotograflar\r\n2020;İzmir;Firma;;fuar;;a.jpg;b.jpg;c.jpg\r\n');
  assert.ifError(o.hata);
  assert.deepStrictEqual(ia.fotoAdlari(o.satirlar[0].alanlar.fotograflar), ['a.jpg', 'b.jpg', 'c.jpg']);
  assert.ok(!o.satirlar[0].fazlaSutun);
});

test('1: ayırıcı "," olan CSV\'de de fazla hücreler fotoğraf adıdır; sondaki boş hücreler zararsız', () => {
  const o = oku('musteri,tur,fotograflar\nFirma,fuar,a.jpg,b.jpg\nİkinci,fuar,c.jpg,,\n');
  assert.deepStrictEqual(ia.fotoAdlari(o.satirlar[0].alanlar.fotograflar), ['a.jpg', 'b.jpg']);
  assert.deepStrictEqual(ia.fotoAdlari(o.satirlar[1].alanlar.fotograflar), ['c.jpg']);
});

test('1: fotograflar son sütun DEĞİLSE fazla hücreli satır açık hatayla gösterilir', () => {
  const o = oku('musteri;fotograflar;tur\r\nFirma;a.jpg;b.jpg;fuar\r\nİkinci;c.jpg;fuar\r\nÜçüncü;d.jpg;fuar;;\r\n');
  const [fazla, iyi, bosSon] = ia.satirlariDenetle(o.satirlar, [{ anahtar: 'fuar', ad: 'Fuar' }], ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg']);
  assert.match(fazla.hatalar[0], /Fazla sütun: fotoğraf adlarını \| ile ayırın ya da tırnağa alın/);
  assert.deepStrictEqual(iyi.hatalar, []);
  assert.deepStrictEqual(bosSon.hatalar, []);
});

test('1: son sütun fotograflar değilse (tanınmayan sütun sonda) fazlalık fotoğrafa katılmaz, hata olur', () => {
  const o = oku('musteri;tur;fotograflar;not\r\nFirma;fuar;a.jpg;b.jpg;x\r\n');
  assert.strictEqual(o.satirlar[0].alanlar.fotograflar, 'a.jpg');
  assert.ok(o.satirlar[0].fazlaSutun);
});

test('1: örnek CSV ve sayfadaki yardım "|" ayırıcısını önerir', async () => {
  const ornek = ia.ornekCsv([{ ad: 'Fuar' }]);
  assert.match(ornek, /izmir-1\.jpg\|izmir-2\.jpg/);
  assert.doesNotMatch(ornek, /\.jpg;/, 'örnekte ";" ile ayrılmış fotoğraf adı yok');
  const { ajan } = await yonetici();
  const s = await ajan.get('/yonetim/iceaktar').expect(200);
  assert.match(s.text, /<code>stant-1\.jpg\|stant-2\.jpg<\/code>/);
  assert.doesNotMatch(s.text, /stant-1\.jpg;stant-2\.jpg/);
});

// ---- 3) Kapak fotoğrafı etiketi ----
test('3: yeni çalışmada kapak zorunlu görünmez; yardım gerçek kuralı söyler', async () => {
  const { ajan } = await yonetici();
  const s = (await ajan.get('/yonetim/projeler/yeni').expect(200)).text;
  const etiket = s.match(/<label for="gorsel">([\s\S]*?)<\/label>/)[1];
  assert.strictEqual(etiket.trim(), 'Kapak fotoğrafı');
  assert.match(s, /id="gorsel-yardim">Boş bırakırsanız galerinin ilk fotoğrafı kapak olur; en az bir fotoğraf gerekli\./);
});

// ---- 2) ve 4) istemci davranışı: public/js/yonetim.js sahte DOM ile çalıştırılır ----
function sahteOge({ id = '', name = '', type = 'text', nit = {}, sinif = [], ust = null } = {}) {
  const siniflar = new Set(sinif);
  const e = {
    id, name, type, hidden: false, nit: { ...nit }, parentElement: ust, siniflar,
    getAttribute: (a) => (a in e.nit ? e.nit[a] : null),
    setAttribute: (a, v) => { e.nit[a] = String(v); },
    removeAttribute: (a) => { delete e.nit[a]; },
    classList: { contains: (c) => siniflar.has(c), remove: (c) => siniflar.delete(c), add: (c) => siniflar.add(c) },
    closest: (s) => {
      for (let n = e; n; n = n.parentElement) if (s.split(',').some((x) => n.siniflar.has(x.trim().slice(1)))) return n;
      return null;
    },
  };
  return e;
}
function calistir({ idler = {}, secici = {}, yol = '/yonetim/projeler', sorgu = '' } = {}) {
  const dinleyiciler = {};
  const gecmis = [];
  const history = { state: null, replaceState: (d, b, adres) => gecmis.push(adres) };
  const document = {
    documentElement: { dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false } },
    querySelector: (s) => secici[s] || null,
    querySelectorAll: () => [],
    getElementById: (id) => idler[id] || null,
    addEventListener: (t, fn) => { (dinleyiciler[t] = dinleyiciler[t] || []).push(fn); },
  };
  vm.runInNewContext(fs.readFileSync(path.join(KOK, 'public', 'js', 'yonetim.js'), 'utf8'), {
    document, window: { matchMedia: () => ({ matches: false, addEventListener() {} }), addEventListener() {}, history },
    location: { hash: '', pathname: yol, search: sorgu },
    history,
    setTimeout: () => 0, setInterval: () => 0,
  }, { filename: 'yonetim.js' });
  return { yaz: (hedef, tur = 'input') => (dinleyiciler[tur] || []).forEach((fn) => fn({ type: tur, target: hedef })), gecmis };
}

test('2: alan düzeltilince hata metni gizlenir, aria-invalid ve kırmızı çerçeve kalkar; diğer alan kalır', () => {
  const kutu = sahteOge({ sinif: ['alan', 'hatali'] });
  const musteri = sahteOge({ id: 'musteri', name: 'musteri', ust: kutu, nit: { 'aria-invalid': 'true', 'aria-describedby': 'musteri-hata' } });
  const hata = sahteOge({ id: 'musteri-hata', ust: kutu });
  const digerKutu = sahteOge({ sinif: ['alan', 'hatali'] });
  const diger = sahteOge({ id: 'yil', name: 'yil', ust: digerKutu, nit: { 'aria-invalid': 'true' } });
  const digerHata = sahteOge({ id: 'yil-hata', ust: digerKutu });
  const d = calistir({ idler: { 'musteri-hata': hata, 'yil-hata': digerHata } });
  d.yaz(musteri);
  assert.strictEqual(hata.hidden, true);
  assert.strictEqual(musteri.getAttribute('aria-invalid'), null);
  assert.strictEqual(musteri.getAttribute('aria-describedby'), null);
  assert.ok(!kutu.siniflar.has('hatali'));
  assert.strictEqual(digerHata.hidden, false);
  assert.strictEqual(diger.getAttribute('aria-invalid'), 'true');
  assert.ok(digerKutu.siniflar.has('hatali'));
});

test('2: dosya seçimi (change) gorsel hatasını temizler; yardım metni bağlantısı korunur', () => {
  const kutu = sahteOge({ sinif: ['alan', 'hatali'] });
  const gorsel = sahteOge({ id: 'gorsel', name: 'gorsel', ust: kutu, nit: { 'aria-invalid': 'true', 'aria-describedby': 'gorsel-yardim gorsel-hata' } });
  const hata = sahteOge({ id: 'gorsel-hata', ust: kutu });
  const d = calistir({ idler: { 'gorsel-hata': hata } });
  d.yaz(gorsel, 'change');
  assert.strictEqual(hata.hidden, true);
  assert.strictEqual(gorsel.getAttribute('aria-invalid'), null);
  assert.strictEqual(gorsel.getAttribute('aria-describedby'), 'gorsel-yardim');
});

test('2: radyo grubu (tür) hatası, id\'si olmayan seçeneğe basınca alan adıyla bulunur', () => {
  const grup = sahteOge({ id: 'tur', sinif: ['y-cal-tur', 'hatali'] });
  const radyo = sahteOge({ name: 'tur', type: 'radio', ust: grup });
  const hata = sahteOge({ id: 'tur-hata', ust: grup });
  const d = calistir({ idler: { 'tur-hata': hata } });
  d.yaz(radyo, 'change');
  assert.strictEqual(hata.hidden, true);
  assert.ok(!grup.siniflar.has('hatali'));
});

test('2: hatası olmayan alana yazınca hiçbir şey değişmez', () => {
  const kutu = sahteOge({ sinif: ['alan'] });
  const sehir = sahteOge({ id: 'sehir', name: 'sehir', ust: kutu, nit: { 'aria-describedby': 'sehir-yardim' } });
  const d = calistir();
  d.yaz(sehir);
  assert.strictEqual(sehir.getAttribute('aria-describedby'), 'sehir-yardim');
});

// ---- Kalan işler: (a) vitrin seçicisi (id'siz alan), (b) galeri seçimi kapak hatasını temizler ----
test('2a: vitrin seçicisi değişince (y-alan-degisti) içinde bulunduğu yuvanın hatası kalkar; arama kutusuna yazmak kaldırmaz', () => {
  const form = sahteOge({});
  const yuva = sahteOge({ id: 'yuva_fuar', ust: form, nit: { 'aria-describedby': 'yuva_fuar-hata' } });
  const secici = sahteOge({ ust: yuva });
  const ara = sahteOge({ id: 'yuva_fuar-ara', type: 'search', ust: secici });
  const hata = sahteOge({ id: 'yuva_fuar-hata', ust: yuva });
  const digerYuva = sahteOge({ id: 'yuva_stand', ust: form });
  const digerHata = sahteOge({ id: 'yuva_stand-hata', ust: digerYuva });
  const d = calistir({ idler: { 'yuva_fuar-hata': hata, 'yuva_stand-hata': digerHata, yuva_fuar: yuva, yuva_stand: digerYuva } });
  d.yaz(ara);
  assert.strictEqual(hata.hidden, false, 'aramak seçimi değiştirmez');
  d.yaz(secici, 'y-alan-degisti');
  assert.strictEqual(hata.hidden, true);
  assert.strictEqual(yuva.getAttribute('aria-describedby'), null);
  assert.strictEqual(digerHata.hidden, false, 'öbür yuvanın hatası kalır');
});

test('2b: data-hata-temizle: galeri fotoğrafı seçilince kapak alanının hatası da kalkar; boş seçim (vazgeç) kaldırmaz', () => {
  const kapakKutu = sahteOge({ sinif: ['alan', 'hatali'] });
  const gorsel = sahteOge({ id: 'gorsel', type: 'file', ust: kapakKutu, nit: { 'aria-invalid': 'true', 'aria-describedby': 'gorsel-yardim gorsel-hata' } });
  const gorselHata = sahteOge({ id: 'gorsel-hata', ust: kapakKutu });
  const galeriKutu = sahteOge({ sinif: ['alan'] });
  const fotolar = sahteOge({ id: 'fotolar', type: 'file', ust: galeriKutu, nit: { 'data-hata-temizle': 'gorsel' } });
  const d = calistir({ idler: { 'gorsel-hata': gorselHata, gorsel } });
  fotolar.files = [];
  d.yaz(fotolar, 'change');
  assert.strictEqual(gorselHata.hidden, false, 'dosya seçilmeden kapanan pencere hatayı kaldırmaz');
  fotolar.files = [{ name: 'a.jpg' }];
  d.yaz(fotolar, 'change');
  assert.strictEqual(gorselHata.hidden, true);
  assert.strictEqual(gorsel.getAttribute('aria-invalid'), null);
  assert.strictEqual(gorsel.getAttribute('aria-describedby'), 'gorsel-yardim');
  assert.ok(!kapakKutu.siniflar.has('hatali'));
});

test('2a/2b: sunucu işaretlemesi — vitrin 422 hata metni <alan>-hata id\'li ve yuvaya bağlı; galeri girdisi kapak hatasını temizler', async () => {
  const { ajan, jeton } = await yonetici();
  const yok = 2147483000;
  const hero = { _csrf: jeton };
  const yuvalar = require('../lib/vitrin').YUVALAR;
  for (const y of yuvalar) hero['odak_' + y.k] = '50';
  hero['yuva_' + yuvalar[0].k] = String(yok);
  const h = await ajan.post('/yonetim/vitrin/hero').type('form').send(hero);
  assert.strictEqual(h.status, 422);
  const a0 = 'yuva_' + yuvalar[0].k;
  assert.match(h.text, new RegExp(`<fieldset[^>]*id="${a0}"[^>]*aria-describedby="${a0}-hata"`));
  assert.match(h.text, new RegExp(`<p class="alan-hata" id="${a0}-hata">`));
  assert.doesNotMatch(h.text, /<p class="alan-hata">/, 'id\'siz hata metni kalmadı');

  const turler = require('../lib/vitrin').TEKLIF_TURLERI;
  const t = await ajan.post('/yonetim/vitrin/teklif').type('form')
    .send({ _csrf: jeton, teklif_turleri: turler.map((x) => x.k).join(','), ['tur_' + turler[0].k]: String(yok) });
  assert.strictEqual(t.status, 422);
  const t0 = 'tur_' + turler[0].k;
  assert.match(t.text, new RegExp(`<fieldset[^>]*id="${t0}"[^>]*aria-describedby="${t0}-hata"`));
  assert.match(t.text, new RegExp(`<p class="alan-hata" id="${t0}-hata">`));
  assert.doesNotMatch(t.text, /<p class="alan-hata">/);

  const s = (await ajan.get('/yonetim/projeler/yeni').expect(200)).text;
  assert.match(s, /<input id="fotolar"[^>]*data-hata-temizle="gorsel"/);
  // vitrin.js seçici değişince olayı yayar
  const v = fs.readFileSync(path.join(KOK, 'public', 'js', 'vitrin.js'), 'utf8');
  assert.match(v, /dispatchEvent\(new CustomEvent\('y-alan-degisti', \{ bubbles: true \}\)\)/);
});

test('4: hata özetli POST adresinde adres çubuğuna formun GET adresi yazılır', () => {
  const ozet = { '[data-hata-ozet]': { focus() {} } };
  for (const [yol, sorgu, beklenen] of [
    ['/yonetim/projeler', '', '/yonetim/projeler/yeni'],
    ['/yonetim/projeler/12', '', '/yonetim/projeler/12/duzenle'],
    ['/yonetim/hesap/sifre', '', '/yonetim/hesap'],
    ['/yonetim/turler/fuar', '', '/yonetim/turler'],
    ['/yonetim/vitrin/hero', '', '/yonetim/vitrin?liste=hero'],
    ['/yonetim/teklifler/7', '?durum=yeni', '/yonetim/teklifler/7?durum=yeni'],
  ]) assert.deepStrictEqual(calistir({ secici: ozet, yol, sorgu }).gecmis, [beklenen], yol);
  // Hata özeti yoksa dokunulmaz; saklama onayı adımı (aynı işaret) listede değildir
  assert.deepStrictEqual(calistir({ yol: '/yonetim/projeler' }).gecmis, []);
  assert.deepStrictEqual(calistir({ secici: ozet, yol: '/yonetim/hesap/saklama' }).gecmis, []);
});

test('4: 422 yanıtlarında istemcinin baktığı hata özeti var; şifre geri doldurulmaz', async () => {
  const { ajan, jeton } = await yonetici();
  const p = await ajan.post('/yonetim/projeler').field('_csrf', jeton).field('musteri', 'X').field('tur', 'fuar');
  assert.strictEqual(p.status, 422);
  assert.match(p.text, /data-hata-ozet/);
  const s = await ajan.post('/yonetim/hesap/sifre').type('form')
    .send({ _csrf: jeton, mevcut: 'gizli-eski-sifre-1', yeni: 'kisa-9x', yeni_tekrar: 'baska-9x' });
  assert.strictEqual(s.status, 422);
  assert.match(s.text, /data-hata-ozet/);
  assert.doesNotMatch(s.text, /gizli-eski-sifre-1|kisa-9x|baska-9x/);
});
