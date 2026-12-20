/* Fills the badge from /mirror-manifest.json. Without JS the static text written by the sync script stays. */
(function () {
  var badges = document.querySelectorAll('.mirror-badge');
  if (!badges.length || !window.fetch) return;
  fetch('/mirror-manifest.json', { cache: 'no-cache' }).then(function (r) {
    if (!r.ok) throw new Error('manifest ' + r.status);
    return r.json();
  }).then(function (m) {
    var age = (Date.now() - Date.parse(m.synced_at)) / 36e5;
    var state = age > 48 ? 'stale' : 'ok';
    var text = (state === 'ok' ? 'IN SYNC' : 'STALE') + ' | ' + m.synced_at.replace('T', ' ').replace(/:\d\dZ$/, ' UTC');
    badges.forEach(function (b) {
      b.setAttribute('data-state', state);
      var s = b.querySelector('[data-mirror-status]'); if (s) s.textContent = text;
    });
    document.querySelectorAll('[data-manifest]').forEach(function (el) {
      var v = m, k = el.getAttribute('data-manifest').split('.');
      for (var i = 0; i < k.length && v != null; i++) v = v[k[i]];
      if (v != null) el.textContent = String(v);
    });
  }).catch(function () {
    badges.forEach(function (b) { b.setAttribute('data-state', 'unknown'); });
  });
})();
