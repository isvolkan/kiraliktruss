// Tabloları oluşturur, yönetici hesabını açar ve eski siteden alınan 96 projeyi içeri aktarır.
// Kullanım: npm run seed   (tekrar çalıştırmak güvenli: proje tablosu boşsa doldurur)
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const pool = require('./pool');
const { basliktanProje } = require('./baslik');
const gocCalistir = require('./goc');
const kayit = require('../lib/kayit'); // işlem günlüğü

// Yüksek sesli uyarı: Render günlüklerinde gözden kaçmasın
function uyar(...satirlar) {
  const cizgi = '!'.repeat(72);
  console.warn([cizgi, ...satirlar.map((s) => '!! ' + s), cizgi].join('\n'));
}

// ADMIN_SIFRE_SIFIRLA ile bilinçli sıfırlama. Render ücretsiz planda her uyanışta seed yeniden çalıştığı için değişken
// açık unutulabilir: aynı e-posta + şifreyle ikinci kez UYGULANMAZ (işaret: sistem_isaretleri, şifrenin bcrypt özeti).
// Yeniden sıfırlamak için ADMIN_PASSWORD'e YENİ bir değer yazılır.
async function sifreyiSifirla(eposta, sifre) {
  const anahtar = 'admin_sifre_sifirlama:' + eposta;
  const isaret = (await pool.query('SELECT deger FROM sistem_isaretleri WHERE anahtar = $1', [anahtar])).rows[0];
  if (isaret && await bcrypt.compare(sifre, isaret.deger)) {
    uyar('ADMIN_SIFRE_SIFIRLA HÂLÂ AÇIK. Bu şifreyle sıfırlama daha önce uygulandı; ATLANDI (şifre ve oturumlar korunuyor).',
      'Şimdi ADMIN_SIFRE_SIFIRLA değişkenini kaldırın. Yeniden sıfırlamak için ADMIN_PASSWORD\'e yeni bir şifre yazın.');
    return;
  }
  const hesap = (await pool.query('SELECT id, sifre_hash FROM kullanicilar WHERE lower(eposta) = $1', [eposta])).rows[0];
  const ozet = await bcrypt.hash(sifre, 12);
  if (!hesap) {
    // E-posta değişmiş / yanlış yazılmış olabilir: başka yönetici varken sessizce ikinci bir hesap açılmaz
    if ((await pool.query('SELECT 1 FROM kullanicilar LIMIT 1')).rowCount) {
      uyar('ADMIN_SIFRE_SIFIRLA atlandı: ADMIN_EMAIL ile kayıtlı hesap yok (' + kayit.epostaMaskele(eposta) + ').',
        'Yeni hesap açılmadı. ADMIN_EMAIL\'i mevcut yönetici adresiyle aynı yapın.');
      return;
    }
    await pool.query('INSERT INTO kullanicilar (eposta, sifre_hash) VALUES ($1, $2)', [eposta, ozet]);
  } else if (!(await bcrypt.compare(sifre, hesap.sifre_hash))) {
    await pool.query('UPDATE kullanicilar SET sifre_hash = $2 WHERE id = $1', [hesap.id, ozet]);
    // Oturum tablosunu uygulama ilk açılışta oluşturur; henüz yoksa silinecek oturum da yoktur
    if ((await pool.query(`SELECT to_regclass('oturumlar') IS NOT NULL AS var`)).rows[0].var) {
      await pool.query(`DELETE FROM oturumlar WHERE sess->'kullanici'->>'id' = $1`, [String(hesap.id)]);
    }
    await kayit.kaydet({ tur: 'sifre_degisti', mesaj: 'Şifre ADMIN_SIFRE_SIFIRLA ile sıfırlandı', kullanici_id: hesap.id });
  } else {
    console.log('Yönetici şifresi zaten ADMIN_PASSWORD ile aynı; oturumlar korunuyor.');
  }
  await pool.query(
    `INSERT INTO sistem_isaretleri (anahtar, deger) VALUES ($1, $2)
     ON CONFLICT (anahtar) DO UPDATE SET deger = $2, zaman = now()`, [anahtar, ozet]);
  console.log('Yönetici şifresi ADMIN_SIFRE_SIFIRLA ile sıfırlandı — bu değişkeni şimdi kaldırın.');
}

