// /planla 3B teknik çizim sahnesi (three.js 0.160.0, dosyalar public/vendor/three-0.160.0/, importmap routes/planla.js'te). Yalnız gerekirse yüklenir:
// WebGL yoksa ya da hareket azaltma açıksa hiç indirilmez, 2B çizim (planla-hesap.js svgCiz) yerinde kalır.
// 3B beklenirken 2B çizim boyanmaz (html.pl-3d-bekle, planla-kayit.js); açılınca html.pl-3d, açılamazsa sınıf kaldırılır.
// Truss: kare kesit kafes (InstancedMesh), köşe/T/kayar bloklar ve ayak/ek plakaları (ikinci InstancedMesh),
// çift yoğunluklu teknik ızgara, yumuşak zemin gölgesi, tıklanabilir 3B ölçü etiketleri ve parça eklenme geçişi.
const kap = document.querySelector('[data-gorunum]');
const sahneSutun = kap ? kap.closest('.pl-sahne-sutun') : null;
const hareketAz = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
const kok = document.documentElement;
let yukZaman = 0; // "yükleniyor" yazısı yalnız uzun süren yüklemede belirir

function webglVar() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch (e) { return false; }
}

if (kap && !hareketAz && webglVar()) baslat().catch((err) => {
  console.warn('3B görünüm açılamadı, 2B çizim gösteriliyor:', err && err.message);
  clearTimeout(yukZaman);
  const y = kap.querySelector('[data-yukleniyor]');
  if (y) y.hidden = true;
  const t = kap.querySelector('.pl-tuval');
  if (t) t.remove();
  kap.classList.remove('pl-3d-hazir');
  kok.classList.remove('pl-3d', 'pl-3d-bekle');
});
else kok.classList.remove('pl-3d-bekle');

