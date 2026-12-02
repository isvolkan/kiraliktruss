// /planla betiği tarayıcıda kayıtlı planla ÇALIŞTIRILIR (planla-hesap + planla-kayit + planla), küçük bir sahte DOM ile node:vm içinde.
// Kayıt geri yüklenirken betik çökerse sahne çizilmez ve planla:hazir gelmez. Veritabanı gerekmez.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const betik = (ad) => fs.readFileSync(path.join(__dirname, '..', 'public', 'js', ad), 'utf8');
const KALIPLAR = ['duz', 'kale', 'cerceve', 'sahne', 'daire'];

function oge(ek = {}) {
  return {
    hidden: false, disabled: false, checked: false, value: '', innerHTML: '', textContent: '', children: [],
    classList: { add() {}, remove() {} }, getAttribute: () => null, setAttribute() {}, removeAttribute() {},
    addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], ...ek,
  };
}

// plan: localStorage'daki kayıt (planla.js planiSakla biçimi); acik: sayfada düğmesi olan kalıplar
function ac(plan, acik = KALIPLAR) {
  const depo = new Map([['kt-planla', JSON.stringify(plan)]]);
  const radyolar = acik.map((k) => oge({ value: k, checked: k === 'kale' }));
  const tipler = ['halka', 'ayakli', 'silindir'].map((t) => oge({ value: t, checked: t === 'ayakli' }));
  const kimlik = {};
  const al = (s) => (kimlik[s] = kimlik[s] || oge());
  al('#pl-profil').options = [oge({ textContent: 'Standart' }), oge({ textContent: 'Ağır' })];
  al('#pl-profil').selectedIndex = 0;
  const kutular = {};
  const cizim = oge();
  const form = oge({
    querySelector: (s) => {
      if (s === 'input[name="kalip"]:checked') return radyolar.find((r) => r.checked) || null;
      if (s === 'input[name="kalip"]') return radyolar[0]; // gerçek DOM gibi: tek öğe
      if (s === 'input[name="tip"]:checked') return tipler.find((r) => r.checked) || null;
      if (s === '[data-cizim]') return cizim;
      if (/^\[data-(olcu="|orta\]|tip\])/.test(s)) return (kutular[s] = kutular[s] || oge({ querySelector: () => oge() }));
      if (s.startsWith('[data-h="')) return (kutular[s] = kutular[s] || oge({ style: {} }));
      return null;
    },
    querySelectorAll: (s) => (s === 'input[name="kalip"]' ? radyolar : s === 'input[name="tip"]' ? tipler : []),
  });
  const olaylar = [];
  const window = {};
  const genel = {
    window, URLSearchParams, setTimeout: () => 0,
    CustomEvent: class { constructor(type, o) { this.type = type; this.detail = o && o.detail; } },
    localStorage: { getItem: (k) => depo.get(k) ?? null, setItem: (k, v) => depo.set(k, v), removeItem: (k) => depo.delete(k) },
    location: { search: '', pathname: '/planla' }, history: { replaceState() {} },
    document: {
      documentElement: oge(), addEventListener() {}, dispatchEvent: (o) => olaylar.push(o.type), getElementById: () => null,
      querySelector: (s) => (s === '[data-planla]' ? form : s.startsWith('#') ? al(s) : null),
    },
  };
  genel.self = window;
  const baglam = vm.createContext(genel);
  for (const ad of ['planla-hesap.js', 'planla-kayit.js', 'planla.js']) {
    vm.runInContext(betik(ad), baglam, { filename: ad });
    Object.assign(baglam, window); // tarayıcıdaki gibi window.X = genel X
  }
  return { depo, cizim, olaylar, al, secili: () => radyolar.find((r) => r.checked).value, son: () => window.Planla.son() };
}

const PLAN = { v: 1, kalip: 'cerceve', olculer: { en: 8, boy: 6, yukseklik: 4 }, tip: '', orta: true, profil: 'Ağır', gun: '2' };

test('planla.js: kayıtlı plan geri yüklenir; sahne çizilir, kalıp seçilir, planla:hazir gelir', () => {
  const s = ac(PLAN);
  assert.strictEqual(s.secili(), 'cerceve');
  assert.strictEqual(String(s.al('#pl-en').value), '8');
  assert.strictEqual(s.al('#pl-profil').selectedIndex, 1);
  assert.strictEqual(s.son().h.kalip, 'cerceve');
  assert.match(s.cizim.innerHTML, /<svg/);
  assert.ok(s.olaylar.includes('planla:hazir'));
  assert.ok(s.depo.has('kt-planla'), 'kayıt durur');
});

test('planla.js: kayıtlı plan kapalı kalıptaysa atılır; sayfa varsayılanla açılır', () => {
  const s = ac(PLAN, KALIPLAR.filter((k) => k !== 'cerceve'));
  assert.strictEqual(s.secili(), 'kale');
  assert.strictEqual(s.depo.has('kt-planla'), false, 'kayıt silinir');
  assert.strictEqual(s.son().h.kalip, 'kale');
  assert.match(s.cizim.innerHTML, /<svg/);
  assert.ok(s.olaylar.includes('planla:hazir'));
});
