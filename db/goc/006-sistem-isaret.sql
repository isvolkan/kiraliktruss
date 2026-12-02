-- Sistem işaretleri: "bu işlem uygulandı" gibi tek satırlık kalıcı notlar. Tekrar çalıştırmak güvenli (IF NOT EXISTS).
-- Kullanan: db/seed.js → anahtar 'admin_sifre_sifirlama:<e-posta>', deger = o sıfırlamada kullanılan şifrenin bcrypt özeti
-- (düz metin ya da hızlı özet saklanmaz). Aynı şifreyle ikinci kez sıfırlama yapılmasın diye.
CREATE TABLE IF NOT EXISTS sistem_isaretleri (
  anahtar  TEXT PRIMARY KEY,
  deger    TEXT NOT NULL,
  zaman    TIMESTAMPTZ NOT NULL DEFAULT now()
);
