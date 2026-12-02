// Olay işaretçisi: telefon / WhatsApp / e-posta / harita bağlantısı tıklamaları, planlayıcıdan teklif sayfasına geçiş ve
// sayfa açılışı (günlük sayaç) için sunucuya POST /olay gönderir. Çerez, depolama, kimlik YOK; gönderilen yalnız
// {tur, yol}. Bağlantıya data-olay="arama|whatsapp|eposta|harita" yazılırsa o tür kullanılır, yoksa adresten anlaşılır.
(function () {
  'use strict';
  if (location.pathname.indexOf('/yonetim') === 0) return;

  var gonderildi = {}; // aynı olay kısa sürede yinelenmesin (çift tık)
  function gonder(tur, yol) {
    var an = Date.now();
    var anahtar = tur + '|' + yol;
    if (gonderildi[anahtar] && an - gonderildi[anahtar] < 5000) return;
    gonderildi[anahtar] = an;
    var govde = new URLSearchParams({ tur: tur, yol: yol }).toString();
    try {
      if (navigator.sendBeacon && navigator.sendBeacon('/olay', new Blob([govde], { type: 'application/x-www-form-urlencoded' }))) return;
    } catch (e) { /* aşağıdaki yedeğe düş */ }
    try {
      fetch('/olay', { method: 'POST', body: govde, keepalive: true, credentials: 'same-origin',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }).catch(function () {});
    } catch (e) { /* günlük tutulamazsa site etkilenmez */ }
  }

  // Bağlantının türü: önce data-olay, sonra adresin biçimi
  function turu(a) {
    var d = a.getAttribute('data-olay');
    if (d) return d;
    var h = (a.getAttribute('href') || '').trim().toLowerCase();
    if (h.indexOf('tel:') === 0) return 'arama';
    if (h.indexOf('mailto:') === 0) return 'eposta';
    if (/^(https?:)?\/\/(wa\.me|api\.whatsapp\.com|web\.whatsapp\.com|chat\.whatsapp\.com)\b/.test(h) || h.indexOf('whatsapp:') === 0) return 'whatsapp';
    if (/^(https?:)?\/\/((www|maps)\.)?(google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|openstreetmap\.org|maps\.apple\.com)/.test(h)) return 'harita';
    return '';
  }

  var yol = location.pathname;
  function tikla(e) {
    if (e.type === 'auxclick' && e.button !== 1) return; // orta tuş: yeni sekmede açma
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var t = turu(a);
    if (t) gonder(t, yol);
  }
  document.addEventListener('click', tikla, true);
  document.addEventListener('auxclick', tikla, true);

  // Sayfa açılışı (günlük toplam sayaç). Geri/ileri önbelleğinden dönüşte yeniden sayılmaz.
  gonder('sayfa', yol);
  // Planlayıcıdan gelen teklif sayfası: adreste plan numarası var
  if (yol === '/teklif' && /[?&]plan=/.test(location.search)) gonder('plan_teklif', yol);
})();
