-- Alt bilgi imzasının fotoğrafları (footer'daki dev "kiralık truss" yazısı): yönetimden seçilen yuvalar. Tekrar çalıştırmak güvenli.
-- Yuva: h1..h12 (harf başına modunda soldan sağa 12 harf) ya da tek (tek fotoğraf modu). Satırı olmayan yuva
-- config/footer-fotolar.js'teki varsayılana düşer. proje_id boşsa varsayılan fotoğraf kalır, yalnız odak değişmiştir.
-- Proje silinirse satır da düşer (yuva yeniden varsayılana döner). Odak: dikey yer, 0 üst … 1 alt.
CREATE TABLE IF NOT EXISTS altbilgi_fotolar (
  yuva        TEXT PRIMARY KEY CHECK (yuva ~ '^(h([1-9]|1[0-2])|tek)$'),
  proje_id    INTEGER REFERENCES projeler (id) ON DELETE CASCADE,
  odak        NUMERIC(4, 3) NOT NULL DEFAULT 0.5 CHECK (odak BETWEEN 0 AND 1),
  guncelleme  TIMESTAMPTZ NOT NULL DEFAULT now()
);
