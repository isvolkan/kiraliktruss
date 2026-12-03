// Çalışmalar süzgecinin önizlemesi: "yeni yıl / yeni tür gelince süzgeç nasıl görünür?" (/calismalar?onizleme=1 | 2).
// Gerçek projeler (yalnız OKUNUR) belleğe alınır, üstüne bellekte sahte projeler eklenir; süzme, sayım ve sayfalama bellekte
// yapılır. Veritabanına HİÇBİR ŞEY YAZILMAZ. Sahte projelerin fotoğrafı mevcut proje fotoğraflarından ödünç alınır.
//   1: 2020–2026 arası sahte projeler + yeni tür "Konser"            (yeni yıllar kirişe eklenir, 4. tür kelimesi)
//   2: yıllar 2009–2030, 8 tür                                         (tür ve yıl şeritleri yatay kayar)
// Yalnız yönetici oturumu açıkken ya da NODE_ENV !== 'production' iken çalışır; canlıda girişsiz ziyaretçi için parametre yok sayılır.

const SEVIYELER = ['1', '2'];

// Önizleme seviyesi ('1' | '2') ya da '' (kapalı)
function seviye(req, deger) {
  const v = typeof deger === 'string' ? deger : '';
  if (!SEVIYELER.includes(v)) return '';
  const yonetici = !!(req.session && req.session.kullanici);
  return yonetici || process.env.NODE_ENV !== 'production' ? v : '';
}

const SEHIRLER = ['İstanbul', 'Ankara', 'İzmir', 'Bursa', 'Antalya', 'Konya', 'Kocaeli', 'Eskişehir', 'Gaziantep', 'Samsun'];
const EK_TURLER = {
  1: [['konser', 'Konser']],
  2: [['konser', 'Konser'], ['lansman', 'Lansman'], ['kongre', 'Kongre'], ['dugun-nisan', 'Düğün & Nişan'], ['ic-mekan', 'İç mekan']],
};
const ADLAR = { fuar: 'Fuarı', etkinlik: 'Etkinliği', kurumsal: 'Toplantısı', konser: 'Konseri', lansman: 'Lansmanı', kongre: 'Kongresi', 'dugun-nisan': 'Düğünü', 'ic-mekan': 'Salonu' };

// Sahte projeler. fotolar: [{ id, v }] (fotoğrafı olan gerçek projeler; görsel adresi bunlardan). sehirler: gerçek işlerin şehirleri
// (haritada eşlemesi olan adlar; yoksa SEHIRLER). Belirlenimci: aynı girdi aynı çıktı.
function sahteProjeler(sev, fotolar, sehirler = SEHIRLER) {
  const turler = ['fuar', 'fuar', 'etkinlik', 'kurumsal', ...EK_TURLER[sev].map(([k]) => k)];
  const [ilk, son] = sev === '2' ? [2020, 2030] : [2020, 2026];
  const sonuc = [];
  let n = 0;
  for (let yil = ilk; yil <= son; yil++) {
    const adet = 2 + ((yil * 7) % 4); // yıl başına 2–5 iş
    for (let i = 0; i < adet; i++, n++) {
      const tur = turler[(n * 3 + yil) % turler.length];
      const foto = fotolar.length ? fotolar[(n * 5) % fotolar.length] : null;
      sonuc.push({
        id: foto ? foto.id : null, v: foto ? foto.v : null, sahte: true, sira: -1 - n,
        musteri: `Örnek müşteri ${n + 1}`,
        etkinlik: `Örnek ${ADLAR[tur] || 'Etkinliği'} ${yil}`,
        sehir: sehirler[(n + yil) % sehirler.length], yil, tur,
      });
    }
  }
  // Her ek türün en az bir işi olsun (seviye 2'de az işli türler şeridin sonunda)
  for (const [k] of EK_TURLER[sev]) {
    if (!sonuc.some((p) => p.tur === k)) sonuc.push({ ...sonuc[0], musteri: `Örnek müşteri ${++n}`, tur: k, sira: -1 - n });
  }
  return sonuc;
}