async function baslat() {
  const yukleniyor = kap.querySelector('[data-yukleniyor]');
  // Rozette sayfa yükleyicisinin (views/parca/yukleyici.ejs) tek kirişi kurulur: iki köşe küpü, başlıklar ve örgü.
  // Tanımlar sayfadaki yükleyicide kalır (<use> oraya bağlanır); öteki kenarlar, çapraz ve ölçü çizgisi kopyalanmaz.
  const ykSvg = document.querySelector('.yk-svg');
  if (ykSvg && !yukleniyor.querySelector('svg')) {
    const kopya = ykSvg.cloneNode(true);
    kopya.querySelectorAll('defs, .yk-u, .yk-c, .yk-k1, .yk-k2, .yk-k3, use[y="50"]').forEach((e) => e.remove());
    kopya.setAttribute('viewBox', '5 5 54 10');
    yukleniyor.prepend(kopya);
  }
  yukZaman = setTimeout(() => { yukleniyor.hidden = false; }, 1500);
  const [THREE, { OrbitControls }] = await Promise.all([import('three'), import('three/addons/controls/OrbitControls.js')]);
  const H = window.PlanlaHesap;

  // Mobil / zayıf cihaz: daha az yüzlü boru, seyrek örgü, gölgesiz hafif çizim
  const dusuk = matchMedia('(max-width: 700px)').matches || (navigator.hardwareConcurrency || 4) <= 4;
  const YUZ = dusuk ? 5 : 8;

  const renderer = new THREE.WebGLRenderer({ antialias: !dusuk, alpha: true, preserveDrawingBuffer: false, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dusuk ? 1.5 : 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  if (!dusuk) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }
  const tuval = renderer.domElement;
  tuval.className = 'pl-tuval';
  tuval.setAttribute('role', 'img');
  kap.insertBefore(tuval, kap.firstChild);

  const sahne = new THREE.Scene();
  const kamera = new THREE.PerspectiveCamera(38, 1, 0.1, 400);
  const kontrol = new OrbitControls(kamera, tuval);
  kontrol.enableDamping = false;
  kontrol.maxPolarAngle = Math.PI / 2 - 0.03; // zeminin altına inilmez
  kontrol.screenSpacePanning = true;

  // Stüdyo 3 noktalı ışık + zemin gölgesi
  sahne.add(new THREE.HemisphereLight(0xffffff, 0x7d8590, 1.55));
  const gunes = new THREE.DirectionalLight(0xffffff, 1.75);
  gunes.position.set(10, 18, 12);
  if (!dusuk) {
    gunes.castShadow = true;
    gunes.shadow.mapSize.width = 1024;
    gunes.shadow.mapSize.height = 1024;
    gunes.shadow.camera.near = 1;
    gunes.shadow.camera.far = 65;
    gunes.shadow.camera.left = -18;
    gunes.shadow.camera.right = 18;
    gunes.shadow.camera.top = 18;
    gunes.shadow.camera.bottom = -18;
    gunes.shadow.bias = -0.0005;
  }
  sahne.add(gunes);
  const arka = new THREE.DirectionalLight(0xd8e4ff, 0.65);
  arka.position.set(-12, 8, -10);
  sahne.add(arka);

  // Zemin gölge düzlemi (yalnız gölgeyi gösterir, arka plandaki pafta ızgarasını kapatmaz)
  const golgeMat = new THREE.ShadowMaterial({ opacity: 0.14 });
  const golgeZemin = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), golgeMat);
  golgeZemin.rotation.x = -Math.PI / 2;
  golgeZemin.position.y = -0.002;
  golgeZemin.receiveShadow = true;
  if (!dusuk) sahne.add(golgeZemin);

  const malzemeBoru = new THREE.MeshStandardMaterial({ color: 0xc8cfd8, metalness: 0.45, roughness: 0.36 });
  const malzemeBlok = new THREE.MeshStandardMaterial({ color: 0x7c8490, metalness: 0.35, roughness: 0.48 });
  const malzemeOlcu = new THREE.LineBasicMaterial({ color: 0x1238d6 });
  const boruGeo = new THREE.CylinderGeometry(1, 1, 1, YUZ, 1, true);
  const kutuGeo = new THREE.BoxGeometry(1, 1, 1);

  let boru = null, kutu = null, cizgiler = null, izgara = null, izgaraAna = null;
  let hedefBorular = [], hedefKutular = [];
  let parcaAnim = 0;
  const grup = new THREE.Group();
  sahne.add(grup);
  const etiketKap = kap.querySelector('[data-etiketler]');
  let etiketler = []; // { ad, kap, dugme, p: Vector3 }
  let acikDuzenle = null; // 3B üzerinde açık ölçü düzenleyici
  let odakOlcu = null;

  function renkleriUygula() {
    const cs = getComputedStyle(document.documentElement);
    const koyu = document.documentElement.getAttribute('data-tema') === 'koyu';
    malzemeBoru.color.set(koyu ? 0xdde2e8 : 0xb3bbc6);
    malzemeBlok.color.set(koyu ? 0x9aa3af : 0x5c6470);
    malzemeOlcu.color.set((cs.getPropertyValue('--mavi-yazi') || '#1238D6').trim());
    golgeMat.opacity = koyu ? 0.34 : 0.13;
    const cizgi = (cs.getPropertyValue('--cizgi') || '#C9CED6').trim();
    const yazi = (cs.getPropertyValue('--yazi') || '#101216').trim();
    if (izgara) {
      izgara.material.color.set(cizgi);
      izgara.material.opacity = koyu ? 0.58 : 0.42;
    }
    if (izgaraAna) {
      izgaraAna.material.color.set(koyu ? 0x4b5362 : yazi);
      izgaraAna.material.opacity = koyu ? 0.62 : 0.22;
    }
  }

  const Y = new THREE.Vector3(0, 1, 0);
  const X = new THREE.Vector3(1, 0, 0);
  const s3 = new THREE.Vector3();

  // a → b arası boru (yarıçap r); ölçek animasyonu için kök noktası (a) ve boyu saklanır
  function boruVeri(a, b, r, sira) {
    const d = new THREE.Vector3().subVectors(b, a);
    const L = d.length();
    const quat = new THREE.Quaternion().setFromUnitVectors(Y, d.clone().normalize());
    const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
    const mat = new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(r, L, r));
    return { mat, a: a.clone(), b: b.clone(), quat, r, L, sira };
  }
  function kutuVeri(p, u, sx, sy, sz, sira) {
    return donukKutu(p, new THREE.Quaternion().setFromUnitVectors(Y, u.clone().normalize()), sx, sy, sz, sira);
  }
  function donukKutu(p, quat, sx, sy, sz, sira) {
    const mat = new THREE.Matrix4().compose(p.clone(), quat, new THREE.Vector3(sx, sy, sz));
    return { mat, p: p.clone(), quat, sx, sy, sz, sira };
  }

  function sonMatrisleriYaz() {
    if (boru) {
      hedefBorular.forEach((b, i) => boru.setMatrixAt(i, b.mat));
      boru.instanceMatrix.needsUpdate = true;
    }
    if (kutu) {
      hedefKutular.forEach((k, i) => kutu.setMatrixAt(i, k.mat));
      kutu.instanceMatrix.needsUpdate = true;
    }
  }

  // Parça eklenme geçişi: yeni eklenen (veya kalıp değişiminde tüm) parçalar birleşim yerinden 210 ms'de uzayarak oturur
  function parcalariCanlandir(baslangicSira) {
    cancelAnimationFrame(parcaAnim);
    if (!boru || !kutu) return;
    const bas = performance.now();
    const SURE = 210;
    const mTmp = new THREE.Matrix4();
    const pTmp = new THREE.Vector3();

    const adim = (zaman) => {
      const gecen = zaman - bas;
      let devam = false;
      hedefBorular.forEach((b, i) => {
        if (b.sira < baslangicSira) { boru.setMatrixAt(i, b.mat); return; }
        const gecikme = Math.min(60, (b.sira - baslangicSira) * 14);
        const t = Math.max(0, Math.min(1, (gecen - gecikme) / SURE));
        if (t < 1) devam = true;
        const e = 1 - Math.pow(1 - t, 3); // ease-out cubic
        const olcek = 0.08 + 0.92 * e;
        pTmp.lerpVectors(b.a, b.b, olcek * 0.5);
        s3.set(b.r, b.L * olcek, b.r);
        mTmp.compose(pTmp, b.quat, s3);
        boru.setMatrixAt(i, mTmp);
      });
      hedefKutular.forEach((k, i) => {
        if (k.sira < baslangicSira) { kutu.setMatrixAt(i, k.mat); return; }
        const gecikme = Math.min(60, (k.sira - baslangicSira) * 14);
        const t = Math.max(0, Math.min(1, (gecen - gecikme) / SURE));
        if (t < 1) devam = true;
        const e = 1 - Math.pow(1 - t, 3);
        const olcek = 0.25 + 0.75 * e;
        s3.set(k.sx * olcek, k.sy * olcek, k.sz * olcek);
        mTmp.compose(k.p, k.quat, s3);
        kutu.setMatrixAt(i, mTmp);
      });
      boru.instanceMatrix.needsUpdate = true;
      kutu.instanceMatrix.needsUpdate = true;
      ciz();
      if (devam) parcaAnim = requestAnimationFrame(adim);
    };
    parcaAnim = requestAnimationFrame(adim);
  }

  // 3B ölçü etiketi üzerinde satır içi düzenleyici aç (tıklayıp doğrudan metre değiştirme)
  function duzenleyiciKapat() {
    if (!acikDuzenle) return;
    const cur = acikDuzenle;
    acikDuzenle = null;
    if (cur.kutu && cur.kutu.isConnected) cur.kutu.remove();
    if (cur.dugme) cur.dugme.hidden = false;
  }
  function duzenleyiciAc(item, h) {
    duzenleyiciKapat();
    const ad = item.ad;
    const sinir = H.KALIPLAR[h.kalip].sinir[ad];
    if (!sinir) return;
    item.dugme.hidden = true;
    const kutu = document.createElement('div');
    kutu.className = 'pl-etiket-duzenle';
    const eksi = document.createElement('button');
    eksi.type = 'button'; eksi.textContent = '−'; eksi.setAttribute('aria-label', H.OLCU_ADI[ad] + ' azalt');
    const girdi = document.createElement('input');
    girdi.type = 'number'; girdi.min = String(sinir[0]); girdi.max = String(sinir[1]); girdi.step = '0.5';
    girdi.inputMode = 'decimal'; girdi.value = String(h.olculer[ad]);
    girdi.setAttribute('aria-label', H.OLCU_ADI[ad] + ' (metre)');
    const birim = document.createElement('span');
    birim.textContent = 'm';
    const arti = document.createElement('button');
    arti.type = 'button'; arti.textContent = '+'; arti.setAttribute('aria-label', H.OLCU_ADI[ad] + ' artır');
    kutu.append(eksi, girdi, birim, arti);
    item.kap.appendChild(kutu);
    acikDuzenle = { ad, kutu, dugme: item.dugme };
    let kapatildi = false;

    const uygula = (yeni) => {
      const n = Math.min(sinir[1], Math.max(sinir[0], Math.round(yeni * 10) / 10));
      if (!isFinite(n)) return;
      girdi.value = String(n);
      if (window.Planla && window.Planla.olcuAyarla) window.Planla.olcuAyarla(ad, n);
    };
    eksi.addEventListener('click', () => uygula((Number(girdi.value) || sinir[0]) - 0.5));
    arti.addEventListener('click', () => uygula((Number(girdi.value) || sinir[0]) + 0.5));
    girdi.addEventListener('change', () => { if (!kapatildi) uygula(H.sayiOku(girdi.value)); });
    girdi.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        kapatildi = true;
        duzenleyiciKapat();
        uygula(H.sayiOku(girdi.value));
      } else if (e.key === 'Escape') {
        e.preventDefault();
        kapatildi = true;
        duzenleyiciKapat();
        if (item.dugme.isConnected) item.dugme.focus();
      }
    });
    kutu.addEventListener('pointerdown', (e) => e.stopPropagation());
    girdi.focus();
    girdi.select();
  }

  document.addEventListener('pointerdown', (e) => {
    if (acikDuzenle && !acikDuzenle.kutu.contains(e.target)) duzenleyiciKapat();
  });

  const KISA_AD = { cap: 'ÇAP', en: 'EN', boy: 'BOY', yukseklik: 'YÜKS.' };

  function kur(son, canlandirBas) {
    const h = son.h;
    const k = Math.max(0.2, Math.min(0.6, (son.profil.kesit || 30) / 100)); // kesit (m)
    const rAna = Math.max(0.018, k * 0.08), rOrgu = Math.max(0.008, k * 0.03);
    const y = h.yapi;
    const borular = [], kutular = [];
    const dugumNoktalari = y.dugumler.map((d) => new THREE.Vector3(...d.p));
    const dugumde = (p) => dugumNoktalari.some((n) => n.distanceTo(p) < 0.01);

    // Dairede yerdeki halka kalın kesitte zemine gömülmesin
    const yukselt = (yy) => (h.kalip === 'daire' ? Math.max(yy, k / 2 + 0.02) : yy);

    let parcaSira = 0;
    // Yay parçası: dört ana boru eğri boyunca kısa doğrularla, örgü dört yüzde; bitişte (blok yoksa) ışınsal ek plakası
    const yayParcasi = (u) => {
      const sira = parcaSira++;
      const { r, a0, a1 } = u.yay;
      const yy = yukselt(u.yay.y);
      const blokta = (p) => dugumde(new THREE.Vector3(...p));
      const pay = (k * 0.55) / r;
      const bas = a0 + (blokta(u.a) ? pay : 0);
      const bit = a1 - (blokta(u.b) ? pay : 0);
      const koseler = [[1, 1], [1, -1], [-1, -1], [-1, 1]]; // [dışa, yukarı] yönleri
      const al = (t, c) => {
        const aci = bas + (bit - bas) * t, rr = r + c[0] * k / 2;
        return new THREE.Vector3(rr * Math.cos(aci), yy + c[1] * k / 2, rr * Math.sin(aci));
      };
      const dilim = Math.max(3, Math.ceil((bit - bas) / THREE.MathUtils.degToRad(dusuk ? 10 : 6)));
      koseler.forEach((c) => {
        for (let j = 0; j < dilim; j++) borular.push(boruVeri(al(j / dilim, c), al((j + 1) / dilim, c), rAna, sira));
      });
      const adim = Math.max(1, Math.round(r * (bit - bas) / (k * (dusuk ? 1.4 : 1))));
      for (let f = 0; f < 4; f++) {
        const c1 = koseler[f], c2 = koseler[(f + 1) % 4];
        for (let j = 0; j < adim; j++) {
          borular.push(boruVeri(al(j / adim, j % 2 ? c2 : c1), al((j + 1) / adim, j % 2 ? c1 : c2), rOrgu, sira));
        }
      }
      if (u.parcalar && !blokta(u.b)) { // parça boyu tanımsızsa ek plakası yok
        const isin = new THREE.Vector3(Math.cos(a1), 0, Math.sin(a1)), teget = new THREE.Vector3(-Math.sin(a1), 0, Math.cos(a1));
        const taban = new THREE.Matrix4().makeBasis(isin, teget, new THREE.Vector3().crossVectors(isin, teget));
        const quat = new THREE.Quaternion().setFromRotationMatrix(taban);
        kutular.push(donukKutu(new THREE.Vector3(r * Math.cos(a1), yy, r * Math.sin(a1)), quat, k * 1.12, 0.03, k * 1.12, sira));
      }
    };
    y.uyeler.forEach((u) => {
      if (u.yay) { yayParcasi(u); return; }
      const A = new THREE.Vector3(...u.a), B = new THREE.Vector3(...u.b);
      const aBlokta = dugumde(A), bBlokta = dugumde(B); // ham konumla bakılır
      if (A.y > 0) A.y = yukselt(A.y); // silindir ayağı yükseltilen alt halka / blokla hizalı; yerdeki ayak yerde kalır
      const yon = new THREE.Vector3().subVectors(B, A).normalize();
      const ref = Math.abs(yon.dot(Y)) > 0.9 ? X : Y;
      const p1 = new THREE.Vector3().crossVectors(yon, ref).normalize().multiplyScalar(k / 2);
      const p2 = new THREE.Vector3().crossVectors(yon, p1).normalize().multiplyScalar(k / 2);
      const bas = A.clone().addScaledVector(yon, aBlokta ? k * 0.55 : 0);
      const son_ = B.clone().addScaledVector(yon, bBlokta ? -k * 0.55 : 0);
      const parcalar = u.parcalar && u.parcalar.length ? u.parcalar : [u.uzunluk];
      const tum = parcalar.reduce((s, x) => s + x, 0);
      const koseler = [p1.clone().add(p2), p1.clone().sub(p2), p1.clone().negate().sub(p2), p1.clone().negate().add(p2)];
      let t0 = 0;
      parcalar.forEach((pr, i) => {
        const sira = parcaSira++;
        const t1 = t0 + pr / tum;
        const a = bas.clone().lerp(son_, t0), b = bas.clone().lerp(son_, t1);
        const pl = a.distanceTo(b);
        koseler.forEach((c) => borular.push(boruVeri(a.clone().add(c), b.clone().add(c), rAna, sira)));
        const adim = Math.max(1, Math.round(pl / (k * (dusuk ? 1.4 : 1))));
        for (let f = 0; f < 4; f++) {
          const c1 = koseler[f], c2 = koseler[(f + 1) % 4];
          for (let j = 0; j < adim; j++) {
            const s0 = j / adim, s1 = (j + 1) / adim;
            const ilk = j % 2 ? c2 : c1, ikinci = j % 2 ? c1 : c2;
            borular.push(boruVeri(a.clone().lerp(b, s0).add(ilk), a.clone().lerp(b, s1).add(ikinci), rOrgu, sira));
          }
        }
        if (i < parcalar.length - 1) kutular.push(kutuVeri(b, yon, k * 1.12, 0.03, k * 1.12, sira));
        t0 = t1;
      });
    });
    y.dugumler.forEach((d) => {
      const p = new THREE.Vector3(...d.p);
      p.y = yukselt(p.y);
      if (d.tur === 'kayar') kutular.push(kutuVeri(p, Y, k * 1.7, k * 1.3, k * 1.7, 0));
      else kutular.push(kutuVeri(p, Y, k * 1.1, k * 1.1, k * 1.1, 0));
    });
    y.plakalar.forEach((pl) => {
      const g = h.kalip === 'sahne' ? k * 3.2 : k * 2.2;
      kutular.push(kutuVeri(new THREE.Vector3(pl[0], 0.012, pl[2]), Y, g, 0.024, g, 0));
    });
    if (h.kalip === 'sahne') {
      y.uyeler.filter((u) => u.ad === 'Kule').forEach((u) => kutular.push(kutuVeri(new THREE.Vector3(...u.b), Y, k * 1.3, 0.03, k * 1.3, 0)));
    }

    if (boru) { grup.remove(boru); boru.dispose(); }
    if (kutu) { grup.remove(kutu); kutu.dispose(); }
    hedefBorular = borular;
    hedefKutular = kutular;
    boru = new THREE.InstancedMesh(boruGeo, malzemeBoru, borular.length);
    kutu = new THREE.InstancedMesh(kutuGeo, malzemeBlok, Math.max(1, kutular.length));
    kutu.count = kutular.length;
    if (!dusuk) { boru.castShadow = true; kutu.castShadow = true; }
    sonMatrisleriYaz();
    grup.add(boru, kutu);

    // Ölçü okları ve doğrudan tıklanabilir etiketler
    if (cizgiler) { grup.remove(cizgiler); cizgiler.geometry.dispose(); }
    const nk = [];
    const onceAcikAd = acikDuzenle ? acikDuzenle.ad : null;
    duzenleyiciKapat();
    etiketKap.textContent = '';
    etiketler = [];
    y.olcu.forEach((o) => {
      const a = new THREE.Vector3(...o.a), b = new THREE.Vector3(...o.b);
      const yon = new THREE.Vector3().subVectors(b, a).normalize();
      const dik = Math.abs(yon.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      const ok = 0.22;
      const yan = new THREE.Vector3().crossVectors(yon, dik).normalize();
      const ekle = (p, r) => nk.push(p.x, p.y, p.z, r.x, r.y, r.z);
      ekle(a, b);
      [[a, 1], [b, -1]].forEach(([u, sg]) => {
        ekle(u, u.clone().addScaledVector(yon, ok * sg).addScaledVector(dik, ok * 0.45));
        ekle(u, u.clone().addScaledVector(yon, ok * sg).addScaledVector(dik, -ok * 0.45));
        ekle(u.clone().addScaledVector(yan, 0.15), u.clone().addScaledVector(yan, -0.15));
      });
      const elKap = document.createElement('div');
      elKap.className = 'pl-etiket-kap';
      const dugme = document.createElement('button');
      dugme.type = 'button';
      dugme.className = 'pl-etiket' + (odakOlcu === o.ad ? ' odak' : '');
      dugme.setAttribute('data-olcu-etiket', o.ad);
      dugme.title = H.OLCU_ADI[o.ad] + ' ölçüsünü değiştir';
      dugme.innerHTML = `<span class="pl-etiket-ad">${KISA_AD[o.ad] || ''}</span><span>${H.m(h.olculer[o.ad])} m</span>`;
      elKap.appendChild(dugme);
      etiketKap.appendChild(elKap);
      const item = { ad: o.ad, kap: elKap, dugme, p: a.clone().add(b).multiplyScalar(0.5) };
      dugme.addEventListener('click', (e) => { e.stopPropagation(); duzenleyiciAc(item, h); });
      etiketler.push(item);
      if (onceAcikAd === o.ad) duzenleyiciAc(item, h);
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(nk, 3));
    cizgiler = new THREE.LineSegments(geo, malzemeOlcu);
    grup.add(cizgiler);

    // Çift yoğunluklu zemin ızgarası: 1 m ince kareler + 2 m teknik ana çizgiler
    const boyut = Math.ceil((Math.max(h.olculer.cap || 0, h.olculer.en, h.olculer.boy || 0, 4) + 6) / 2) * 2;
    if (izgara) { sahne.remove(izgara); izgara.geometry.dispose(); izgara.material.dispose(); }
    if (izgaraAna) { sahne.remove(izgaraAna); izgaraAna.geometry.dispose(); izgaraAna.material.dispose(); }
    izgara = new THREE.GridHelper(boyut, boyut);
    izgara.material.transparent = true;
    izgara.material.opacity = 0.42;
    izgaraAna = new THREE.GridHelper(boyut, Math.max(2, boyut / 2));
    izgaraAna.position.y = 0.001;
    izgaraAna.material.transparent = true;
    izgaraAna.material.opacity = 0.22;
    sahne.add(izgara, izgaraAna);
    renkleriUygula();

    tuval.setAttribute('aria-label', '3B görünüm: ' + H.ozet(h));
    if (canlandirBas !== null && canlandirBas < parcaSira) parcalariCanlandir(canlandirBas);
    return { h, parcaSira };
  }

  // Kamera: yapıyı kadraja sığdıran uzaklık; hazır açılar (3B / Önden / Yandan / Üstten)
  let hedefMerkez = new THREE.Vector3(), yaricap = 5, aci = 'iso';
  const ACILAR = { iso: [1, 0.72, 1.32], on: [0, 0.08, 1], yan: [1, 0.08, 0], ust: [0, 1, 0.0001] };
  function cerceveHesapla(h) {
    const o = h.olculer;
    const yuk = h.kalip === 'duz' || h.tip === 'halka' ? 0.6 : o.yukseklik;
    const en = o.cap || o.en; // dairede genişlik her yönde çap kadardır
    hedefMerkez = new THREE.Vector3(0, yuk / 2, 0);
    yaricap = Math.max(1.5, 0.5 * Math.sqrt(en * en + (o.boy || 0) * (o.boy || 0) + yuk * yuk) + 0.9);
  }
  function kameraKonumu(ad) {
    const d = new THREE.Vector3(...ACILAR[ad]).normalize();
    const uz = yaricap / Math.sin(THREE.MathUtils.degToRad(kamera.fov / 2)) * (kamera.aspect < 1 ? 1.25 / kamera.aspect : 1.02);
    return hedefMerkez.clone().addScaledVector(d, uz);
  }
  let animasyon = 0;
  function aciyaGit(ad, hemen) {
    aci = ad;
    if (sahneSutun) sahneSutun.querySelectorAll('[data-aci]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.aci === ad)));
    kontrol.maxPolarAngle = ad === 'ust' ? Math.PI : Math.PI / 2 - 0.03;
    const p1 = kameraKonumu(ad), t1 = hedefMerkez.clone();
    cancelAnimationFrame(animasyon);
    if (hemen) { kamera.position.copy(p1); kontrol.target.copy(t1); kontrol.update(); ciz(); return; }
    const p0 = kamera.position.clone(), t0 = kontrol.target.clone(), bas = performance.now();
    const adim = (zaman) => {
      const t = Math.min(1, (zaman - bas) / 240), e = 1 - Math.pow(1 - t, 3);
      kamera.position.lerpVectors(p0, p1, e);
      kontrol.target.lerpVectors(t0, t1, e);
      kontrol.update();
      ciz();
      if (t < 1) animasyon = requestAnimationFrame(adim);
    };
    animasyon = requestAnimationFrame(adim);
  }

  const v = new THREE.Vector3();
  function etiketleriYerlestir() {
    const g = tuval.clientWidth, y = tuval.clientHeight;
    etiketler.forEach(({ kap: el, p }) => {
      v.copy(p).project(kamera);
      const gorunur = v.z < 1 && v.x > -1.08 && v.x < 1.08 && v.y > -1.08 && v.y < 1.08;
      el.style.display = gorunur ? '' : 'none';
      if (gorunur) el.style.transform = `translate(${((v.x + 1) / 2) * g}px, ${((1 - v.y) / 2) * y}px) translate(-50%, -50%)`;
    });
  }
  function ciz() { renderer.render(sahne, kamera); etiketleriYerlestir(); }

  function boyutla() {
    const g = kap.clientWidth, y = kap.clientHeight;
    if (!g || !y) return;
    renderer.setSize(g, y, false);
    kamera.aspect = g / y;
    kamera.updateProjectionMatrix();
    if (oncekiKalip !== null) {
      kamera.position.copy(kameraKonumu(aci));
      kontrol.target.copy(hedefMerkez);
      kontrol.update();
    }
    ciz();
  }

  kontrol.addEventListener('change', ciz);
  kontrol.addEventListener('start', () => {
    duzenleyiciKapat();
    if (aci !== 'iso' && sahneSutun) sahneSutun.querySelectorAll('[data-aci]').forEach((b) => b.setAttribute('aria-pressed', 'false'));
  });
  tuval.addEventListener('dblclick', () => aciyaGit('iso', false));
  if ('ResizeObserver' in window) new ResizeObserver(boyutla).observe(kap);
  else window.addEventListener('resize', boyutla);
  new MutationObserver(() => { renkleriUygula(); ciz(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-tema'] });

  document.addEventListener('planla:olcu-odak', (e) => {
    odakOlcu = e.detail && e.detail.ad;
    etiketler.forEach((it) => it.dugme.classList.toggle('odak', it.ad === odakOlcu));
  });

  let oncekiKalip = null, oncekiOlcu = '', oncekiParcaSira = 0;
  function yeniPlan(son) {
    if (!son) return;
    const yapiAdi = son.h.kalip + '/' + son.h.tip; // daire tipi değişimi de yeni kalıp gibi kurulur
    const kalipDegisti = oncekiKalip !== null && yapiAdi !== oncekiKalip;
    const canlandirBas = oncekiKalip === null ? null : (kalipDegisti ? 0 : oncekiParcaSira);
    const { h, parcaSira } = kur(son, canlandirBas);
    cerceveHesapla(h);
    const olcu = JSON.stringify(h.olculer) + (h.orta ? '+o' : '');
    if (oncekiKalip === null) aciyaGit('iso', true);
    else if (kalipDegisti) aciyaGit(aci, false);
    else if (olcu !== oncekiOlcu) aciyaGit(aci, true);
    else ciz();
    oncekiKalip = yapiAdi; oncekiOlcu = olcu; oncekiParcaSira = parcaSira;
  }
  document.addEventListener('planla:degisti', (e) => yeniPlan(e.detail));
  document.addEventListener('planla:sifirla', () => { duzenleyiciKapat(); aciyaGit('iso', true); });

  // Teklif kaydına eklenecek küçük görüntü: 3B açıdan 480×320 PNG (son matrislerle)
  window.Planla3D = {
    goruntu() {
      if (!tuval.width || !tuval.height) return null; // görünmeyen tuval: oran hesaplanamaz, plan görüntüsüz kaydedilir
      cancelAnimationFrame(parcaAnim);
      sonMatrisleriYaz();
      const once = { p: kamera.position.clone(), t: kontrol.target.clone() };
      kamera.position.copy(kameraKonumu('iso')); kontrol.target.copy(hedefMerkez); kontrol.update();
      renderer.render(sahne, kamera);
      const k = document.createElement('canvas');
      k.width = 480; k.height = 320;
      const c = k.getContext('2d');
      const oran = Math.min(480 / tuval.width, 320 / tuval.height);
      const gw = tuval.width * oran, gy = tuval.height * oran;
      c.drawImage(tuval, (480 - gw) / 2, (320 - gy) / 2, gw, gy);
      kamera.position.copy(once.p); kontrol.target.copy(once.t); kontrol.update(); ciz();
      return k.toDataURL('image/png');
    },
  };

  if (sahneSutun) {
    sahneSutun.querySelectorAll('[data-aci]').forEach((b) => b.addEventListener('click', () => aciyaGit(b.dataset.aci)));
  }
  boyutla();
  const ilk = window.Planla && window.Planla.son();
  if (ilk) yeniPlan(ilk);
  else document.addEventListener('planla:hazir', (e) => yeniPlan(e.detail), { once: true });
  clearTimeout(yukZaman);
  kap.classList.add('pl-3d-hazir');
  kok.classList.add('pl-3d');
  kok.classList.remove('pl-3d-bekle');
  yukleniyor.hidden = true;
  boyutla();
}
