// Sunucuyu başlatır. Hangi klasörden çalıştırılırsa çalıştırılsın .env bu klasörden okunsun.
process.chdir(__dirname);
const app = require('./app');
const pool = require('./db/pool');
const gocCalistir = require('./db/goc');
const surec = require('./lib/surec');
const port = process.env.PORT || 3000;

// Önce veritabanı göçleri, sonra dinlemeye başla (göç hata verirse sunucu açılmaz, hata görünür kalır)
gocCalistir()
  .then(() => {
    const sunucu = app.listen(port, (hata) => {
      // Express 5 dinleme hatasını (ör. port dolu) da bu geri çağrıya verir
      if (hata) { console.error('Sunucu başlatılamadı:', hata.message); process.exit(1); }
      console.log(`Kiralık Truss http://localhost:${port} adresinde çalışıyor`);
      if (process.env.NODE_ENV === 'test') return;
      // Görsel önbelleğini arka planda doldur (beklenmez; hata yalnız loglanır)
      require('./lib/gorsel-onbellek').aciliset().catch((e) => console.error('Görsel ısıtma hatası:', e.message));
      // CSS / JS / SVG dosyalarının br + gzip kopyalarını arka planda hazırla (ilk ziyaretçi de sıkıştırılmış alsın)
      require('./lib/sikistir').isit().catch((e) => console.error('Sıkıştırma ısıtma hatası:', e.message));
      // Saklama süresi dolan kayıtlar: açılışta ve günde bir
      require('./lib/temizlik').baslat();
    });
    surec.hazirla(sunucu, pool);
  })
  .catch((err) => { console.error('Göç hatası, sunucu başlatılmadı:', err); process.exit(1); });