// Gerçek + sahte veriyle sayfanın bütün verisi (routes/site.js /calismalar'ın SQL yolunun bellekteki karşılığı).
// gercek: [{ id, musteri, etkinlik, sehir, yil, tur, v }], filtre: { tur, sehir, yil, yilMin, yilMax, q }
function hazirla({ sev, gercek, fotolar, filtre, istenenSayfa, sayfaBoyu, adlar }) {
  const gercekSehirler = [...new Set(gercek.map((p) => p.sehir).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'tr'));
  const hepsi = [...gercek.map((p) => ({ ...p, sira: p.id })), ...sahteProjeler(sev, fotolar, gercekSehirler.length ? gercekSehirler : SEHIRLER)];
  const turAdlari = Object.assign(Object.create(null), adlar || {});
  for (const [k, ad] of EK_TURLER[sev]) if (!turAdlari[k]) turAdlari[k] = ad;

  const turSayilari = Object.assign(Object.create(null), { tumu: 0 }); // ad / tür anahtarı "constructor" olabilir: prototipsiz
  for (const p of hepsi) { if (!p.tur) continue; turSayilari[p.tur] = (turSayilari[p.tur] || 0) + 1; turSayilari.tumu++; }

  const q = (filtre.q || '').trim().toLocaleLowerCase('tr-TR');
  const uyan = hepsi.filter((p) =>
    (!filtre.tur || !Object.hasOwn(turSayilari, filtre.tur) || filtre.tur === 'tumu' || p.tur === filtre.tur)
    && (!filtre.sehir || p.sehir === filtre.sehir)
    && (!filtre.yil || p.yil === +filtre.yil)
    && (!filtre.yilMin || (p.yil != null && p.yil >= +filtre.yilMin))
    && (!filtre.yilMax || (p.yil != null && p.yil <= +filtre.yilMax))
    && (!q || `${p.musteri} ${p.etkinlik || ''}`.toLocaleLowerCase('tr-TR').includes(q)));
  const yeniden = (a, b) => (b.yil ?? -Infinity) - (a.yil ?? -Infinity) || b.sira - a.sira;
  uyan.sort(yeniden);

  const toplam = uyan.length;
  const sayfaSayisi = Math.max(1, Math.ceil(toplam / sayfaBoyu));
  const sayfa = Math.min(istenenSayfa, sayfaSayisi);
  const projeler = uyan.slice((sayfa - 1) * sayfaBoyu, sayfa * sayfaBoyu);

  const sehirBilgi = Object.create(null), yilSayilari = {}, sehirOrnek = Object.create(null); // şehir adı serbest metin ("toString")
  for (const p of [...hepsi].sort(yeniden)) {
    if (p.yil != null) yilSayilari[p.yil] = (yilSayilari[p.yil] || 0) + 1;
    if (!p.sehir) continue;
    const b = sehirBilgi[p.sehir] || (sehirBilgi[p.sehir] = { n: 0, ilk: null, son: null });
    b.n++;
    if (p.yil != null) { b.ilk = b.ilk == null ? p.yil : Math.min(b.ilk, p.yil); b.son = b.son == null ? p.yil : Math.max(b.son, p.yil); }
    const o = sehirOrnek[p.sehir] || (sehirOrnek[p.sehir] = []);
    if (o.length < 12 && p.id) o.push(p);
  }
  return {
    projeler, toplam, sayfa, sayfaSayisi, turSayilari, turAdlari, yilSayilari, sehirBilgi, sehirOrnek,
    sehirler: Object.keys(sehirBilgi).sort((a, b) => a.localeCompare(b, 'tr')),
    yillar: Object.keys(yilSayilari).map(Number).sort((a, b) => b - a),
    sonCalismalar: projeler.length ? [] : [...hepsi].sort(yeniden).slice(0, 4),
  };
}

module.exports = { SEVIYELER, seviye, sahteProjeler, hazirla, EK_TURLER };
