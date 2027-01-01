(function () {
  'use strict';
  var PROD_APP_ORIGIN = 'https://1587037699351773399.discordsays.com';
  var statusEl = document.getElementById('status');
  var frame = document.getElementById('frame');
  var landingEl = document.getElementById('landing');
  var landingLink = document.getElementById('landing-open');
  var params = new URLSearchParams(window.location.search);
  var handoff = String(params.get('handoff') || '').trim();
  var consent = params.get('consent') === '1';
  var host = String(window.location.hostname || '').toLowerCase();
  var viaDiscordProxy = /(^|\.)discordsays\.com$/i.test(host);
  var isLocalHost = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  var hostedMode = !viaDiscordProxy && !isLocalHost;

  function showError(message) {
    if (!statusEl) return;
    statusEl.textContent = message;
    statusEl.classList.remove('hidden');
  }

  function hideLanding() {
    if (landingEl) landingEl.classList.add('hidden');
    if (frame) frame.classList.remove('hidden');
  }

  function showLanding() {
    if (statusEl) statusEl.classList.add('hidden');
    if (frame) frame.classList.add('hidden');
    if (landingEl) landingEl.classList.remove('hidden');
    if (landingLink) {
      try {
        landingLink.href = 'https://discord.com/app';
        landingLink.rel = 'noopener noreferrer';
      } catch (err) {
        /* ignore */
      }
    }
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

  function escapeAttr(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function appOrigin() {
    try {
      if (window.SPARKCORD_LIVE_APP_ORIGIN) return String(window.SPARKCORD_LIVE_APP_ORIGIN).replace(/\/+$/, '');
    } catch (err) {
      /* ignore */
    }
    return PROD_APP_ORIGIN;
  }

  function bootHosted() {
    if (!handoff) {
      showLanding();
      return;
    }
    var origin = appOrigin();
    var target = new URL('/standalone.html', origin);
    target.searchParams.set('handoff', handoff);
    if (consent) target.searchParams.set('consent', '1');

    window.addEventListener('message', function (event) {
      if (event.origin !== origin) return;
      if (event.data && event.data.type === 'sparkcord-standalone-ready') cleanTopUrl();
    });

    frame.addEventListener('load', function () {
      if (statusEl) statusEl.classList.add('hidden');
    });
    frame.addEventListener('error', function () {
      showError('Could not open SparkCord Live. Allow this page to open secure frames and try again.');
    });
    hideLanding();
    if (statusEl) {
      statusEl.textContent = 'Opening SparkCord Live in your browser…';
      statusEl.classList.remove('hidden');
    }
    frame.src = target.toString();
  }

  function bootEmbedded() {
    if (handoff) {
      window.addEventListener('message', function (event) {
        if (event.origin !== window.location.origin) return;
        if (event.data && event.data.type === 'sparkcord-standalone-ready') {
          cleanTopUrl();
          try {
            if (window.parent && window.parent !== window) {
              window.parent.postMessage({ type: 'sparkcord-standalone-ready' }, '*');
            }
          } catch (err) {
            /* parent may be cross-origin or unreachable */
          }
        }
      });
    }

    frame.addEventListener('load', function () {
      statusEl.classList.add('hidden');
    }, { once: true });

    fetch('/api/live/standalone', {
      headers: { 'bypass-tunnel-reminder': '1' },
      cache: 'no-store',
    }).then(function (resp) {
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      return resp.text();
    }).then(function (html) {
      html = html.replace(/^\s*<\?xml[^>]*\?>\s*/i, '');
      var attrs = ' data-sparkcord-standalone="1"';
      if (handoff) attrs += ' data-handoff="' + escapeAttr(handoff) + '"';
      if (consent) attrs += ' data-consent="1"';
      if (!/<html\b[^>]*>/i.test(html)) throw new Error('Unexpected Live page');
      html = html.replace(/<html\b([^>]*)>/i, function (_match, existing) {
        return '<html' + existing + attrs + '>';
      });
      frame.srcdoc = html;
    }).catch(function () {
      showError('Could not load SparkCord Live in this browser. Go back to Discord and open the camera link again.');
    });
  }

  if (hostedMode) bootHosted();
  else bootEmbedded();
})();
