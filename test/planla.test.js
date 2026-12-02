// 3D Truss Planlayıcı testleri: parça bölme, kalıp hesapları, fiyat / stok satırları, açık-kapalı anahtarı,
// planın teklif sayfasına ve teklif kaydına aktarımı, yönetim ayar sayfası.
// Ayarlar testten önce saklanır, sonunda olduğu gibi geri yazılır; test planları ve teklifleri silinir.
require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const app = require('../app');
const pool = require('../db/pool');
const P = require('../lib/planlayici');
const H = require('../public/js/planla-hesap.js');

const ETIKET = 'TEST-planla-' + Date.now();
const BOYLAR = [3, 2.5, 2, 1.5, 1, 0.5];
let eskiAyar = null;
const planlar = [];

before(async () => {
  await require('../db/goc')(); // tablo yoksa kur (test veritabanı)
  eskiAyar = (await pool.query('SELECT * FROM planlayici_ayarlar WHERE id = 1')).rows[0];
});

after(async () => {
  if (eskiAyar) {
    await pool.query(
      `UPDATE planlayici_ayarlar SET acik = $1, profiller = $2, boylar = $3, stok_metretul = $4, metretul_fiyat = $5,
         kurulum_ucreti = $6, para_notu = $7, varsayilan = $8, guncelleme = $9 WHERE id = 1`,
      [eskiAyar.acik, JSON.stringify(eskiAyar.profiller), JSON.stringify(eskiAyar.boylar), eskiAyar.stok_metretul,
        eskiAyar.metretul_fiyat, eskiAyar.kurulum_ucreti, eskiAyar.para_notu, eskiAyar.varsayilan, eskiAyar.guncelleme]);
  }
  if (planlar.length) await pool.query('DELETE FROM planlayici_planlar WHERE id = ANY($1)', [planlar]);
  await pool.query('DELETE FROM teklifler WHERE ad_soyad LIKE $1', [ETIKET + '%']);
  await pool.end();
});

// Ayarı doğrudan yazar ve önbelleği boşaltır
async function ayarla(d) {
  const a = await P.ayarlar({ taze: true });
  await P.ayarKaydet({ acik: a.acik, profiller: a.profiller, boylar: a.boylar, stok: a.stok, metretulFiyat: a.metretulFiyat,
    kurulumUcreti: a.kurulumUcreti, paraNotu: a.paraNotu, ...d });
}
function yarin() { return new Date(Date.now() + 86400000).toISOString().slice(0, 10); }

// ---------- Parça bölme ----------

test('parça bölme: 7 m → 3 + 3 + 1 (en az parça, büyük parça önce)', () => {
  assert.deepStrictEqual(H.parcalaraBol(7, BOYLAR), { parcalar: [3, 3, 1], toplam: 7, fazla: 0 });
  assert.deepStrictEqual(H.parcalaraBol(6, BOYLAR).parcalar, [3, 3]);
  assert.deepStrictEqual(H.parcalaraBol(10, BOYLAR).parcalar, [3, 3, 3, 1]);
});

test('parça bölme: 0,5 m kesirleri ve tutturulamayan uzunluk', () => {
  assert.deepStrictEqual(H.parcalaraBol(0.5, BOYLAR).parcalar, [0.5]);
  assert.deepStrictEqual(H.parcalaraBol(12.5, BOYLAR).parcalar.reduce((a, b) => a + b, 0), 12.5);
  assert.strictEqual(H.parcalaraBol(12.5, BOYLAR).parcalar.length, 5);
  assert.deepStrictEqual(H.parcalaraBol(3.5, BOYLAR).parcalar, [3, 0.5]);
  // 2,7 m boylarla tam tutmaz → en yakın büyük uzunluk (3 m), fazlası raporlanır
  assert.deepStrictEqual(H.parcalaraBol(2.7, BOYLAR), { parcalar: [3], toplam: 3, fazla: 0.3 });
  // boy listesi 0,5'siz: 6,5 m → 7 m (3 + 3 + 1), 0,5 m fazla
  assert.deepStrictEqual(H.parcalaraBol(6.5, [1, 2, 3]), { parcalar: [3, 3, 1], toplam: 7, fazla: 0.5 });
  // sıralanmamış, tekrarlı, metin ve geçersiz boylar temizlenir
  assert.deepStrictEqual(H.boylariDuzenle(['1,5', 3, 3, 0, -1, 'x', 20]), [3, 1.5]);
});

test('parça bölme: boy listesi boşken null; hesapta parça listesi gizli', () => {
  assert.strictEqual(H.parcalaraBol(7, []), null);
  assert.strictEqual(H.parcalaraBol(7, undefined), null);
  const h = H.hesapla('kale', { en: 6, yukseklik: 4 }, { boylar: [] });
  assert.strictEqual(h.boyTanimsiz, true);
  assert.deepStrictEqual(h.parcalar, []);
  assert.strictEqual(h.metretul, 14); // metretül yine hesaplanır
});

// ---------- Kalıp hesapları ----------

test('metretül: her kalıp için formül, blok / plaka / kule sayıları', () => {
  const a = { boylar: BOYLAR };
  const duz = H.hesapla('duz', { en: 7 }, a);
  assert.strictEqual(duz.metretul, 7);
  assert.deepStrictEqual([duz.koseBlok, duz.ayakPlakasi, duz.kule, duz.ekYeri], [0, 0, 0, 2]);

  const kale = H.hesapla('kale', { en: 6, yukseklik: 4 }, a); // 2 × 4 + 6
  assert.strictEqual(kale.metretul, 14);
  assert.deepStrictEqual([kale.koseBlok, kale.ayakPlakasi, kale.kule], [2, 2, 0]);
  assert.deepStrictEqual(kale.parcalar, [{ boy: 3, adet: 4 }, { boy: 1, adet: 2 }]);

  const cer = H.hesapla('cerceve', { en: 6, boy: 4, yukseklik: 3 }, a); // 4 × 3 + 2 × (6 + 4)
  assert.strictEqual(cer.metretul, 32);
  assert.deepStrictEqual([cer.koseBlok, cer.ayakPlakasi, cer.kule], [4, 4, 0]);

  const sahne = H.hesapla('sahne', { en: 10, boy: 8, yukseklik: 6 }, a); // 4 × 6 + 2 × (10 + 8)
  assert.strictEqual(sahne.metretul, 60);
  assert.deepStrictEqual([sahne.koseBlok, sahne.ayakPlakasi, sahne.kule], [4, 4, 4]);
  const ortali = H.hesapla('sahne', { en: 10, boy: 8, yukseklik: 6 }, a, { orta: true }); // + 10 m orta kiriş, 2 T blok
  assert.strictEqual(ortali.metretul, 70);
  assert.strictEqual(ortali.koseBlok, 6);
  // orta kiriş yalnız sahne kalıbında
  assert.strictEqual(H.hesapla('cerceve', { en: 6, boy: 4, yukseklik: 3 }, a, { orta: true }).metretul, 32);
  // parça toplamı her kalıpta metretüle eşit (0,5'in katı ölçülerde)
  for (const h of [duz, kale, cer, sahne, ortali]) assert.strictEqual(h.parcaToplam, h.metretul, h.kalip);
});

