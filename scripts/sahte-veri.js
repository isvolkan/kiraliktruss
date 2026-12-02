// Gösterim için SAHTE çalışma kayıtları (yerel DB). Kullanım:
//   node scripts/sahte-veri.js ekle   → "salon" ve "dugun" türlerini (yoksa) ve 30 sahte projeyi ekler (tekrar çalıştırmak çiftlemez)
//   node scripts/sahte-veri.js geri   → yalnız sahte kayıtları siler (ve bu betiğin eklediği boş türleri kaldırır)
// İşaret: sahte projelerin olusturma değeri sabit 2001-01-01 00:00:01+00'dır. Gerçek kayıtlara dokunulmaz.
// Fotoğraflar mevcut projelerden kopyalanır (yeni dosya yok). Yalnız yerel sunucuya bağlanır.
require('dotenv').config();
const { Client } = require('pg');

const ISARET = '2001-01-01 00:00:01+00';
const TURLER = [['salon', 'Salon', 40], ['dugun', 'Düğün', 50]];
const SALON = [
  ['Hilton İstanbul', 'Balo Salonu Sahne Trussu', 'İstanbul'], ['Swissôtel', 'Kurumsal Gala Salon Kurulumu', 'İstanbul'],
  ['Ankara Congresium', 'Kongre Salonu Işık Trussu', 'Ankara'], ['Point Hotel', 'Toplantı Salonu Sahne Kurulumu', 'İzmir'],
  ['Bursa Merinos AKKM', 'Konser Salonu Truss Sistemi', 'Bursa'], ['Rixos Downtown', 'Lansman Salonu Truss Kurulumu', 'Antalya'],
  ['Hyatt Regency', 'Yıl Sonu Galası Salon Trussu', 'İstanbul'], ['Titanic Mardan', 'Ödül Töreni Sahne Trussu', 'Antalya'],
  ['ATO Congresium', 'Bayi Toplantısı Salon Kurulumu', 'Ankara'], ['Grand Plaza', 'Panel Salonu Truss Kurulumu', 'İzmir'],
  ['Wyndham Grand', 'Tanıtım Gecesi Salon Trussu', 'İstanbul'], ['Nilüfer Kongre Merkezi', 'Seminer Salonu Sahne Trussu', 'Bursa'],
  ['Divan Çukurhan', 'Gala Yemeği Salon Aydınlatma Trussu', 'Ankara'], ['Sheraton Voyager', 'Mezuniyet Töreni Salon Trussu', 'Antalya'],
  ['Zorlu PSM', 'Sunum Salonu Truss Kurulumu', 'İstanbul'],
];
const DUGUN = [
  ['Ataşehir', 'Kır Düğünü Truss Kurulumu', 'İstanbul'], ['Çırağan', 'Açık Hava Düğün Sahnesi', 'İstanbul'],
  ['Urla Bağ Evi', 'Bağ Düğünü Işık Trussu', 'İzmir'], ['Kemer Sahil', 'Sahil Düğünü Truss Kurulumu', 'Antalya'],
  ['Mudanya', 'Zeytinlik Düğünü Dekor Trussu', 'Bursa'], ['Gölbaşı', 'Göl Kenarı Düğün Sahnesi', 'Ankara'],
  ['Şile', 'Kır Nişanı Truss Kurulumu', 'İstanbul'], ['Çeşme', 'Alaçatı Düğün Truss Sistemi', 'İzmir'],
  ['Belek', 'Kına Gecesi Sahne Trussu', 'Antalya'], ['Beykoz', 'Boğaz Düğünü Işık Kurulumu', 'İstanbul'],
  ['Uludağ Eteği', 'Bahçe Düğünü Truss Kurulumu', 'Bursa'], ['Çankaya', 'Düğün Salonu Tavan Trussu', 'Ankara'],
  ['Foça', 'Taş Ev Düğünü Aydınlatma Trussu', 'İzmir'], ['Sapanca', 'Göl Düğünü Truss Kurulumu', 'Sakarya'],
  ['Tarabya', 'Nişan Töreni Sahne Trussu', 'İstanbul'],
];
const YILLAR = [2020, 2021, 2022, 2023, 2026];
const ACIKLAMA = {
  salon: 'Salonun ölçüsüne göre tasarlanan truss sistemiyle sahne, ışık ve ses ekipmanları güvenle asıldı; kurulum bir gün öncesinden tamamlandı.',
  dugun: 'Düğün akışına uygun sahne ve dekor trussu kuruldu; ışık, perde ve çiçek süslemeleri için taşıyıcı sistem hazırlandı.',
};

async function main() {
  const url = new URL(process.env.DATABASE_URL || '');
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname)) throw new Error('Yalnız yerel sunucu: ' + url.hostname);
  const komut = process.argv[2];
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    if (komut === 'geri') {
      const s = await c.query('DELETE FROM projeler WHERE olusturma = $1', [ISARET]);
      const t = await c.query(`DELETE FROM turler WHERE anahtar = ANY($1) AND NOT EXISTS (SELECT 1 FROM projeler p WHERE p.tur = turler.anahtar)`, [TURLER.map((x) => x[0])]);
      console.log(`Silinen sahte proje: ${s.rowCount}, kaldırılan tür: ${t.rowCount}`);
    } else if (komut === 'ekle') {
      if ((await c.query('SELECT 1 FROM projeler WHERE olusturma = $1 LIMIT 1', [ISARET])).rowCount) { console.log('Sahte veri zaten var; önce "geri".'); return; }
      for (const [k, ad, sira] of TURLER) await c.query('INSERT INTO turler (anahtar, ad, sira) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [k, ad, sira]);
      const foto = (await c.query('SELECT gorsel, gorsel_tip, gorsel_kucuk FROM projeler WHERE gorsel IS NOT NULL AND olusturma <> $1 ORDER BY id LIMIT 40', [ISARET])).rows;
      let n = 0;
      for (let i = 0; i < YILLAR.length; i++) {
        for (let j = 0; j < 3; j++) {
          for (const [tur, liste] of [['salon', SALON], ['dugun', DUGUN]]) {
            const [musteri, etkinlik, sehir] = liste[i * 3 + j];
            const f = foto[(n * 7) % foto.length]; n++;
            await c.query(`INSERT INTO projeler (musteri, etkinlik, sehir, yil, tur, aciklama, gorsel, gorsel_tip, gorsel_kucuk, olusturma, guncelleme)
                           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10)`,
              [musteri, etkinlik, sehir, YILLAR[i], tur, ACIKLAMA[tur], f.gorsel, f.gorsel_tip, f.gorsel_kucuk, ISARET]);
          }
        }
      }
      console.log(`Eklenen sahte proje: ${n}`);
    } else console.log('Kullanım: node scripts/sahte-veri.js ekle|geri');
  } finally { await c.end(); }
}
main().catch((e) => { console.error(e.message); process.exit(1); });
