// Takvim günü yardımcıları (YYYY-AA-GG). Site Türkiye'de çalışır: "bugün" sunucunun saatine (Render'da UTC) göre değil
// İstanbul takvimine göre belirlenir.

// Gerçekten var olan bir takvim günü mü? JavaScript 2026-02-31'i sessizce 3 Mart'a taşır, PostgreSQL ise hata verir (500);
// bu yüzden ayrıştırılan günün geri yazılınca aynı kaldığı denetlenir. Yıl 1900–9999 (PostgreSQL 0000 yılını kabul etmez).
function gecerliIsoGun(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s) || Number(s.slice(0, 4)) < 1900) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// İstanbul'da bugünün tarihi (YYYY-AA-GG; en-CA yerel biçimi ISO sırasıdır)
const bugunIstanbul = (an = new Date()) => an.toLocaleDateString('en-CA', { timeZone: 'Europe/Istanbul' });

module.exports = { gecerliIsoGun, bugunIstanbul };
