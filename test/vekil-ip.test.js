// CF_IP_GUVEN kapalıyken hız sınırı anahtarı req.ip'dir: uygulamanın "trust proxy" ayarıyla X-Forwarded-For davranışı.
// Veritabanına yazmaz; uygulamanın yalnız ayarını okur ve küçük bir deneme uygulamasında kullanır.
require('dotenv').config();
delete process.env.TRUST_PROXY;
process.env.CF_IP_GUVEN = 'false';
const { test, after } = require('node:test');
const assert = require('node:assert');
const express = require('express');
const request = require('supertest');
const { rateLimit } = require('express-rate-limit');
const app = require('../app');
const pool = require('../db/pool');
const istemciIp = require('../lib/istemci-ip');

after(() => pool.end());

function deneme(vekil = app.get('trust proxy')) {
  const a = express();
  a.set('trust proxy', vekil);
  a.get('/', (req, res) => res.send(istemciIp.anahtar(req)));
  a.get('/sinirli', rateLimit({ windowMs: 60000, limit: 2, keyGenerator: istemciIp.anahtar }), (req, res) => res.send('ok'));
  return a;
}
const anahtar = async (a, xff) => (await request(a).get('/').set('X-Forwarded-For', xff).set('CF-Connecting-IP', '192.0.2.200')).text;

test('uygulama tek vekile güvenir; vekilin yazdığı farklı adresler ayrı anahtar olur, CF-Connecting-IP yok sayılır', async () => {
  assert.strictEqual(app.get('trust proxy'), 1);
  const a = deneme();
  assert.strictEqual(await anahtar(a, '203.0.113.1'), '203.0.113.1');
  assert.strictEqual(await anahtar(a, '203.0.113.2'), '203.0.113.2');
});

test('istemcinin sola yazdığı sahte X-Forwarded-For anahtarı değiştirmez, sınırı aşamaz', async () => {
  const a = deneme();
  const kodlar = [];
  for (let i = 1; i <= 3; i++) {
    kodlar.push((await request(a).get('/sinirli').set('X-Forwarded-For', `198.51.100.${i}, 203.0.113.9`)).status);
  }
  assert.deepStrictEqual(kodlar, [200, 200, 429]);
});

test('vekil sayısı yanlışsa: fazlaysa sahte adres anahtar olur, zincir daha uzunsa anahtar vekil adresi olur', async () => {
  assert.strictEqual(await anahtar(deneme(2), '198.51.100.1, 203.0.113.9'), '198.51.100.1', 'tek vekilde 2: sahtecilik açığı');
  assert.strictEqual(await anahtar(deneme(1), '203.0.113.9, 192.0.2.10'), '192.0.2.10', 'iki vekilde 1: ziyaretçiler vekil adresini paylaşır');
});
