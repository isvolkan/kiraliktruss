// Göçün sağlamlığı (db/goc/007-turler.sql, db/schema.sql, db/goc.js): eski şemalı, farklı adlı CHECK kısıtlı, tuhaf tür
// değerli veritabanında art arda ve EŞZAMANLI çalışma; son türün eşzamanlı silinmesi (routes/yonetim-tur.js turSil).
// Yalnız yerel sunucuda, geçici veritabanlarında çalışır ve sonunda siler; geliştirme verisine dokunmaz.
require('dotenv').config();
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { Client } = require('pg');

const KOK = path.join(__dirname, '..');
const DAMGA = `${Date.now()}_${process.pid}`; // süreç başına benzersiz: aynı anda çalışan başka bir npm test ile veritabanı adı çakışmaz
const KILIT = "hashtext('kiraliktruss:goc')";
const adres = new URL(process.env.DATABASE_URL);
const YEREL = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(adres.hostname);
const GOC = "require('./db/goc')().then(()=>require('./db/pool').end())";
const SQL007 = fs.readFileSync(path.join(KOK, 'db', 'goc', '007-turler.sql'), 'utf8');

// [ham tur değeri, göçten sonra beklenen]. null: "tur-<özet>" biçiminde üretilen ad
const UZUN = 'Uluslararasi Cok Uzun Sahne Ve Isik Sistemi Kurulumu ';
const DEGERLER = [
  ['fuar', 'fuar'], ['Fuar', 'fuar'], [' KURUMSAL ', 'kurumsal'],
  ['Düğün Töreni', 'dugun-toreni'], ['ic_mekan', 'ic-mekan'],
  ['sahne', 'sahne'], ['Sahne', 'sahne'], ['dugun-toreni-2', 'dugun-toreni-2'],
  ['&&', null], ['', null], [UZUN + 'A', null], [UZUN + 'B', null],
];

let bakim;
const veritabanlari = [];
const url = (ad) => { const u = new URL(adres); u.pathname = '/' + ad; return u.toString(); };

before(async () => {
  if (!YEREL) return;
  bakim = new Client({ connectionString: url('postgres') });
  await bakim.connect();
});
after(async () => {
  if (!bakim) return;
  for (const ad of veritabanlari) await bakim.query(`DROP DATABASE IF EXISTS ${ad} WITH (FORCE)`);
  await bakim.end();
});

async function veritabani(ek, kalip) {
  const ad = `kiraliktruss_tur_${ek}_${DAMGA}`;
  await bakim.query(`CREATE DATABASE ${ad}${kalip ? ' TEMPLATE ' + kalip : ''}`);
  veritabanlari.push(ad);
  return ad;
}

async function baglan(ad, is) {
  const c = new Client({ connectionString: url(ad) });
  await c.connect();
  try { return await is(c); } finally { await c.end(); }
}

// Eski şema: tür denetimi başka adlarla (iki CHECK), tabloda tuhaf değerler
async function eskiKur(ad) {
  await baglan(ad, async (c) => {
    await c.query(fs.readFileSync(path.join(__dirname, 'fixtures', 'eski-schema.sql'), 'utf8'));
    await c.query(`ALTER TABLE projeler DROP CONSTRAINT projeler_tur_check;
      ALTER TABLE projeler ADD CONSTRAINT eski_tur_denetimi CHECK (length(tur) < 200);
      ALTER TABLE projeler ADD CONSTRAINT "Tur Listesi 2019" CHECK (tur <> 'yasak')`);
    for (const [i, [tur]] of DEGERLER.entries()) {
      await c.query('INSERT INTO projeler (musteri, etkinlik, tur) VALUES ($1, $2, $3)', ['Müşteri ' + i, 'E', tur]);
    }
  });
}

function calistir(ad, argumanlar) {
  return new Promise((ok) => {
    const p = spawn(process.execPath, argumanlar, {
      cwd: KOK, env: { ...process.env, DATABASE_URL: url(ad), DATABASE_SSL: 'false', ADMIN_EMAIL: 'goc@ornek.invalid', ADMIN_PASSWORD: 'deneme-sifre-1', ADMIN_SIFRE_SIFIRLA: '' },
    });
    let cikti = '';
    p.stdout.on('data', (d) => { cikti += d; });
    p.stderr.on('data', (d) => { cikti += d; });
    p.on('close', (kod) => ok({ kod, cikti }));
  });
}
const basarili = (...sonuclar) => { for (const s of sonuclar) assert.strictEqual(s.kod, 0, s.cikti); };

