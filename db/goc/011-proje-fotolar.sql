-- Çalışma galerisi ve toplu içe aktarma taslakları. Tekrar çalıştırmak güvenli (IF NOT EXISTS).
-- Kapak fotoğrafı projeler.gorsel'de kalır (liste, vitrin, alt bilgi /gorsel/:id ile onu kullanır; eski projeler bozulmaz).
-- proje_fotolar kapağın DIŞINDAKİ galeri fotoğraflarıdır; satırın baytları hiç değişmez (adres /gorsel/foto/:id sonsuza dek
-- önbelleklenebilir). "Kapak yap" satırı silip eski kapağı yeni satır olarak ekler (routes/yonetim-calisma.js).
CREATE TABLE IF NOT EXISTS proje_fotolar (
  id            SERIAL PRIMARY KEY,
  proje_id      INTEGER NOT NULL REFERENCES projeler (id) ON DELETE CASCADE,
  gorsel        BYTEA NOT NULL,                -- tam boy (≤1600 px WebP)
  gorsel_kucuk  BYTEA NOT NULL,                -- küçük boy (≤600 px WebP)
  gorsel_tip    TEXT NOT NULL DEFAULT 'image/webp',
  sira          INTEGER NOT NULL DEFAULT 0,
  olusturma     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS proje_fotolar_proje_idx ON proje_fotolar (proje_id, sira, id);

-- Toplu içe aktarma (/yonetim/iceaktar): önizleme ile onay arasında işlenmiş satırlar ve fotoğraflar burada bekler.
-- Dosya sistemine hiçbir şey yazılmaz (yol geçişi yok; ücretsiz sunucunun diski de kalıcı değil). Belirteç rastgele 32 hex,
-- yalnız onu oluşturan yönetici kullanabilir; 2 saatten eski taslaklar yeni önizlemede silinir.
CREATE TABLE IF NOT EXISTS iceaktar_taslak (
  belirtec      TEXT PRIMARY KEY CHECK (belirtec ~ '^[0-9a-f]{32}$'),
  kullanici_id  INTEGER NOT NULL REFERENCES kullanicilar (id) ON DELETE CASCADE,
  satirlar      JSONB NOT NULL,
  olusturma     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS iceaktar_taslak_foto (
  belirtec      TEXT NOT NULL REFERENCES iceaktar_taslak (belirtec) ON DELETE CASCADE,
  sira          INTEGER NOT NULL,
  ad            TEXT NOT NULL,
  gorsel        BYTEA NOT NULL,
  gorsel_kucuk  BYTEA NOT NULL,
  PRIMARY KEY (belirtec, sira)
);