test('ölçüler: sınırlara çekilir, virgüllü sayı okunur, bilinmeyen kalıp varsayılana düşer', () => {
  assert.deepStrictEqual(H.olculeriDuzenle('kale', { en: '100', yukseklik: '0' }), { en: 20, boy: 0, yukseklik: 2 });
  assert.strictEqual(H.olculeriDuzenle('duz', { en: '7,5' }).en, 7.5);
  assert.strictEqual(H.olculeriDuzenle('duz', { en: 'abc' }).en, H.KALIPLAR.duz.varsayilan.en);
  assert.strictEqual(H.kalipSec('yok'), 'kale');
  assert.strictEqual(H.yuzdeEki(3), '’ü');
  assert.strictEqual(H.yuzdeEki(40), '’ı');
});

test('fiyat: metretül fiyatı boşken null; girilince aralık (KDV hariç bilgi)', () => {
  assert.strictEqual(H.hesapla('kale', { en: 6, yukseklik: 4 }, { boylar: BOYLAR, metretulFiyat: null }).fiyat, null);
  assert.strictEqual(H.hesapla('kale', { en: 6, yukseklik: 4 }, { boylar: BOYLAR, metretulFiyat: '' }).fiyat, null);
  assert.strictEqual(H.hesapla('kale', { en: 6, yukseklik: 4 }, { metretulFiyat: null, kurulumUcreti: 5000 }).fiyat, null);
  // 14 m × 20 ₺ × 2 gün + 1000 = 1560 → 1400–1800 (boy listesi yok: çizimdeki metretül)
  assert.deepStrictEqual(H.hesapla('kale', { en: 6, yukseklik: 4 }, { metretulFiyat: 20, kurulumUcreti: 1000 }, { gun: 2 }).fiyat,
    { alt: 1400, ust: 1800, gun: 2, metre: 14 });
  // Fiyat kiralanan parça metresi üzerinden: tek boy 4 m → 4 m'lik direkler 4 m'lik parçaya, 6 m'lik kiriş 2 × 4 m = 8 m
  const parcali = H.hesapla('kale', { en: 6, yukseklik: 4 }, { boylar: [4], metretulFiyat: 20 }, { gun: 1 });
  assert.ok(parcali.parcaToplam > parcali.metretul, 'parça boyları yüzünden fazla: ' + parcali.parcaToplam);
  assert.strictEqual(parcali.fiyat.metre, parcali.parcaToplam);
  assert.strictEqual(parcali.fiyat.alt, Math.floor(Math.ceil(parcali.parcaToplam) * 20 * 0.9 / 10) * 10);
  assert.match(H.fiyatYazi(parcali), new RegExp(`\\(${Math.ceil(parcali.parcaToplam)} m kiralık parça · KDV hariç, bilgi amaçlı\\)`));
  // Düşük tutarda alt sınır 0'a düşmez: 14 m × 0,5 ₺ = 7 ₺ → 6–9 ₺
  const ucuz = H.hesapla('kale', { en: 6, yukseklik: 4 }, { boylar: BOYLAR, metretulFiyat: 0.5 }, { gun: 1 }).fiyat;
  assert.ok(ucuz.alt > 0 && ucuz.alt <= 7 && ucuz.ust >= 7, JSON.stringify(ucuz));
  // stok: yoksa null, varsa yüzde
  assert.strictEqual(H.hesapla('kale', {}, { stok: null }).stokYuzde, null);
  assert.strictEqual(H.hesapla('kale', { en: 6, yukseklik: 4 }, { stok: 1000 }).stokYuzde, 1);
});

// ---------- Daire / silindir ----------

test('daire: yay sayısı 4’ün katı ve hiçbir yay en uzun düz parçadan uzun değil', () => {
  for (let cap = 2; cap <= 12; cap += 0.5) {
    for (const boylar of [BOYLAR, [4, 2], [1, 0.5], []]) {
      const n = H.yayDilimi(cap, boylar), azami = boylar[0] || 3;
      assert.strictEqual(n % 4, 0, cap + ' m');
      assert.ok(Math.PI * cap / n <= azami + 1e-9, cap + ' m: yay ' + (Math.PI * cap / n));
      assert.ok(n === 4 || Math.PI * cap / (n - 4) > azami, cap + ' m: gereğinden çok yay');
    }
  }
});

