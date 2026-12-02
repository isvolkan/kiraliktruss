// Sitenin (ziyaretçi tarafı) HTML çıktısı değişmemeli: yönetimdeki canlı önizleme için site şablonları parçalara ayrılırken
// (P1: views/parca/hero, son-kurulumlar, kimler, gosteri, calisma-ust, plan-ozeti) anasayfa, hakkimizda, calisma ve planla
// şablonlarının çıktısı ayırmadan önceki hâlle BİREBİR aynı kalır.
// Önceki hâl: test/fixtures/onceki-gorunumler/ (P0'da taslağın o anki şablonlarından kopyalandı). Eski ve yeni şablon aynı sabit
// yerel değişkenlerle çizilir; iki veri takımı: dolu listeler + planlayıcı açık, boş listeler + planlayıcı kapalı.
// Veritabanı gerekmez. Kurulum: P0; sahibi P1.
require('dotenv').config();
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const ejs = require('ejs');
const P = require('../lib/planlayici');

const VIEWS = path.join(__dirname, '..', 'views');
const ONCEKI = path.join(__dirname, 'fixtures', 'onceki-gorunumler');
const H = P.H;

const gorselUrl = require('../lib/gorsel-url');
const firma = require('../config/firma');

const proje = (id, musteri, etkinlik, sehir, yil, tur = 'fuar') => ({ id, musteri, etkinlik, sehir, yil, tur, v: String(1795466240000 + id) });
const DOLU_PROJE = [
  proje(96, "İstanbul'un Fethi Etkinlikleri", 'İstanbul', 'İstanbul', 2019, 'etkinlik'),
  proje(89, 'Matris Tarım', 'Çorlu Tarım Fuarı', 'Çorlu', 2018),
  proje(41, 'Harley Davidson', 'Lansman <Özel> & "Tırnak"', 'Bursa', 2018, 'kurumsal'),
  proje(12, 'Ons', '', null, null),
];

const AYAR = {
  acik: true, profiller: [{ ad: '30×30 kare', kesit: 30 }, { ad: '40×40 kare', kesit: 40 }], boylar: [3, 2.5, 2, 1.5, 1, 0.5],
  stok: 1000, metretulFiyat: 450, kurulumUcreti: 2000, paraNotu: 'KDV hariç', varsayilan: false,
};

function ortak(acik) {
  return { yol: '/', yonetici: null, bildirim: null, firma, demo: false, siteUrl: 'https://ornek.test', gorselUrl,
    planlayiciAcik: acik, planlaHesap: H };
}

function takimlar() {
  const dolu = DOLU_PROJE, bos = [];
  const planlaYerel = (acik, benzerDolu) => {
    const ayar = { ...AYAR, acik };
    const { h, profil } = P.planHesapla({ kalip: 'kale', en: '6', yukseklik: '4', profil: '1', gun: '2' }, ayar);
    const benzer = Object.fromEntries(Object.keys(H.KALIPLAR).map((k) => [k, benzerDolu ? dolu.slice(0, 3) : []]));
    return { ...ortak(acik), yol: '/planla', baslik: 'Kurulumunu planla', aciklama: 'Truss kurulumunuzu 3D olarak planlayın.',
      h, profil, profiller: P.profilListesi(ayar), profilSecili: 1, gun: 2, ayar, benzer, H, nonce: 'c2FiaXQtbm9uY2U=',
      importmap: '{"imports":{}}', istemciAyar: JSON.stringify({ boylar: ayar.boylar, stok: ayar.stok }) };
  };
  return {
    'dolu, planlayıcı açık': {
      anasayfa: { ...ortak(true), baslik: 'Truss kiralama', sayilar: { proje: 96, fuar: 42 }, heroFotolar: dolu.slice(0, 3),
        seritProjeler: dolu, musteriler: dolu.slice(0, 3).map((r) => ({ ad: r.musteri, id: r.id, yil: r.yil, v: r.v })),
        turler: ['Fuar standı', 'Lansman', 'Konser', 'Düğün', 'Kurumsal etkinlik', 'Diğer'] },
      hakkimizda: { ...ortak(true), yol: '/hakkimizda', baslik: 'Hakkımızda',
        gosteri: dolu.map((r) => ({ id: r.id, v: r.v, musteri: r.musteri, alt: [r.etkinlik || r.sehir, r.yil].filter(Boolean).join(' · ') })) },
      calisma: { ...ortak(true), yol: '/calismalar/41', baslik: 'Harley Davidson — Lansman',
        p: { ...dolu[2], aciklama: 'İki satırlı\naçıklama & <b>kaçış</b>' }, benzer: dolu.slice(0, 2) },
      planla: planlaYerel(true, true),
    },
    'boş, planlayıcı kapalı': {
      anasayfa: { ...ortak(false), baslik: 'Truss kiralama', sayilar: { proje: 0, fuar: 0 }, heroFotolar: bos, seritProjeler: bos,
        musteriler: bos, turler: ['Fuar standı', 'Diğer'] },
      hakkimizda: { ...ortak(false), yol: '/hakkimizda', baslik: 'Hakkımızda', gosteri: bos },
      calisma: { ...ortak(false), yol: '/calismalar/12', baslik: 'Ons', p: { ...dolu[3], aciklama: null }, benzer: bos },
      planla: planlaYerel(false, false),
    },
  };
}

const cizim = (dosya, yerel) => ejs.renderFile(dosya, yerel, { views: [VIEWS] });

for (const [takim, sayfalar] of Object.entries(takimlar())) {
  for (const [ad, yerel] of Object.entries(sayfalar)) {
    test(`site çıktısı değişmedi: ${ad} (${takim})`, async () => {
      // Bilinçli metin değişikliği (eski sitede olmayan kurulum iddiası kaldırıldı); arşiv dosyaları olduğu gibi kalır
      const onceki = (await cizim(path.join(ONCEKI, ad + '.ejs'), yerel))
        .replaceAll('truss kiralama ve teknik kurulum.', 'truss kiralama ve deneyimli teknik ekip desteği.')
        .replaceAll('Kurulum yaptığımız işlerden', 'Çalıştığımız işlerden')
        .replaceAll('fuar, stand, kongre ve konser kurulumları.', 'fuar, stand, kongre ve konser işleri.');
      const simdiki = await cizim(path.join(VIEWS, ad + '.ejs'), yerel);
      assert.ok(onceki.length > 500, 'önceki çıktı boş olmamalı');
      if (onceki !== simdiki) {
        // İlk farkın çevresi: neyin değiştiği hemen görünsün
        let i = 0;
        while (i < onceki.length && onceki[i] === simdiki[i]) i++;
        assert.fail(`${ad}.ejs çıktısı ${i}. karakterden sonra değişti:\nönceki: ${JSON.stringify(onceki.slice(Math.max(0, i - 80), i + 120))}\nşimdiki: ${JSON.stringify(simdiki.slice(Math.max(0, i - 80), i + 120))}`);
      }
    });
  }
}
