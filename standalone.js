(function () {
  'use strict';
  var statusEl = document.getElementById('status');
  var frame = document.getElementById('frame');
  var params = new URLSearchParams(window.location.search);
  var handoff = String(params.get('handoff') || '').trim();
  var consent = params.get('consent') === '1';

  function showError(message) {
    if (!statusEl) return;
    statusEl.textContent = message;
    statusEl.classList.remove('hidden');
  }

  function cleanTopUrl() {
    try {
      var url = new URL(window.location.href);
      url.searchParams.delete('handoff');
      if (consent) url.searchParams.set('consent', '1');
      window.history.replaceState(null, '', url.pathname + url.search);
    } catch (err) {
      /* ignore */
    }
  }

  window.addEventListener('message', function (event) {
    if (event.origin !== window.location.origin) return;
    if (event.data && event.data.type === 'sparkcord-standalone-ready') cleanTopUrl();
  });

  function escapeAttr(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  async function boot() {
    try {
      var resp = await fetch('/api/live/standalone', {
        headers: { 'bypass-tunnel-reminder': '1' },
        cache: 'no-store',
      });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      var html = await resp.text();
      html = html.replace(/^\s*<\?xml[^>]*\?>\s*/i, '');
      var attrs = ' data-sparkcord-standalone="1"';
      if (handoff) attrs += ' data-handoff="' + escapeAttr(handoff) + '"';
      if (consent) attrs += ' data-consent="1"';
      if (!/<html\b[^>]*>/i.test(html)) throw new Error('Unexpected Live page');
      html = html.replace(/<html\b([^>]*)>/i, function (_match, existing) {
        return '<html' + existing + attrs + '>';
      });
      frame.addEventListener('load', function () {
        statusEl.classList.add('hidden');
      }, { once: true });
      frame.srcdoc = html;
    } catch (err) {
      showError('Could not load SparkCord Live in this browser. Go back to Discord and open the camera link again.');
    }
  }

  boot();
})();