test('daire: yalnız halka, ayaklı ve silindir hesabı (metretül, parça, blok, plaka, ek yeri)', () => {
  const a = { boylar: BOYLAR, stok: 1000, metretulFiyat: 20, kurulumUcreti: 1000 };
  const olcu = { cap: 4, yukseklik: 3 }; // çevre 12,566 m; 8 yay × 45°
  const halka = H.hesapla('daire', olcu, a, { tip: 'halka' });
  assert.deepStrictEqual([halka.metretul, halka.koseBlok, halka.ayakPlakasi, halka.ekYeri, halka.parcaSayisi], [12.57, 0, 0, 8, 8]);
  assert.deepStrictEqual(halka.parcalar, [{ boy: 1.57, adet: 8, yay: true, aci: 45 }]);
  assert.deepStrictEqual(halka.olculer, { en: 0, boy: 0, yukseklik: 0, cap: 4 });
  const ayakli = H.hesapla('daire', olcu, a, { tip: 'ayakli' }); // + 4 × 3 m ayak
  assert.deepStrictEqual([ayakli.metretul, ayakli.koseBlok, ayakli.ayakPlakasi, ayakli.ekYeri, ayakli.parcaSayisi], [24.57, 4, 4, 4, 12]);
  const sil = H.hesapla('daire', olcu, a, { tip: 'silindir' }); // iki halka + 4 ayak
  assert.deepStrictEqual([sil.metretul, sil.metretulTam, sil.koseBlok, sil.ayakPlakasi, sil.ekYeri], [37.13, 38, 8, 0, 8]);
  assert.deepStrictEqual(sil.parcalar, [{ boy: 1.57, adet: 16, yay: true, aci: 45 }, { boy: 3, adet: 4 }]);
  assert.strictEqual(sil.kalipAdi, 'Silindir');
  assert.strictEqual(H.parcaYazi(sil.parcalar), '1,57 m yay (45°) × 16, 3 m × 4');
  assert.strictEqual(H.ozet(sil), 'Silindir — çap 4 m, yükseklik 3 m; 37,13 m truss');
  assert.strictEqual(H.ozet(halka), 'Daire halka — çap 4 m; 12,57 m truss');
  for (const h of [halka, ayakli, sil]) {
    assert.strictEqual(h.parcaToplam, h.metretul, h.tip); // yaylar "boy yüzünden fazla" üretmez
    assert.deepStrictEqual([h.stokYuzde, h.fiyat], [null, null]); // yönetimdeki stok / fiyat düz parçalar içindir
    const svg = H.svgCiz(h);
    assert.match(svg, /çap 4 m/);
    assert.doesNotMatch(svg, /NaN|undefined|Infinity/);
  }
  // boy listesi boşken metretül yine hesaplanır, parça listesi gizli
  const bos = H.hesapla('daire', olcu, { boylar: [] }, { tip: 'silindir' });
  assert.deepStrictEqual([bos.metretul, bos.boyTanimsiz, bos.parcalar.length, bos.ekYeri], [37.13, true, 0, 0]);
  // sınırlar ve bilinmeyen tip; tip yalnız dairede
  const sinir = H.hesapla('daire', { cap: '99', yukseklik: '0' }, a, { tip: 'yok' });
  assert.deepStrictEqual([sinir.tip, sinir.olculer.cap, sinir.olculer.yukseklik], ['ayakli', 12, 1]);
  assert.strictEqual(H.hesapla('kale', {}, a, { tip: 'silindir' }).tip, '');
});

test('daire 2B çizim: parça boyu tanımsızken yay ek çizgisi basılmaz', () => {
  const ek = (boylar, tip) => H.svgCiz(H.hesapla('daire', { cap: 4 }, { boylar }, { tip }))
    .match(/<g class="pl-c-ek"[^>]*>(.*?)<\/g>/)[1];
  assert.match(ek(BOYLAR, 'halka'), /<path /);
  for (const tip of ['halka', 'ayakli', 'silindir']) assert.strictEqual(ek([], tip), '', tip);
});

test('kayıtlı plan 2B çizimi: yalnız halka + dolu boy listesi → ek çizgileri var; boy listesi boş → yok', () => {
  const ek = (veri) => P.planNesnesi({ id: 'x', veri, gorsel_var: false, teklif_id: null, olusturma: null }).svg
    .match(/<g class="pl-c-ek"[^>]*>(.*?)<\/g>/)[1];
  const kayit = (boylar) => {
    const h = H.hesapla('daire', { cap: 4 }, { boylar }, { tip: 'halka' });
    return { kalip: 'daire', olculer: h.olculer, orta: h.orta, tip: h.tip, dilim: h.dilim, profil: { ad: 'x', kesit: 30 },
      parcalar: h.parcalar, boyTanimsiz: h.boyTanimsiz };
  };
  const dolu = ek(kayit(BOYLAR));
  assert.strictEqual((dolu.match(/M/g) || []).length, 8);
  assert.strictEqual(ek(kayit([])), '');
});

test('/planla: adresteki gün sayısı fiyat hesaplanmayan dairede de 1–60 arasına çekilir', async () => {
  // dairede fiyat hesaplanmaz; gün alanı (metretül fiyatı tanımlıysa) gizli olarak yine çizilir
  await ayarla({ acik: true, metretulFiyat: 20, kurulumUcreti: null });
  for (const [gun, beklenen] of [['999', '60'], ['-5', '1'], ['abc', '1'], ['4', '4']]) {
    const r = await request(app).get('/planla?kalip=daire&gun=' + gun);
    assert.strictEqual(r.text.match(/id="pl-gun"[^>]*value="([^"]*)"/)[1], beklenen, gun);
  }
});

// ---------- Tarayıcıda saklanan plan ve ilk açılış (public/js/planla-kayit.js) ----------

function kayitBetigi({ depo = new Map(), adres = '', bozukDepo = false, azHareket = false } = {}) {
  const siniflar = new Set();
  const matchMedia = () => ({ matches: azHareket });
  const window = { WebGLRenderingContext() {}, matchMedia, addEventListener() {} };
  const engel = () => { if (bozukDepo) throw new Error('kapalı'); };
  const localStorage = {
    getItem: (k) => { engel(); return depo.has(k) ? depo.get(k) : null; },
    setItem: (k, v) => { engel(); depo.set(k, String(v)); },
    removeItem: (k) => { engel(); depo.delete(k); },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'planla-kayit.js'), 'utf8'), {
    window, localStorage, matchMedia, location: { search: adres }, setTimeout: () => 0,
    HTMLScriptElement: { prototype: { noModule: false } },
    document: { documentElement: { classList: { add: (s) => siniflar.add(s), remove: (s) => siniflar.delete(s) } } },
  });
  return { K: window.PlanlaKayit, depo, siniflar };
}

