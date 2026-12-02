// Veritabanı göçleri: db/goc/*.sql dosyalarını ad sırasına göre çalıştırır.
// Her dosya tekrar çalıştırılabilir yazılmıştır (IF NOT EXISTS ...), bu yüzden kayıt tablosu tutmuyoruz.
// server.js açılışta, listen'dan önce çağırır; böylece yeni sürüm yayına girince sütunlar kendiliğinden eklenir.
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const pool = require('./pool');

const KLASOR = path.join(__dirname, 'goc');
// Her dosya göç kilidiyle aynı sorguda (tek işlem) gönderilir: eşzamanlı açılışlar aynı dosyayı aynı anda çalıştıramaz.
// İşlem kilidi olduğundan kendiliğinden bırakılır; Neon'un işlem kipli bağlantı havuzunda da güvenlidir.
const KILIT = "SELECT pg_advisory_xact_lock(hashtext('kiraliktruss:goc'));\n";

// Kilit beklemek ya da büyük veri taşımak istek sınırlarını aşabilir: havuz yerine query_timeout'suz ayrı istemci,
// sunucu sınırı da yalnız bu işlem için kapalı (SET LOCAL, havuzlu adreste de güvenli).
const SINIRSIZ = 'SET LOCAL statement_timeout = 0;\n';

async function gocCalistir() {
  const dosyalar = fs.readdirSync(KLASOR).filter((d) => d.endsWith('.sql')).sort();
  const istemci = new Client(pool.baglantiAyarlari);
  // Kopan bağlantı süreci düşürmesin; hata bekleyen sorguya da döner
  istemci.on('error', (err) => console.error('Göç bağlantı hatası:', err.message));
  await istemci.connect();
  try {
    for (const dosya of dosyalar) {
      await istemci.query(SINIRSIZ + KILIT + fs.readFileSync(path.join(KLASOR, dosya), 'utf8'));
      console.log('Göç uygulandı:', dosya);
    }
  } finally {
    await istemci.end().catch(() => {});
  }
  // Vitrin varsayılanları: SQL ile yazılamayan, mevcut projelere bakan veri göçü. Hata sunucuyu durdurmaz (site varsayılanla açılır).
  try { await require('../lib/vitrin').tohumla(); } catch (err) { console.error('Vitrin varsayılanları yazılamadı:', err.message); }
}

module.exports = gocCalistir;
