// Çalışmalar yerinde güncelleme (public/js/calismalar-yerinde.js): istemci, sunucunun tam sayfa yanıtından bölgeleri alır.
// Sunucu tarafı sözleşme: her süzgeçli yanıt aynı iskeleti taşır (bölgeler, öğe sayıları, sıralar), yerinde güncelleme buna güvenir;
// yapı tutmazsa istemci tam gezinmeye düşer. Tarayıcı davranışı: docs/ai/tasarim/calismalar-yerinde-test.py (Playwright).
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { test, after } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const app = require('../app');
const pool = require('../db/pool');

const KOK = path.join(__dirname, '..');
const oku = (...p) => fs.readFileSync(path.join(KOK, ...p), 'utf8');
const say = (html, desen) => (html.match(desen) || []).length;

after(async () => { await pool.end(); });

// İskelet: istemcinin eşlediği öğelerin sayısı ve sırası
function iskelet(html) {
  return {
    levha: say(html, /<a class="tur-levha/g),
    yilLi: say(html, /<li style="--h:/g),
    ilVeri: say(html, /<a class="il-veri/g),
    yay: say(html, /<path class="h-yay/g),
    isaret: say(html, /<a class="h-isaret/g),
    dokun: say(html, /<a class="h-dokun/g),
    serit: say(html, /<a class="hi-il/g),
    kodlar: [...html.matchAll(/<a class="hi-il[^"]*" href="[^"]*" data-kod="(\d+)"/g)].map((m) => m[1]).join(','),
    bolgeler: ['data-yerinde', 'data-sonuc-govde', 'data-sonuc-ust', 'data-suzgec-duyuru', 'data-suzgec', 'id="suzgec-baslik"', 'id="ks-yil-ad"', 'id="s-sehir"']
      .map((a) => say(html, new RegExp(a.replace(/[-"=]/g, '\\$&'), 'g'))).join(','),
  };
}

test('yerinde 1: işaretler — bölge, sonuç gövdesi (kartlar + sayfalama), duyuru alanı, betik; duyuru açılışta sessiz', async () => {
  const r = await request(app).get('/calismalar');
  assert.strictEqual(r.status, 200);
  assert.match(r.text, /<section class="levha z-alu calismalar" data-yerinde>/);
  assert.match(r.text, /<p class="gizli" role="status" aria-live="polite" aria-atomic="true" data-suzgec-duyuru><\/p>/, 'aria-live alanı boş (açılışta sessiz)');
  const govde = r.text.match(/<div class="sonuc-govde" data-sonuc-govde>([\s\S]*?)\n    <\/div>\n  <\/div>\n<\/section>/);
  assert.ok(govde, 'sonuç gövdesi bölgenin sonunda kapanır');
  assert.match(govde[1], /<ul class="izgara">/);
  assert.match(govde[1], /<nav class="sayfalama/, 'sayfalama gövdenin içinde (birlikte değişir)');
  assert.doesNotMatch(r.text.split('data-sonuc-govde')[0].split('data-sonuc-ust')[1], /izgara|sayfalama/, 'sonuç satırı (Izgara/Liste) gövdenin dışında: odak korunur');
  assert.strictEqual(say(r.text, /\/js\/calismalar-yerinde\.js/g), 1, 'betik bir kez');
  assert.match(r.text, /<p class="sonuc-sayisi">/, 'sonuç sayısı yazısı (başlık altında) güncellenir');
});

test('yerinde 2: her süzgeç / görünüm / sayfa yanıtı aynı iskeleti taşır (istemci öğe çiftlerine güvenir)', async () => {
  const ilk = (await request(app).get('/calismalar')).text;
  const ref = iskelet(ilk);
  assert.ok(ref.levha >= 2 && ref.yilLi >= 2 && ref.ilVeri >= 1, 'veri var (' + JSON.stringify(ref) + ')');
  const turler = [...ilk.matchAll(/class="tur-levha" href="\/calismalar\?tur=([^&#"]+)#suzgec"/g)].map((m) => m[1]);
  const yillar = [...ilk.matchAll(/class="ks-dugum" href="\/calismalar\?yil=(\d{4})#suzgec"/g)].map((m) => m[1]);
  const iller = [...ilk.matchAll(/class="hi-il" href="\/calismalar\?sehir=([^&#"]+)#harita"/g)].map((m) => m[1]);
  assert.ok(turler.length && yillar.length && iller.length);
  const adresler = [
    ...turler.map((t) => '?tur=' + t), ...yillar.map((y) => '?yil=' + y), ...iller.map((s) => '?sehir=' + s),
    '?gorunum=liste', '?sayfa=2', '?sayfa=3&tur=' + turler[0], '?q=zzzyokzzz', '?yil_min=2012&yil_max=2014', '?sehir=' + iller[0] + '&yil=' + yillar[0] + '&gorunum=liste',
  ];
  for (const a of adresler) {
    const r = await request(app).get('/calismalar' + a);
    assert.strictEqual(r.status, 200, a);
    assert.deepStrictEqual(iskelet(r.text), ref, 'iskelet aynı: ' + a);
  }
});

test('yerinde 3: süzgeçli yanıtta gizli alanlar, il listesi ve etkin etiketi sunucuda doğru (istemci bunları yanıttan alır)', async () => {
  const r = await request(app).get('/calismalar?tur=fuar&gorunum=liste&q=a&sehir=' + encodeURIComponent('İzmir'));
  assert.strictEqual(r.status, 200);
  assert.match(r.text, /<input type="hidden" name="tur" value="fuar">/);
  assert.match(r.text, /<input type="hidden" name="gorunum" value="liste">/);
  assert.match(r.text, /<option selected>İzmir<\/option>/, 'il listesinde seçili');
  assert.match(r.text, /<input id="s-q" type="search" name="q" value="a"/);
  assert.match(r.text, /ks-etkin"> · 3 etkin/);
  assert.match(r.text, /<a class="ks-temizle" href="\/calismalar\?gorunum=liste#suzgec">/);
});

test('yerinde 4: erken.js yükleyiciyi bu bölgede açmaz; site.js form gönderimi submit olayını üretir; harita.js yenileme olayını dinler', () => {
  const erken = oku('public', 'js', 'erken.js');
  assert.match(erken, /data-yerinde/, 'yükleyici hariç tutma yolu');
  assert.match(erken, /!yerinde\(a, a\)/, 'aynı sayfa bağlantılarında yükleyici açılmaz');
  assert.match(erken, /!yerinde\(e\.target\)/, 'bölge formunda yükleyici açılmaz');
  assert.match(erken, /w\.yukleyici = \{ git: git \}/, 'tam gezinmeye düşünce yükleyici açılabilir');
  const site = oku('public', 'js', 'site.js');
  assert.match(site, /requestSubmit/);
  assert.strictEqual(say(site.slice(site.indexOf('function suzgec()'), site.indexOf('seritler()')), /form\.submit\(\)/g), 1, 'form.submit() yalnız requestSubmit yoksa yedek');
  assert.match(oku('public', 'js', 'harita.js'), /addEventListener\('harita-yenile'/);
  const js = oku('public', 'js', 'calismalar-yerinde.js');
  for (const parca of ['pushState', 'popstate', 'DOMParser', 'AbortController', 'location.assign', 'aria-busy', 'prefers-reduced-motion']) assert.ok(js.includes(parca), parca);
  assert.doesNotMatch(js, /innerHTML\s*=/, 'HTML dizgesi yazılmaz: düğümler içe aktarılır');
  const css = oku('public', 'css', 'calismalar.css');
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{\s*\.sonuc-govde \{ transition: opacity/, 'bekleme / gelme geçişi yalnız harekete izin varsa');
  assert.match(css, /\.ks-cubuk \{ animation:[^}]*height 420ms/, 'çubuk yüksekliği yumuşak geçer');
});

test('yerinde 9: boş sonuç temizle bağlantısı ayırt edilir; iptalde form eşitlenir; zamanlayıcılar yenisinde temizlenir', async () => {
  const bos = await request(app).get('/calismalar?q=zzzyokzzz');
  assert.match(bos.text, /<a class="bag-ok" href="[^"]*" data-bos-temizle aria-label="Filtreleri temizle[^"]*">Filtreleri temizle<\/a>/);
  const js = oku('public', 'js', 'calismalar-yerinde.js');
  assert.match(js, /data-bos-temizle/, 'odak kaydı boş sonuç bağlantısını sayfalamadan ayırır');
  assert.match(js, /function iptal\(\)[^\n]*formuEsle\(\)/, 'iptal form kontrollerini son uygulanan duruma döndürür');
  assert.match(js, /clearTimeout\(gelenZaman\)/);
  assert.match(js, /clearTimeout\(duyuruZaman\)/);
});