test('plan kaydı (tarayıcı): sürümlü yazar, geri okur, siler; bozuk / eski veri ve kapalı depolama yok sayılır', () => {
  const plan = { kalip: 'daire', olculer: { cap: 6, yukseklik: 3 }, tip: 'silindir', orta: false, profil: 'X', gun: '2' };
  const { K, depo } = kayitBetigi();
  assert.strictEqual(K.oku(), null);
  K.yaz({ ...plan });
  assert.strictEqual(JSON.parse(depo.get('kt-planla')).v, 1);
  assert.strictEqual(JSON.stringify(K.oku()), JSON.stringify({ ...plan, v: 1 }));
  K.sil();
  assert.strictEqual(depo.size, 0);
  for (const bozuk of ['{bozuk', 'null', '7', '"x"', '{"v":0,"kalip":"duz","olculer":{}}', '{"v":1,"olculer":{}}', '{"v":1,"kalip":"duz"}']) {
    assert.strictEqual(kayitBetigi({ depo: new Map([['kt-planla', bozuk]]) }).K.oku(), null, bozuk);
  }
  const kapali = kayitBetigi({ bozukDepo: true });
  assert.strictEqual(kapali.K.oku(), null);
  assert.doesNotThrow(() => { kapali.K.yaz({ ...plan }); kapali.K.sil(); });
});

test('ilk açılış: kayıt uygulanana dek planlayıcı, 3B beklenirken 2B çizim boyanmaz; adresteki plan önceliklidir', () => {
  const depo = () => new Map([['kt-planla', '{"v":1,"kalip":"duz","olculer":{"en":9}}']]);
  assert.deepStrictEqual([...kayitBetigi({ depo: depo() }).siniflar].sort(), ['pl-3d-bekle', 'pl-kayit-bekle']);
  assert.deepStrictEqual([...kayitBetigi().siniflar], ['pl-3d-bekle']);
  for (const adres of ['?kalip=kale&en=6', '?plan=abc', '?x=1&cap=4']) {
    const s = kayitBetigi({ depo: depo(), adres });
    assert.strictEqual(s.K.geriYuklenecek(), null, adres);
    assert.ok(!s.siniflar.has('pl-kayit-bekle'), adres);
  }
  assert.ok(kayitBetigi({ depo: depo(), adres: '?utm_source=a' }).K.geriYuklenecek());
  // hareket azaltmada 3B yok: 2B çizim hemen görünür
  assert.deepStrictEqual([...kayitBetigi({ azHareket: true }).siniflar], []);
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'planla.css'), 'utf8');
  assert.match(css, /html\.pl-3d-bekle \.pl-2d \{ visibility: hidden; \}/);
  assert.match(css, /html\.pl-kayit-bekle \.pl-uygulama \{ visibility: hidden; \}/);
});

// ---------- Sayfa ----------