async function main() {
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await pool.query(sql);
  // Eski şemalı veritabanında (sütunlar sonradan eklendi) göçler seed'den önce uygulanır; her biri tekrar çalıştırılabilir.
  await gocCalistir();
  console.log('Tablolar hazır.');

  // Yönetici hesabı: e-posta ve parola .env'den okunur, parola bcrypt ile saklanır.
  // Yalnız hesap yoksa oluşturulur; varsa dokunulmaz (panelden değiştirilen şifre yeniden başlatmada geri yazılmasın).
  // E-posta giriş rotasıyla aynı biçimde normalize edilir (trim + küçük harf).
  // ADMIN_SIFRE_SIFIRLA=true (tam olarak "true") ise şifre bilinçli olarak ADMIN_PASSWORD'e sıfırlanır — BİR KEZ.
  const { ADMIN_PASSWORD, ADMIN_SIFRE_SIFIRLA } = process.env;
  const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  if (ADMIN_EMAIL && ADMIN_PASSWORD) {
    const sifirla = ADMIN_SIFRE_SIFIRLA === 'true';
    // Paneldeki kuralla aynı: en az 10 karakter, en çok 72 bayt (bcrypt fazlasını yok sayar)
    const uygun = ADMIN_PASSWORD.length >= 10 && Buffer.byteLength(ADMIN_PASSWORD, 'utf8') <= 72;
    // Hesap yokken kural dışı şifre: açık hata yazılır, hesap açılmaz; seed sürer ve site açılır (çıkış kodu 0)
    const KURAL_HATASI = 'HATA: ADMIN_PASSWORD en az 10 karakter, en fazla 72 bayt olmalı; yönetici hesabı oluşturulmadı.';
    if (sifirla && !uygun) {
      console.warn('ADMIN_SIFRE_SIFIRLA atlandı: ADMIN_PASSWORD en az 10 karakter, en fazla 72 bayt olmalı.');
      if (!(await pool.query('SELECT 1 FROM kullanicilar WHERE lower(eposta) = $1', [ADMIN_EMAIL])).rowCount) console.error(KURAL_HATASI);
    } else if (sifirla) {
      await sifreyiSifirla(ADMIN_EMAIL, ADMIN_PASSWORD);
    } else if (!uygun && !(await pool.query('SELECT 1 FROM kullanicilar WHERE eposta = $1', [ADMIN_EMAIL])).rowCount) {
      // Kural yalnız hesap açılırken zorunlu: var olan hesapta eski değişken açılışı durdurmasın
      console.error(KURAL_HATASI);
    } else {
      const eklendi = await pool.query(
        `INSERT INTO kullanicilar (eposta, sifre_hash) VALUES ($1, $2) ON CONFLICT (eposta) DO NOTHING`,
        [ADMIN_EMAIL, await bcrypt.hash(ADMIN_PASSWORD, 12)]
      );
      console.log(eklendi.rowCount ? 'Yönetici hesabı oluşturuldu:' : 'Yönetici hesabı zaten var, şifre değiştirilmedi:',
        kayit.epostaMaskele(ADMIN_EMAIL));
    }
  }

  const { rows } = await pool.query('SELECT count(*)::int AS n FROM projeler');
  if (rows[0].n > 0) {
    console.log(`Projeler zaten dolu (${rows[0].n}); aktarım atlandı.`);
    return pool.end();
  }

  const veriKlasoru = path.join(__dirname, '..', 'veri');
  const satirlar = fs.readFileSync(path.join(veriKlasoru, 'eski-site-projeler.txt'), 'utf8')
    .split('\n').filter(s => s.includes(' | ') && !s.startsWith('#'));

  // Yönetimden silinmiş bir varsayılan tür aktarımı (ve açılışı) yabancı anahtara takmasın: o işler ilk türe yazılır
  const turAnahtarlari = (await pool.query('SELECT anahtar FROM turler ORDER BY sira, ad')).rows.map((r) => r.anahtar);

  let n = 0;
  // Eski sitede en yeni proje en üstte; sırayı korumak için tersten ekliyoruz.
  for (const satir of satirlar.reverse()) {
    const [baslik, yol] = satir.split(' | ').map(s => s.trim());
    const p = basliktanProje(baslik);
    const dosya = path.join(veriKlasoru, 'eski-gorseller', path.basename(yol));
    const gorsel = fs.existsSync(dosya) ? fs.readFileSync(dosya) : null;
    await pool.query(
      `INSERT INTO projeler (musteri, etkinlik, sehir, yil, tur, aciklama, gorsel, gorsel_tip)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [p.musteri, p.etkinlik, p.sehir, p.yil, turAnahtarlari.includes(p.tur) ? p.tur : turAnahtarlari[0], p.aciklama,
        gorsel, gorsel ? 'image/jpeg' : null]
    );
    n++;
  }
  console.log(`${n} proje aktarıldı.`);
  await pool.end();
}

main().catch(err => { console.error(err); process.exit(1); });
