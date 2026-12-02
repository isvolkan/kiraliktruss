// Süreç düzeyi güvenlik ağı (server.js bağlar).
//  - Yakalanmamış söz (promise) reddi yalnız kaydedilir; Node'un varsayılanı süreci düşürmektir.
//  - SIGTERM (Render dağıtım / kapatma) ve SIGINT: yeni bağlantı alınmaz, süren istekler biter, veritabanı havuzu kapatılır.
const KAPANIS_EN_COK_MS = 10 * 1000;

function sozReddiniKaydet(neden) {
  console.error('Yakalanmamış söz (promise) reddi:', neden && neden.stack ? neden.stack : neden);
}

function hazirla(sunucu, pool) {
  process.on('unhandledRejection', sozReddiniKaydet);
  let kapaniyor = false;
  const kapat = (sinyal) => {
    if (kapaniyor) return;
    kapaniyor = true;
    console.log(`${sinyal} alındı; sunucu kapatılıyor.`);
    // Takılan bir istek kapanışı sonsuza dek bekletmesin
    setTimeout(() => process.exit(0), KAPANIS_EN_COK_MS).unref();
    sunucu.close(() => {
      Promise.resolve(pool.end())
        .catch((err) => console.error('Veritabanı havuzu kapatılamadı:', err.message))
        .finally(() => process.exit(0));
    });
    if (sunucu.closeIdleConnections) sunucu.closeIdleConnections();
  };
  process.on('SIGTERM', () => kapat('SIGTERM'));
  process.on('SIGINT', () => kapat('SIGINT'));
}

module.exports = { hazirla, sozReddiniKaydet };