// Koşul sağlanana dek bekler (en çok 60 sn: yoğun makinede alt süreç açılışı yavaşlayabilir; koşul sağlanınca hemen döner)
async function bekle(kosul, ne) {
  for (let i = 0; i < 1200; i++) {
    if (await kosul()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail('beklenen durum oluşmadı: ' + ne);
}
const bekleyenSayisi = async (c) => {
  await c.query('SELECT pg_stat_clear_snapshot()');
  return (await c.query(
    `SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted AND pid IN (SELECT pid FROM pg_stat_activity WHERE datname = current_database())`)).rows[0].n;
};

// Göç kilidini test tutar; iki iş de kilidin önünde bekleyince bırakılır: gerçekten aynı anda yarışırlar
async function ayniAnda(ad, isler) {
  return baglan(ad, async (c) => {
    await c.query(`SELECT pg_advisory_lock(${KILIT})`);
    const sozler = isler.map((is) => is());
    await bekle(async () => (await bekleyenSayisi(c)) >= isler.length, 'iki iş de göç kilidinde beklemeli');
    await c.query(`SELECT pg_advisory_unlock(${KILIT})`);
    return Promise.all(sozler);
  });
}

const durum = (ad) => baglan(ad, async (c) => ({
  projeler: (await c.query('SELECT musteri, tur FROM projeler ORDER BY id')).rows,
  turler: (await c.query('SELECT anahtar, ad, sira FROM turler ORDER BY anahtar')).rows,
  kisitlar: (await c.query(`SELECT c.contype, c.conname, pg_get_constraintdef(c.oid) AS d FROM pg_constraint c
    WHERE c.conrelid = 'projeler'::regclass AND (c.contype = 'f' OR (c.contype = 'c' AND pg_get_constraintdef(c.oid) ~ '\\mtur\\M'))`)).rows,
}));

function sonDurumuDenetle(d) {
  assert.strictEqual(d.projeler.length, DEGERLER.length, 'hiçbir proje silinmez');
  assert.deepStrictEqual(d.kisitlar, [{ contype: 'f', conname: 'projeler_tur_fkey',
    d: 'FOREIGN KEY (tur) REFERENCES turler(anahtar) ON UPDATE CASCADE ON DELETE RESTRICT' }]);
  const anahtarlar = new Set(d.turler.map((t) => t.anahtar));
  DEGERLER.forEach(([ham, beklenen], i) => {
    const tur = d.projeler[i].tur;
    assert.ok(anahtarlar.has(tur), 'tür tabloda: ' + JSON.stringify(ham));
    assert.match(tur, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(tur.length <= 40);
    if (beklenen) assert.strictEqual(tur, beklenen, JSON.stringify(ham));
  });
  const turu = (ham) => d.projeler[DEGERLER.findIndex(([h]) => h === ham)].tur;
  assert.notStrictEqual(turu(UZUN + 'A'), turu(UZUN + 'B'), 'ilk 40 karakteri aynı iki değer birleşmez');
  const adi = (anahtar) => d.turler.find((t) => t.anahtar === anahtar).ad;
  assert.strictEqual(adi('dugun-toreni'), 'Düğün Töreni', 'görünen ad ham değerden');
  assert.strictEqual(adi(turu('&&')), '&&');
  assert.strictEqual(new Set(d.turler.map((t) => t.ad.toLowerCase())).size, d.turler.length, 'adlar tekil');
}

test('göç: eski şema (farklı adlı CHECK, tuhaf tür değerleri) — art arda iki kez ve eşzamanlı iki kez', { skip: !YEREL }, async () => {
  const kalip = await veritabani('kalip');
  await eskiKur(kalip);
  const art = await veritabani('art', kalip);
  const es = await veritabani('es', kalip);
  const ham = await veritabani('ham', kalip);
  const tohum = await veritabani('tohum', kalip);

  basarili(await calistir(art, ['-e', GOC]));
  const ilk = await durum(art);
  sonDurumuDenetle(ilk);
  basarili(await calistir(art, ['-e', GOC]));
  assert.deepStrictEqual(await durum(art), ilk, 'ikinci çalıştırma hiçbir şeyi değiştirmez');

  // Sunucu açılışı iki kez aynı anda
  basarili(...await ayniAnda(es, [() => calistir(es, ['-e', GOC]), () => calistir(es, ['-e', GOC])]));
  const esDurum = await durum(es);
  sonDurumuDenetle(esDurum);
  assert.deepStrictEqual(esDurum, ilk);

  // 007 dosyası tek başına (db/goc.js'in kilidi olmadan) kendi işlem kilidiyle korunur
  const dosya = () => baglan(ham, (c) => c.query(SQL007));
  await ayniAnda(ham, [dosya, dosya]);
  assert.deepStrictEqual(await durum(ham), ilk);

  // Canlıdaki açılış komutu (npm run seed: schema.sql + göçler) iki kez aynı anda, sonra bir kez daha
  basarili(...await ayniAnda(tohum, [() => calistir(tohum, ['db/seed.js']), () => calistir(tohum, ['db/seed.js'])]));
  basarili(await calistir(tohum, ['db/seed.js']));
  assert.deepStrictEqual(await durum(tohum), ilk);
});

test('açılış: boş veritabanında eşzamanlı şema; silinmiş varsayılan tür seed aktarımını düşürmez', { skip: !YEREL }, async () => {
  const bos = await veritabani('bos');
  const sema = fs.readFileSync(path.join(KOK, 'db', 'schema.sql'), 'utf8');
  const kur = () => baglan(bos, (c) => c.query(sema));
  await ayniAnda(bos, [kur, kur]);
  basarili(await calistir(bos, ['-e', GOC]));
  await baglan(bos, (c) => c.query(`DELETE FROM turler WHERE anahtar = 'kurumsal'`));
  basarili(await calistir(bos, ['db/seed.js']));
  const d = await durum(bos);
  assert.ok(d.projeler.length > 90);
  assert.deepStrictEqual(d.turler.map((t) => t.anahtar), ['etkinlik', 'fuar']);
});

test('son tür: eşzamanlı iki silme isteğinden yalnız biri geçer, tablo boşalmaz', { skip: !YEREL }, async () => {
  const ad = await veritabani('sil');
  await baglan(ad, (c) => c.query(fs.readFileSync(path.join(KOK, 'db', 'schema.sql'), 'utf8')));
  basarili(await calistir(ad, ['-e', GOC]));
  await baglan(ad, (c) => c.query(`DELETE FROM turler WHERE anahtar = 'kurumsal'`));
  await baglan(ad, async (c) => {
    // Test tablo kilidini tutar; iki silme de beklerken bırakır
    await c.query('BEGIN');
    await c.query('LOCK TABLE turler IN SHARE ROW EXCLUSIVE MODE');
    const soz = calistir(ad, ['-e', `const { turSil } = require('./routes/yonetim-tur');
      Promise.all([turSil('fuar'), turSil('etkinlik')]).then(async (s) => { console.log('SONUC ' + s.filter((x) => x.silindi).length);
        await require('./db/pool').end(); });`]);
    // Alt süreç kilit beklemeden erken biterse (çökme) 60 sn beklemeden çıktısıyla birlikte hemen düşer
    let erkenBitti = null;
    soz.then((s) => { erkenBitti = s; });
    await bekle(async () => erkenBitti !== null || (await bekleyenSayisi(c)) >= 2, 'iki silme de kilitte beklemeli');
    assert.strictEqual(erkenBitti, null, 'alt süreç kilit beklemeden bitti: ' + (erkenBitti && erkenBitti.cikti));
    await c.query('COMMIT');
    const s = await soz;
    basarili(s);
    assert.match(s.cikti, /SONUC 1/);
    assert.strictEqual((await c.query('SELECT count(*)::int AS n FROM turler')).rows[0].n, 1);
  });
});
