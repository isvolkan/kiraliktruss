// Testleri çalıştırır (npm test). TEST_DATABASE_URL tanımlıysa testler o veritabanına bağlanır,
// geliştirme veritabanına dokunmaz; tanımlı değilse DATABASE_URL (bugünkü davranış) kullanılır.
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

// Koruma: testler tablo satırı siler; uzak (canlı) veritabanında hiç başlamasın. Bağlantı açılmadan önce denetlenir.
const koruma = require('../lib/test-koruma').kontrol();
if (!koruma.ok) {
  console.error('HATA: ' + koruma.neden);
  process.exit(1);
}

if (process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; // alt süreç de bunu miras alır (dotenv var olanı ezmez)
  console.log('Testler TEST_DATABASE_URL veritabanında çalışıyor.');
}

async function main() {
  // Test veritabanında göçler güncel olsun (sunucu açılışı bunu zaten yapar; testler sunucusuz çalışır)
  const pool = require('../db/pool');
  await require('../db/goc')();
  // Testler işlem günlüğüne kayıt düşer (ör. POST /teklif → teklif_geldi); bitince panoda test artığı kalmasın
  const gunlukIlk = (await pool.query('SELECT coalesce(max(id), 0)::int AS n FROM islem_kayitlari')).rows[0].n;
  // Aynısı ziyaretçi olay günlüğü için (POST /teklif "Teklif geldi" olayı yazar)
  const olayIlk = (await pool.query('SELECT coalesce(max(id), 0)::int AS n FROM olay_kayitlari')).rows[0].n;

  const klasor = path.join(__dirname, '..', 'test');
  const dosyalar = fs.readdirSync(klasor).filter((d) => d.endsWith('.test.js')).map((d) => path.join('test', d));
  // Siteyi herkes için değiştiren testler başka dosyalarla AYNI ANDA çalışmaz: önce diğerleri paralel, sonra bunlar tek tek.
  // Vitrin ayarları ana sayfayı / Hakkımızda'yı, planlayıcı testi planlayıcı ayarını (açık / kapalı),
  // son-kontrol testi genel tavanları ve saklama süresi temizliğini (satır siler), turler testi süzgeçteki türleri (geçici tür) etkiler.
  // yonetim-guvenlik testi olay_kayitlari'na yazar; yonetim-gunluk ile paralel çalışırsa çakışır. hero-yonetim testi açılış
  // yuvalarını ve şerit ayarını değiştirir (ana sayfa). iceaktar (geçici tür), coklu-foto ve yukleme-sinir (geçici çalışmalar) tür / çalışma
  // sayımına bakan süzgeç testleriyle yarışırdı; veri-aktarma-saklama ve yonetim-gunluk saklama süresi ayarını ve olay / taslak satırlarını değiştirir; guvenlik-son geçici "kurumsal-ozel-*" türü ekler (tür şeridi sayısı); panel-arka-uc-hatalari geçici çalışma, teklif, tür ve olay satırı ekler; yonetim-esitle planlayıcı kalıplarını kapatıp açar (calismalar-suzgec, calismalar-yerinde: sayılar iki istek arasında değişir).
  const SERI = /^test[\\/](yonetim-vitrin|hero-yonetim|hero-yuvalari|site\.test|planla\.test|son-kontrol|giris-ve-kaynak-guvenligi|turler\.test|yonetim-guvenlik|altbilgi-foto|teklif-tur-foto|guvenlik-son|iceaktar|coklu-foto|yukleme-sinir|veri-aktarma-saklama|csrf-cerez-hiz-siniri|yonetim-gunluk|yonetim-esitle|panel-arka-uc-hatalari)/;
  const calistir = (liste) => (liste.length ? spawnSync(process.execPath, ['--test', ...process.argv.slice(2), ...liste],
    { stdio: 'inherit', cwd: path.join(__dirname, '..'), env: { ...process.env, TEST_TOPLU: '1' } }).status : 0);
  const ilk = calistir(dosyalar.filter((d) => !SERI.test(d)));
  let ikinci = 0;
  for (const d of dosyalar.filter((d) => SERI.test(d))) ikinci = calistir([d]) || ikinci;
  const sonuc = { status: ilk || ikinci };
  await pool.query('DELETE FROM islem_kayitlari WHERE id > $1', [gunlukIlk]);
  await pool.query('DELETE FROM olay_kayitlari WHERE id > $1', [olayIlk]);
  await pool.end();
  process.exit(sonuc.status ?? 1);
}

main().catch((err) => { console.error(err); process.exit(1); });
