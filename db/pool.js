// PostgreSQL bağlantı havuzu. Bağlantı adresi .env içindeki DATABASE_URL'den gelir.
require('dotenv').config();
const { Pool, types } = require('pg');

// DATE (OID 1082) sütunları ham 'YYYY-MM-DD' dizesi olarak gelsin. pg varsayılanı sunucunun yerel gece yarısında bir Date üretir;
// sunucu saat dilimi İstanbul'dan farklıysa (Render: UTC) toISOString / başka dilimde biçimleme günü kaydırabilirdi. Takvim günü
// saat taşımaz: dize olarak kalır (lib/bildirim.js, lib/yonetim-yardim.js yt, CSV bunu bekler).
types.setTypeParser(1082, (deger) => deger);

// Neon gibi bulut veritabanları SSL ister; yerelde kapalı. Sertifika doğrulanır (Neon herkese açık CA kullanır).
// DATABASE_SSL_GEVSEK=true doğrulamayı kapatır. pg, adresteki ?sslmode=... ayarını bu koddaki ssl ayarından ÖNCE
// uygular; bu yüzden gevşek mod istenince adresteki sslmode atılır, yoksa bayrak etkisiz kalırdı.
const sslAcik = process.env.DATABASE_SSL === 'true';
const gevsek = sslAcik && process.env.DATABASE_SSL_GEVSEK === 'true';

let adres = process.env.DATABASE_URL;
if (gevsek && adres) {
  try {
    const u = new URL(adres);
    u.searchParams.delete('sslmode');
    adres = u.toString();
  } catch { /* adres ayrıştırılamazsa olduğu gibi bırakılır */ }
}

// Zaman aşımları (ms; 0 kapatır). Bağlantı beklemesi (yeni bağlantı ya da dolu havuzda sıra) ve sorgular sonsuza kadar asılmasın.
const sureOku = (ad, varsayilan) => {
  const v = process.env[ad];
  const n = Number(v);
  return v !== undefined && v.trim() !== '' && Number.isInteger(n) && n >= 0 ? n : varsayilan;
};
const baglantiSuresi = sureOku('DB_BAGLANTI_ZAMAN_ASIMI_MS', 10000); // Neon soğuk başlangıcı birkaç sn sürebilir
// Seed, CSV içe aktarma satır satır / küçük sorgularla çalışır; 10 sn hepsine bol gelir. Göçler sınırsız ayrı istemcide (db/goc.js).
const sorguSuresi = sureOku('DB_SORGU_ZAMAN_ASIMI_MS', 10000);

// Neon'un havuzlu (-pooler) adresi mi? Yalnız sunucu adına bakılır (parola / veritabanı adı karışmasın).
function havuzluAdres(a) {
  try { return new URL(a).hostname.includes('-pooler'); } catch { return String(a || '').includes('-pooler'); }
}

const baglantiAyarlari = {
  connectionString: adres,
  ssl: sslAcik ? { rejectUnauthorized: !gevsek } : false,
  connectionTimeoutMillis: baglantiSuresi,
};

const pool = new Pool({
  ...baglantiAyarlari,
  max: Number(process.env.DB_HAVUZ_MAX) || 10, // sayfada ~24 görsel aynı anda istenir; Neon sınırı bunun çok üstünde
  // Asıl koruma istemci tarafında: sunucu yanıt vermezse ya da statement_timeout yoksa sorgu yine hata döner
  query_timeout: sorguSuresi ? sorguSuresi + 5000 : 0,
  // Oturum SET'i yalnız doğrudan adreste: havuzlu adres (transaction mode) SET'i korumaz, başka istemciye sızdırabilir.
  onConnect: sorguSuresi && !havuzluAdres(adres) ? (istemci) => istemci.query(`SET statement_timeout = ${sorguSuresi}`) : undefined,
});

// Boşta bekleyen bağlantı koparsa (Neon boştakileri kapatır, ağ dalgalanması) havuz 'error' olayı yayar; dinleyici yoksa
// Node bunu yakalanmamış hata sayıp süreci düşürür. Havuz kopan bağlantıyı atar, sonraki sorgu yenisini açar.
pool.on('error', (err) => console.error('Veritabanı havuz hatası:', err.message));

pool.baglantiAyarlari = baglantiAyarlari; // db/goc.js: aynı bağlantı, sorgu zaman aşımı olmadan

module.exports = pool;
