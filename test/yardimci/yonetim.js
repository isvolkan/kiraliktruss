// Test yardımcısı (test dosyası değil; scripts/test.js yalnız test/*.test.js çalıştırır): yönetim testlerinin ortak girişi.
// Giriş hız sınırı (15 dakikada 10 deneme) her test dosyasının kendi uygulama örneğinde sayılır; dosya başına az giriş yapın.
const assert = require('node:assert');
const bcrypt = require('bcryptjs');
const request = require('supertest');
const app = require('../../app');

// Sayfadaki gizli CSRF jetonunu okur
function jetonu(html) {
  const m = html.match(/name="_csrf" value="([0-9a-f]{64})"/);
  assert.ok(m, 'sayfada CSRF jetonu yok');
  return m[1];
}

// Giriş yapar; ajan (çerezli istemci), girişten sonraki jeton ve pano yanıtı döner. ajan.jeton da doldurulur.
async function girisYap(eposta = process.env.ADMIN_EMAIL, sifre = process.env.ADMIN_PASSWORD) {
  const ajan = request.agent(app);
  const sayfa = await ajan.get('/yonetim/giris');
  const r = await ajan.post('/yonetim/giris').type('form').send({ _csrf: jetonu(sayfa.text), eposta, sifre });
  assert.strictEqual(r.status, 302);
  // Oturum kimliği girişte yenilendiği için jeton da yenidir; panodan okunur
  const pano = await ajan.get('/yonetim');
  assert.strictEqual(pano.status, 200);
  const jeton = jetonu(pano.text);
  ajan.jeton = jeton;
  return { ajan, jeton, pano };
}

// Geçici yönetici hesabı (asıl yönetici hesabına dokunulmaz). sil(): hesabı ve oturumlarını siler.
async function geciciYonetici(pool, etiket) {
  const eposta = `${String(etiket).toLowerCase()}@gecici-yonetici.invalid`;
  const sifre = 'gecici-sifre-4321';
  const id = (await pool.query('INSERT INTO kullanicilar (eposta, sifre_hash) VALUES ($1, $2) RETURNING id',
    [eposta, await bcrypt.hash(sifre, 4)])).rows[0].id;
  const sil = async () => {
    await pool.query('DELETE FROM kullanicilar WHERE id = $1', [id]);
    await pool.query(`DELETE FROM oturumlar WHERE sess->'kullanici'->>'eposta' = $1`, [eposta]);
  };
  return { id, eposta, sifre, sil };
}

module.exports = { app, jetonu, girisYap, geciciYonetici };