test('/planla: beş kalıp, 2D çizim, güvenlik notu; yük kapasitesi yok', async () => {
  await ayarla({ acik: true, metretulFiyat: null, kurulumUcreti: null, stok: 1000 });
  const r = await request(app).get('/planla');
  assert.strictEqual(r.status, 200);
  for (const k of ['duz', 'kale', 'cerceve', 'sahne', 'daire']) assert.match(r.text, new RegExp(`name="kalip" value="${k}"`));
  assert.match(r.text, /class="pl-cizim"/);
  assert.match(r.text, /Bu bir ön plandır; statik ve yük kontrolünü ekibimiz yapar\./);
  assert.doesNotMatch(r.text, /kapasite|taşıma yükü|\bkg\b/i);
  assert.match(r.text, /type="importmap" nonce="/);
  // three.js yerel: betik kaynağı yalnız kendi sitemiz + bu sayfanın importmap nonce'u
  assert.match(r.headers['content-security-policy'], /script-src 'self' 'nonce-[^']+';/);
  assert.doesNotMatch(r.headers['content-security-policy'] + r.text, /jsdelivr/);
  assert.match(r.text, /stoğumuzun ~%\d/);
  assert.strictEqual((r.text.match(/<h1[\s>]/g) || []).length, 1);
  // CSP genişlemesi (nonce) yalnız bu sayfada
  const t = await request(app).get('/teklif');
  assert.doesNotMatch(t.headers['content-security-policy'], /nonce-/);
  // adresle gelen ölçü
  const k = await request(app).get('/planla?kalip=cerceve&en=8&boy=5&yukseklik=3');
  assert.match(k.text, /name="kalip" value="cerceve" checked/);
  assert.match(k.text, /data-h="metretul">38</); // 4×3 + 2×(8+5)
});

test('/planla: fiyat boşken fiyat satırı hiç yok, girilince görünür', async () => {
  await ayarla({ acik: true, metretulFiyat: null, kurulumUcreti: null });
  let r = await request(app).get('/planla');
  assert.doesNotMatch(r.text, /Tahmini:/);
  assert.doesNotMatch(r.text, /data-h="fiyat/);
  assert.doesNotMatch(r.text, /"metretulFiyat":\d/);

  await ayarla({ acik: true, metretulFiyat: 20, kurulumUcreti: 1000, paraNotu: 'Nakliye hariç.' });
  r = await request(app).get('/planla?kalip=kale&en=6&yukseklik=4');
  assert.match(r.text, /Tahmini: 1\.100–1\.500 ₺/); // 14 × 20 × 1 + 1000 = 1280
  assert.match(r.text, /\(\d+(,\d+)? m kiralık parça · KDV hariç, bilgi amaçlı\)/); // sunucu çizimi istemciyle aynı metin
  assert.match(r.text, /Nakliye hariç\./);

  // stok boşsa gösterge gizli
  await ayarla({ stok: null, metretulFiyat: null, kurulumUcreti: null, paraNotu: '' });
  r = await request(app).get('/planla');
  assert.doesNotMatch(r.text, /stoğumuzun/);
});

test('kapalıyken /planla gizli: 404, kayıt kapalı, teklif sayfasında bağlantı yok', async () => {
  await ayarla({ acik: false });
  assert.strictEqual((await request(app).get('/planla')).status, 404);
  assert.strictEqual((await request(app).post('/planla/kaydet').type('form').send({ kalip: 'duz', en: '7' })).status, 404);
  const t = await request(app).get('/teklif');
  assert.strictEqual(t.status, 200);
  assert.doesNotMatch(t.text, /href="\/planla/);
  await ayarla({ acik: true });
  assert.strictEqual((await request(app).get('/planla')).status, 200);
  assert.match((await request(app).get('/teklif')).text, /href="\/planla"/); // tanıtım kartı
});

test('teklif aktarımı: plan kaydı → teklif formu dolu → teklif kaydına bağlı', async () => {
  await ayarla({ acik: true, boylar: BOYLAR, metretulFiyat: null, kurulumUcreti: null });
  // JS'li yol: JSON, sunucu kendi hesaplar (tarayıcının metretülüne güvenmez)
  const k = await request(app).post('/planla/kaydet').set('Accept', 'application/json')
    .send({ kalip: 'sahne', en: '10', boy: '8', yukseklik: '6', orta: true, profil: '0', metretul: 9999 });
  assert.strictEqual(k.status, 201);
  const { id, adres } = k.body;
  planlar.push(id);
  assert.match(id, P.ID_DESENI);
  assert.strictEqual(adres, `/teklif?plan=${id}&metretul=70`);
  // Uzun veri adreste değil: yalnız kimlik + metretül
  assert.ok(adres.length < 60);

  const t = await request(app).get(adres);
  assert.strictEqual(t.status, 200);
  assert.match(t.text, new RegExp(`name="plan_id" value="${id}"`));
  assert.match(t.text, /id="metretul"[^>]*value="70"/);
  assert.match(t.text, /Planlayıcıdaki planım \(No\. \w+\): Sahne çatısı \(orta kirişli\)/);
  assert.match(t.text, /class="beyaz-kart tk-kart tk-ust tk-plan"/);
  assert.match(t.text, new RegExp(`href="/planla\\?plan=${id}"`)); // Planı düzenle
  assert.match(t.text, /Aramayı mı tercih edersiniz\?/); // mevcut kutu korunur
  assert.match(t.text, /Ne olur\?/);

  // Planı düzenle: plan değerleriyle açılır
  const d = await request(app).get('/planla?plan=' + id);
  assert.match(d.text, /name="kalip" value="sahne" checked/);
  assert.match(d.text, /id="pl-orta" type="checkbox" name="orta" value="on" checked/);

  // Teklif gönderilince plan teklife bağlanır
  const g = await request(app).post('/teklif').type('form').send({
    ad_soyad: ETIKET + ' Plan', telefon: '0532 123 45 67', eposta: 'test@example.com', etkinlik_turu: 'Fuar standı',
    sehir: 'Ankara', tarih: yarin(), gun_sayisi: '2', metretul: '70', kvkk: 'on', plan_id: id,
  });
  assert.strictEqual(g.status, 302);
  const teklif = (await pool.query('SELECT id, metretul FROM teklifler WHERE ad_soyad = $1', [ETIKET + ' Plan'])).rows[0];
  assert.strictEqual(teklif.metretul, 70);
  const plan = await P.teklifPlani(teklif.id);
  assert.strictEqual(plan.id, id);
  assert.strictEqual(plan.metretul, 70);
  assert.deepStrictEqual(plan.parcalar, [{ boy: 3, adet: 21 }, { boy: 1, adet: 7 }]);
  // aynı plan ikinci bir teklife bağlanmaz
  assert.strictEqual(await P.teklifeBagla(teklif.id + 100000, id), false);
  // geçersiz kimlik sessizce yok sayılır
  assert.strictEqual(await P.teklifeBagla(teklif.id, "x'; DROP TABLE x;--"), false);
});

test('teklif aktarımı: JS\'siz form POST\'u teklif sayfasına yönlenir; küçük PNG kaydedilir', async () => {
  const r = await request(app).post('/planla/kaydet').type('form').send({ kalip: 'duz', en: '7' });
  assert.strictEqual(r.status, 303);
  const m = r.headers.location.match(/^\/teklif\?plan=([A-Za-z0-9]{10})&metretul=7$/);
  assert.ok(m, r.headers.location);
  planlar.push(m[1]);

  // 1×1 PNG (imzası doğru) kaydedilir ve sunulur; PNG olmayan veri yok sayılır
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const k = await request(app).post('/planla/kaydet').send({ kalip: 'kale', en: '6', yukseklik: '4', gorsel: png });
  planlar.push(k.body.id);
  const img = await request(app).get(`/planla/plan/${k.body.id}.png`);
  assert.strictEqual(img.status, 200);
  assert.strictEqual(img.headers['content-type'], 'image/png');
  const k2 = await request(app).post('/planla/kaydet').send({ kalip: 'kale', gorsel: 'data:image/png;base64,PHN2Zz4=' });
  planlar.push(k2.body.id);
  assert.strictEqual((await request(app).get(`/planla/plan/${k2.body.id}.png`)).status, 404);
  // bilinmeyen plan: teklif sayfası plansız açılır
  const t = await request(app).get('/teklif?plan=yokyokyoky');
  assert.strictEqual(t.status, 200);
  assert.doesNotMatch(t.text, /name="plan_id"/);
});

test('teklif sağ kolonu: ref ile gelen iş kartı', async () => {
  const p = (await pool.query('SELECT id, musteri FROM projeler WHERE gorsel IS NOT NULL ORDER BY id LIMIT 1')).rows[0];
  if (!p) return;
  const r = await request(app).get('/teklif?ref=' + p.id);
  assert.match(r.text, /class="beyaz-kart tk-kart tk-ust tk-is"/);
  assert.match(r.text, new RegExp(`/gorsel/${p.id}\\?boy=kucuk`));
});

test('bu tür kurulumlarımız: yalnız gerçek eşleşme (çerçeve → fuar işleri)', async () => {
  const cer = await P.benzerCalismalar('cerceve', 3);
  for (const p of cer) assert.strictEqual(p.tur, 'fuar');
  assert.ok(cer.length <= 3);
  assert.strictEqual(new Set(cer.map((p) => p.musteri)).size, cer.length); // aynı müşteri tekrarlanmaz
});

test('/planla daire: yapı seçimi, ölçü alanları, Sıfırla; stok ve fiyat gösterilmez; kayıt betiği içerikten önce', async () => {
  await ayarla({ acik: true, boylar: BOYLAR, stok: 1000, metretulFiyat: 20, kurulumUcreti: 1000 });
  const r = await request(app).get('/planla?kalip=daire&tip=silindir&cap=6&yukseklik=3');
  assert.strictEqual(r.status, 200);
  assert.match(r.text, /name="kalip" value="daire" checked/);
  assert.match(r.text, /name="tip" value="silindir" checked/);
  assert.match(r.text, /id="pl-cap" name="cap" min="2" max="12" step="0.1" inputmode="decimal" value="6"/);
  assert.match(r.text, /id="pl-en" [^>]*disabled/);
  assert.match(r.text, /data-h="metretul">49,7</); // 2 × π × 6 + 4 × 3
  assert.match(r.text, /2,36 m yay \(45°\)<\/td><td>16</);
  assert.match(r.text, /data-h="stok-kutu" hidden>/);
  assert.match(r.text, /data-h="fiyat-kutu" hidden>/);
  assert.doesNotMatch(r.text, /stoğumuzun|Tahmini:/);
  assert.match(r.text, /<p class="yardim pl-yay-not" data-h="yay-not">/);
  assert.match(r.text, /data-sifirla>Sıfırla<\/button>/);
  assert.ok(r.text.indexOf('/js/planla-kayit.js') > 0 && r.text.indexOf('/js/planla-kayit.js') < r.text.indexOf('class="planla pl-ekran"'), 'kayıt betiği planlayıcıdan önce');
  assert.doesNotMatch(r.text.match(/<script[^>]*planla-kayit[^>]*>/)[0], /defer|async|module/);
  // yalnız halka: yükseklik alanı kapalı
  const h = await request(app).get('/planla?kalip=daire&tip=halka&cap=5');
  assert.match(h.text, /id="pl-yukseklik" [^>]*disabled/);
  // başka kalıpta yapı seçimi gizli ve gönderilmez
  const k = await request(app).get('/planla?kalip=kale');
  assert.match(k.text, /class="pl-tip" data-tip hidden/);
  assert.match(k.text, /name="tip" value="ayakli" checked disabled/);
  assert.match(k.text, /data-h="yay-not" hidden/);
});

test('daire teklif aktarımı: çap ve yapı kayda, teklif sayfasına ve "Planı düzenle"ye gider', async () => {
  await ayarla({ acik: true, boylar: BOYLAR, metretulFiyat: null, kurulumUcreti: null });
  const k = await request(app).post('/planla/kaydet').set('Accept', 'application/json')
    .send({ kalip: 'daire', tip: 'silindir', cap: '6', yukseklik: '3', profil: '0' });
  assert.strictEqual(k.status, 201);
  planlar.push(k.body.id);
  assert.strictEqual(k.body.adres, '/teklif?plan=' + k.body.id + '&metretul=50');
  const plan = await P.planGetir(k.body.id);
  assert.deepStrictEqual([plan.kalip, plan.tip, plan.dilim, plan.olculer.cap, plan.koseBlok, plan.metretul], ['daire', 'silindir', 8, 6, 8, 49.7]);
  const t = await request(app).get(k.body.adres);
  assert.match(t.text, /Silindir: çap 6 m, yükseklik 3 m/);
  assert.match(t.text, /Parçalar: 2,36 m yay \(45°\) × 16, 3 m × 4\./);
  const d = await request(app).get('/planla?plan=' + k.body.id);
  assert.match(d.text, /name="tip" value="silindir" checked/);
  assert.match(d.text, /data-h="metretul">49,7</);
  // JS'siz form POST'u
  const f = await request(app).post('/planla/kaydet').type('form').send({ kalip: 'daire', tip: 'halka', cap: '4' });
  assert.strictEqual(f.status, 303);
  const m = f.headers.location.match(/^\/teklif\?plan=([A-Za-z0-9]{10})&metretul=13$/);
  assert.ok(m, f.headers.location);
  planlar.push(m[1]);
});

// ---------- Yönetim ----------

test('yönetim /yonetim/planlayici: giriş ister, kaydeder, hatalı girdiyi reddeder', async () => {
  assert.strictEqual((await request(app).get('/yonetim/planlayici')).status, 302);
  const ajan = request.agent(app);
  const jeton = (html) => html.match(/name="_csrf" value="([0-9a-f]{64})"/)[1];
  const giris = await ajan.get('/yonetim/giris');
  const g = await ajan.post('/yonetim/giris').type('form')
    .send({ _csrf: jeton(giris.text), eposta: process.env.ADMIN_EMAIL, sifre: process.env.ADMIN_PASSWORD });
  assert.strictEqual(g.status, 302);
  const s = await ajan.get('/yonetim/planlayici');
  assert.strictEqual(s.status, 200);
  assert.match(s.text, /Planlayıcı sitede açık/);
  const j = jeton(s.text);

  // CSRF'siz kayıt reddedilir
  assert.strictEqual((await ajan.post('/yonetim/planlayici').type('form').send({ acik: 'on' })).status, 403);

  const hatali = await ajan.post('/yonetim/planlayici').type('form')
    .send({ _csrf: j, acik: 'on', boylar: '3; abc', stok: '-5', profil_ad: ['X'], profil_kesit: ['5'] });
  assert.strictEqual(hatali.status, 422);
  assert.match(hatali.text, /Anlaşılamayan boy: abc/);

  const ok = await ajan.post('/yonetim/planlayici').type('form').send({
    _csrf: j, acik: 'on', boylar: '3; 2; 1', stok: '2.000', metretul_fiyat: '25,5', kurulum_ucreti: '',
    profil_ad: ['F34 kare', ''], profil_kesit: ['29', ''], para_notu: 'Not',
  });
  assert.strictEqual(ok.status, 302);
  const a = await P.ayarlar({ taze: true });
  assert.deepStrictEqual(a.boylar, [3, 2, 1]);
  assert.strictEqual(a.stok, 2000);
  assert.strictEqual(a.metretulFiyat, 25.5);
  assert.strictEqual(a.kurulumUcreti, null);
  assert.deepStrictEqual(a.profiller, [{ ad: 'F34 kare', kesit: 29 }]);
  assert.strictEqual(a.varsayilan, false);
  // sitede yeni profil
  assert.match((await request(app).get('/planla')).text, /F34 kare/);

  // kapatınca site gizler
  await ajan.post('/yonetim/planlayici').type('form').send({ _csrf: j, boylar: '3', profil_ad: [''], profil_kesit: [''] });
  assert.strictEqual((await P.ayarlar({ taze: true })).acik, false);
  assert.strictEqual((await request(app).get('/planla')).status, 404);
  // profil yoksa sitede "Standart truss" (açıp bak)
  await ayarla({ acik: true });
  assert.match((await request(app).get('/planla')).text, />Standart truss</);
});

test('P3 yönetim /yonetim/planlayici: boy çipleri, JS kapalıyken metin alanı, profil ekle/kaldır ve canlı önizleme', async () => {
  await ayarla({ acik: true, profiller: [{ ad: '30×30 kare', kesit: 30 }, { ad: '40×40 kare', kesit: 40 }], boylar: [3, 2.5, 2, 1] });
  const ajan = request.agent(app);
  const jeton = (html) => html.match(/name="_csrf" value="([0-9a-f]{64})"/)[1];
  const giris = await ajan.get('/yonetim/giris');
  await ajan.post('/yonetim/giris').type('form')
    .send({ _csrf: jeton(giris.text), eposta: process.env.ADMIN_EMAIL, sifre: process.env.ADMIN_PASSWORD }).expect(302);

  const s = await ajan.get('/yonetim/planlayici');
  assert.strictEqual(s.status, 200);
  // Boy çipleri + JS kapalıyken kullanılacak metin alanı
  assert.match(s.text, /data-boy-liste/);
  assert.match(s.text, /data-boy-kaldir="2\.5"/);
  assert.match(s.text, /data-boy-girdi/);
  assert.match(s.text, /data-boy-ekle/);
  assert.match(s.text, /<input id="boylar" name="boylar" value="3; 2,5; 2; 1"/);
  // Profil ekle/kaldır + JS kapalıyken yedek satırlar
  assert.match(s.text, /data-profil-ekle/);
  assert.match(s.text, /data-profil-kaldir/);
  assert.match(s.text, /<template data-profil-sablon>/);
  assert.match(s.text, /data-profil-yedek/);
  // Canlı önizleme sahnesi (istemci çizimi: planla-hesap.js + onizleme.js + yonetim-planlayici.js)
  assert.match(s.text, /\/yonetim\/onizleme\/kabuk\/plan\?kalip=kale/);
  assert.match(s.text, /sandbox="allow-same-origin"/);
  for (const k of ['kale', 'cerceve', 'duz']) assert.match(s.text, new RegExp(`data-kalip-sec="${k}"`));
  assert.match(s.text, /\/js\/planla-hesap\.js/);
  assert.match(s.text, /\/js\/onizleme\.js/);
  assert.match(s.text, /\/js\/yonetim-planlayici\.js/);
  assert.match(s.text, /\/css\/y-planlayici\.css/);
  assert.match(s.text, /data-izle/);
  assert.doesNotMatch(s.text, /404 döner/, 'teknik hata kodu metni yok');

  // CSS: sabit renk yok; JS kapalıyken metin alanı açık, çipler gizli
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'y-planlayici.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, 'y-planlayici.css sabit renk içermez');
  assert.match(css, /html:not\(\.js\)\s+\.y-pl-cipler-kap\s*\{\s*display:\s*none;/);
  assert.match(css, /html\.js\s+\.y-pl-boylar-metin:not\(\.y-pl-metin-acik\)\s*\{\s*display:\s*none;/);

  // JS kapalıyken metin alanından boy + profil ekle/kaldır (POST)
  const j = jeton(s.text);
  const ekle = await ajan.post('/yonetim/planlayici').type('form').send({
    _csrf: j, acik: 'on', boylar: '4; 2,5; 1', stok: '800',
    profil_ad: ['30×30 kare', '40×40 kare', '50×50 ağır', ''], profil_kesit: ['30', '40', '50', ''],
  });
  assert.strictEqual(ekle.status, 302);
  let a = await P.ayarlar({ taze: true });
  assert.deepStrictEqual(a.boylar, [4, 2.5, 1]);
  assert.strictEqual(a.profiller.length, 3);
  assert.deepStrictEqual(a.profiller[2], { ad: '50×50 ağır', kesit: 50 });

  // Profil kaldır (tek profil bırak) ve boy çıkar
  const kaldir = await ajan.post('/yonetim/planlayici').type('form').send({
    _csrf: j, acik: 'on', boylar: '3; 1', stok: '',
    profil_ad: ['30×30 kare'], profil_kesit: ['30'],
  });
  assert.strictEqual(kaldir.status, 302);
  a = await P.ayarlar({ taze: true });
  assert.deepStrictEqual(a.boylar, [3, 1]);
  assert.deepStrictEqual(a.profiller, [{ ad: '30×30 kare', kesit: 30 }]);
});

// ---- [inceleme] taslak 2 incelemesinde eklenenler ----

test('bağlantılar: açıkken üst menü (masaüstü + mobil panel), ana sayfa hero ve Çalışmalar haritasında /planla; kapalıyken hiçbirinde yok', async () => {
  await ayarla({ acik: true });
  const sayfalar = ['/', '/calismalar', '/hakkimizda', '/iletisim', '/teklif'];
  for (const s of sayfalar) {
    const t = (await request(app).get(s)).text;
    // taslak5: masaüstünde sol menüde değil, sağ kümede telefonun solunda
    assert.doesNotMatch(t.match(/<nav class="ust-menu"[\s\S]*?<\/nav>/)[0], /\/planla/, s + ' sol menüde Planla yok');
    assert.match(t, /<div class="ust-eylem">\s*<span class="ust-menu ust-planla" data-t="Planla"><a href="\/planla"[^>]*>Planla<\/a><\/span>\s*<a class="ust-tel"/, s + ' masaüstü: telefonun solunda');
    assert.match(t, /<ul class="panel-menu">[\s\S]*?<a href="\/planla"[^>]*><span>Planla<\/span>/, s + ' mobil menü');
  }
  assert.match((await request(app).get('/')).text, /class="hero-planla"><a href="\/planla">Kurulumunu planla<\/a>/);
  assert.match((await request(app).get('/planla')).text, /<a href="\/planla" aria-current="page">Planla<\/a>/);

  await ayarla({ acik: false });
  for (const s of [...sayfalar, '/calismalar/' + (await pool.query('SELECT id FROM projeler ORDER BY id LIMIT 1')).rows[0].id, '/kvkk', '/yok-boyle-sayfa']) {
    assert.doesNotMatch((await request(app).get(s)).text, /href="\/planla/, s + ' kapalıyken bağlantı yok');
  }
  await ayarla({ acik: true });
});

test('plan görüntüsü: yalnız 480×320 ve altı PNG kabul edilir (depolama şişirilemez)', () => {
  const png = (en, boy) => {
    const b = Buffer.alloc(80);
    Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(b, 0);
    b.writeUInt32BE(en, 16); b.writeUInt32BE(boy, 20);
    return 'data:image/png;base64,' + b.toString('base64');
  };
  assert.ok(P.pngCoz(png(480, 320)));
  assert.ok(P.pngCoz(png(1, 1)));
  assert.strictEqual(P.pngCoz(png(481, 320)), null);
  assert.strictEqual(P.pngCoz(png(480, 4000)), null);
  assert.strictEqual(P.pngCoz(png(0, 0)), null);
});

test('yönetim teklif ayrıntısı: planlayıcıdan gelen teklifte plan özeti görünür (şablon derlenir)', async () => {
  await ayarla({ acik: true, boylar: BOYLAR });
  const k = await request(app).post('/planla/kaydet').set('Accept', 'application/json')
    .send({ kalip: 'cerceve', en: '6', boy: '4', yukseklik: '3', profil: '0' });
  planlar.push(k.body.id);
  const g = await request(app).post('/teklif').type('form').send({
    ad_soyad: ETIKET + ' Ozet', telefon: '0532 123 45 67', eposta: 'test@example.com', etkinlik_turu: 'Fuar standı',
    sehir: 'Ankara', tarih: yarin(), gun_sayisi: '2', metretul: '32', kvkk: 'on', plan_id: k.body.id,
  });
  assert.strictEqual(g.status, 302);
  const tid = (await pool.query('SELECT id FROM teklifler WHERE ad_soyad = $1', [ETIKET + ' Ozet'])).rows[0].id;
  const ajan = request.agent(app);
  const jeton = (html) => html.match(/name="_csrf" value="([0-9a-f]{64})"/)[1];
  const giris = await ajan.get('/yonetim/giris');
  await ajan.post('/yonetim/giris').type('form').send({ _csrf: jeton(giris.text), eposta: process.env.ADMIN_EMAIL, sifre: process.env.ADMIN_PASSWORD });
  const d = await ajan.get('/yonetim/teklifler/' + tid);
  assert.strictEqual(d.status, 200);
  assert.match(d.text, /Planlayıcıdan gelen plan/);
  assert.match(d.text, /Çerçeve — en 6 m, boy 4 m, yükseklik 3 m; 32 m truss/);
  assert.match(d.text, new RegExp(`<dt>Plan no\.</dt><dd>${k.body.id}</dd>`));
  // girişsiz: plan özeti verisi hazırlanmaz, sayfa giriş ister
  assert.strictEqual((await request(app).get('/yonetim/teklifler/' + tid)).status, 302);
});

test('plan kaydı: metretül fiyatı tanımlı değilken de gün sayısı saklanır ve teklif formuna aktarılır', async () => {
  await ayarla({ acik: true, boylar: BOYLAR, metretulFiyat: null, kurulumUcreti: null });
  const k = await request(app).post('/planla/kaydet').set('Accept', 'application/json')
    .send({ kalip: 'kale', en: '6', yukseklik: '4', profil: '0', gun: '4' });
  assert.strictEqual(k.status, 201);
  planlar.push(k.body.id);
  const plan = await P.planGetir(k.body.id);
  assert.strictEqual(plan.gun, 4);
  const t = await request(app).get(k.body.adres);
  assert.strictEqual(t.status, 200);
  assert.match(t.text, /id="gun_sayisi"[^>]*value="4"/);
  // geçersiz / boş gün null kalır
  const kBos = await request(app).post('/planla/kaydet').set('Accept', 'application/json')
    .send({ kalip: 'kale', en: '6', yukseklik: '4', profil: '0', gun: '' });
  planlar.push(kBos.body.id);
  assert.strictEqual((await P.planGetir(kBos.body.id)).gun, null);
});

test('mobil yatay düzen, ölçü kırpılmaması ve 3B yükseklik etiketi', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'planla.css'), 'utf8');
  const js3d = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'planla-3d.js'), 'utf8');
  // 1) Yatay kısa telefon ekranında 2 sütunlu yan yana + kaydırılabilir düzen
  assert.match(css, /@media \(max-width: 1023\.98px\) and \(min-width: 520px\) and \(max-height: 520px\) and \(orientation: landscape\)/);
  assert.match(css, /html\.js body\.planla-sayfa > header\.ust \{ position: relative; \}/);
  assert.match(css, /grid-template-columns: minmax\(0, 1fr\) clamp\(/);
  // Mevcut mobil düzeltmeler (16px girdi, 44px hedef, 100dvh, <520px iki satır) korunur
  assert.match(css, /font-size: 16px;/);
  assert.match(css, /height: 100vh; height: 100dvh;/);
  assert.match(css, /@media \(max-width: 519\.98px\)/);
  // 2) Sahne üst şeridinde ölçü değeri daralmaz, yalnız kalıp adı kısalır
  assert.match(css, /\.pl-sahne-bilgi strong \{[^}]*flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis;/);
  assert.match(css, /\.pl-sahne-bilgi \[data-sahne-olcu\] \{ flex: none; white-space: nowrap; \}/);
  // 3) 3B yükseklik etiketi "YÜK" değil açık "YÜKS."
  assert.match(js3d, /yukseklik:\s*'YÜKS\.'/);
  assert.doesNotMatch(js3d, /yukseklik:\s*'YÜK'/);
});
