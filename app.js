import { DiscordSDK } from './sdk/index.mjs';

const $ = (id) => document.getElementById(id);
const SCREENS = ['loading', 'error', 'age-gate', 'blocked', 'banned-screen', 'no-profile', 'deck-screen'];

const state = {
  cfg: null,
  sdk: null,
  token: null,
  me: null,
  deck: [],
  busy: false,
  loadingDeck: false,
  prefSelection: null,
  toastTimer: null,
  chats: [],
  chatsLoaded: false,
  chatListLoading: false,
  chatListPromise: null,
  chatMessagesLoading: false,
  chatPanelOpen: false,
  activeChatId: null,
  activeChatHandle: '',
  activeChatMessages: [],
  activeChatLastId: 0,
  chatPollStarted: false,
  chatSending: false,
  profileModalChatId: null,
  profileModalSeq: 0,
  profileCardUrl: null,
  profilePfpUrl: null,
  ownProfileProfile: null,
  pendingDeleteChatId: null,
  deviceFingerprint: null,
  standaloneLive: false,
};

const audioPlayer = {
  el: null,
  url: null,
  userId: null,
  button: null,
  requestSeq: 0,
};

const profileAudio = {
  el: null,
  url: null,
  sourceUrl: null,
  button: null,
  reqSeq: 0,
};

function readAutoplaySetting() {
  try {
    const raw = window.localStorage.getItem('sparkcord_autoplay_songs');
    return raw === null ? true : raw === '1';
  } catch {
    return true;
  }
}

function saveAutoplaySetting(on) {
  try {
    window.localStorage.setItem('sparkcord_autoplay_songs', on ? '1' : '0');
  } catch {
    /* storage may be unavailable inside embedded frames */
  }
}

state.autoplaySongs = readAutoplaySetting();
state.autoplayBlockedNotified = false;

const INTRO_MIN_MS = 1650;
const INTRO_OUT_MS = 520;
const INTRO_STATUS_LINES = [
  'Aligning the stars…',
  'Warming up the Spark Deck…',
  'Polishing every profile…',
  'Opening private chats…',
];
const introState = {
  startedAt: 0,
  timer: null,
  hideTimer: null,
  index: 0,
  leaving: false,
};

function hideIntroNow() {
  clearInterval(introState.timer);
  clearTimeout(introState.hideTimer);
  introState.timer = null;
  introState.hideTimer = null;
  introState.leaving = false;
  const el = $('loading');
  if (!el) return;
  el.classList.add('hidden');
  el.classList.remove('active', 'intro-run', 'intro-leave');
  el.setAttribute('aria-busy', 'false');
}

function startIntro() {
  const el = $('loading');
  const status = $('loading-text');
  if (!el) return;
  clearInterval(introState.timer);
  clearTimeout(introState.hideTimer);
  el.classList.remove('hidden', 'intro-leave', 'intro-run');
  el.classList.add('active');
  void el.offsetWidth;
  el.classList.add('intro-run');
  el.setAttribute('aria-busy', 'true');
  introState.startedAt = performance.now();
  introState.index = 0;
  introState.leaving = false;
  if (status) {
    status.textContent = INTRO_STATUS_LINES[0];
    status.classList.remove('swap');
  }
  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduceMotion) return;
  introState.timer = setInterval(() => {
    if (!status || introState.leaving) return;
    introState.index = (introState.index + 1) % INTRO_STATUS_LINES.length;
    status.textContent = INTRO_STATUS_LINES[introState.index];
    status.classList.remove('swap');
    void status.offsetWidth;
    status.classList.add('swap');
  }, 820);
}

function showScreen(id) {
  const loading = $('loading');
  if (id === 'loading') {
    for (const name of SCREENS) {
      const el = $(name);
      if (el) el.classList.toggle('hidden', name !== 'loading');
    }
    startIntro();
    return;
  }

  const loadingVisible = loading && !loading.classList.contains('hidden');
  if (loadingVisible) {
    for (const name of SCREENS) {
      const el = $(name);
      if (!el) continue;
      if (name === 'loading') {
        el.classList.remove('hidden');
        continue;
      }
      el.classList.toggle('hidden', name !== id);
    }
    if (introState.leaving) return;

    clearInterval(introState.timer);
    introState.timer = null;
    clearTimeout(introState.hideTimer);
    introState.hideTimer = null;
    introState.leaving = true;
    loading.setAttribute('aria-busy', 'false');

    const status = $('loading-text');
    if (status) {
      status.textContent = id === 'deck-screen' ? 'Your Spark Deck is ready ✨' : 'Ready ✨';
      status.classList.remove('swap');
      void status.offsetWidth;
      status.classList.add('swap');
    }

    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const remaining = reduceMotion ? 0 : Math.max(0, INTRO_MIN_MS - (performance.now() - introState.startedAt));
    introState.hideTimer = setTimeout(() => {
      if (reduceMotion) {
        hideIntroNow();
        return;
      }
      loading.classList.add('intro-leave');
      introState.hideTimer = setTimeout(hideIntroNow, INTRO_OUT_MS);
    }, remaining);
    return;
  }

  for (const name of SCREENS) {
    const el = $(name);
    if (el) el.classList.toggle('hidden', name !== id);
  }
}

function showError(title, message) {
  $('error-title').textContent = title || 'SparkCord couldn’t load';
  $('error-message').textContent = message || 'Something went wrong. Close the Activity and try again.';
  showScreen('error');
}

function showBannedScreen(message, ban) {
  const msgEl = $('banned-message');
  const metaEl = $('banned-meta');
  if (msgEl) {
    msgEl.textContent = message || 'Your access to SparkCord is restricted. Appeal by contacting the SparkCord moderation team.';
  }
  const parts = [];
  if (ban && typeof ban === 'object') {
    if (ban.reason) parts.push(`Reason: ${ban.reason}`);
    if (ban.category) parts.push(`Category: ${ban.category}`);
    if (ban.expires_at) parts.push(`Restriction ends: ${ban.expires_at}`);
    else if (ban.reason || ban.category) parts.push('Duration: permanent');
    if (ban.ban_id) parts.push(`Ref: ${ban.ban_id}`);
  }
  if (metaEl) metaEl.textContent = parts.join(' · ');
  showScreen('banned-screen');
}

function showToast(message, ms = 2800) {
  const el = $('toast');
  if (!message) {
    el.classList.add('hidden');
    return;
  }
  el.textContent = message;
  el.classList.remove('hidden');
  if (state.toastTimer) clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
}

function stripMarkdown(text) {
  return String(text || '').replace(/\*\*|__|`/g, '');
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function timeoutError(message) {
  const err = new Error(message || 'SparkCord took too long to respond. Check your connection and try again.');
  err.code = 'timeout';
  return err;
}

async function fetchWithTimeout(url, init = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const external = init.signal;
  const onExternalAbort = () => controller.abort();
  if (external) {
    if (external.aborted) controller.abort();
    else external.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      if (external && external.aborted) {
        const abortErr = new Error('Aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      throw timeoutError();
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (external) external.removeEventListener('abort', onExternalAbort);
  }
}

function withTimeout(promise, ms, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(timeoutError(message)), ms);
    Promise.resolve(promise).then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err) => { clearTimeout(timer); reject(err); }
    );
  });
}

function sessionStorageKey() {
  return `sparkcord_activity_session_${state.sdk ? state.sdk.instanceId : 'unknown'}`;
}

function loadCachedToken() {
  try {
    const raw = sessionStorage.getItem(sessionStorageKey());
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed.token === 'string' ? parsed.token : null;
  } catch {
    return null;
  }
}

function cacheToken(token) {
  try {
    if (token) sessionStorage.setItem(sessionStorageKey(), JSON.stringify({ token }));
    else sessionStorage.removeItem(sessionStorageKey());
  } catch {
    /* storage may be unavailable inside embedded frames */
  }
}

async function authorizeCode() {
  if (!state.cfg || !state.cfg.oauth_enabled) return null;
  try {
    const res = await state.sdk.commands.authorize({
      client_id: String(state.cfg.app_id),
      response_type: 'code',
      state: '',
      prompt: 'none',
      scope: ['identify'],
    });
    return res && res.code ? res.code : null;
  } catch (err) {
    console.warn('Discord authorize failed; falling back to Activity instance verification.', err);
    return null;
  }
}

function encodePayload(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fpHashHex(input) {
  const str = String(input === undefined || input === null ? '' : input);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

function getOrCreateLocalDeviceId() {
  try {
    const key = 'sparkcord_device_id';
    let value = window.localStorage.getItem(key);
    if (value && /^[a-f0-9]{24,64}$/.test(value)) return value;
    const bytes = new Uint8Array(16);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    value = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    window.localStorage.setItem(key, value);
    return value;
  } catch (err) {
    return 'storage-unavailable';
  }
}

function canvasFingerprintSig() {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) return 'no-2d';
    ctx.textBaseline = 'top';
    ctx.font = '16px "Arial"';
    ctx.fillStyle = '#f60';
    ctx.fillRect(0, 0, 120, 24);
    ctx.fillStyle = '#069';
    ctx.fillText('SparkCord Live 🎥 18+', 4, 4);
    ctx.fillStyle = 'rgba(102, 204, 0, 0.7)';
    ctx.fillText('SparkCord Live 🎥 18+', 6, 26);
    ctx.beginPath();
    ctx.arc(190, 32, 22, 0, Math.PI * 2);
    ctx.fill();
    return canvas.toDataURL();
  } catch (err) {
    return 'canvas-error';
  }
}

function webglFingerprintSig() {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    if (!gl) return 'no-webgl';
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const vendor = dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR);
    const renderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    return `${vendor || ''}|${renderer || ''}`;
  } catch (err) {
    return 'webgl-error';
  }
}

function getDeviceFingerprint() {
  if (state.deviceFingerprint) return state.deviceFingerprint;
  const nav = window.navigator || {};
  let timezone = '';
  try {
    timezone = `${Intl.DateTimeFormat().resolvedOptions().timeZone || ''}:${new Date().getTimezoneOffset()}`;
  } catch (err) {
    timezone = String(new Date().getTimezoneOffset());
  }
  let screenSig = '';
  try {
    screenSig = `${window.screen.width}x${window.screen.height}x${window.screen.colorDepth}@${window.devicePixelRatio || 1}`;
  } catch (err) {
    screenSig = 'no-screen';
  }
  const parts = {
    ua: fpHashHex(nav.userAgent || ''),
    plat: fpHashHex(nav.platform || ''),
    lang: (Array.isArray(nav.languages) ? nav.languages.join(',') : (nav.language || '')).slice(0, 80),
    tz: fpHashHex(timezone),
    screen: screenSig,
    hw: `${nav.hardwareConcurrency || 0}/${nav.deviceMemory || 0}/${nav.maxTouchPoints || 0}`,
    canvas: fpHashHex(canvasFingerprintSig()),
    gl: fpHashHex(webglFingerprintSig()),
    local: getOrCreateLocalDeviceId(),
  };
  state.deviceFingerprint = 'v1.' + Object.keys(parts).map((key) => `${key}=${parts[key]}`).join(';').slice(0, 1500);
  return state.deviceFingerprint;
}

async function establishSession() {
  const code = await authorizeCode();
  const body = {
    instance_id: state.sdk.instanceId,
    fingerprint: getDeviceFingerprint(),
  };
  if (code) body.code = code;
  // GET with a URL-safe payload avoids the Origin header that localtunnel
  // blocks when Discord's proxy forwards browser POST requests.
  const sessionUrl = `/api/session?payload=${encodePayload(body)}`;
  let resp;
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      resp = await fetchWithTimeout(sessionUrl, {
        method: 'GET',
        headers: { 'bypass-tunnel-reminder': '1' },
        cache: 'no-store',
      }, 9000);
      break;
    } catch (err) {
      lastErr = err;
      if (attempt === 0) await wait(500);
    }
  }
  if (!resp) {
    throw lastErr || timeoutError('Could not start the SparkCord session.');
  }
  let payload = {};
  try {
    payload = await resp.json();
  } catch {
    payload = {};
  }
  if (!resp.ok || !payload.ok) {
    const err = new Error(payload.error || `Couldn’t start the SparkCord session (HTTP ${resp.status}).`);
    err.code = payload.code;
    err.status = resp.status;
    err.ban = payload.ban || null;
    err.data = payload;
    throw err;
  }
  state.token = payload.token;
  cacheToken(payload.token);
  return payload;
}

async function apiFetch(path, opts = {}, allowRetry = true) {
  const headers = new Headers(opts.headers || {});
  headers.set('bypass-tunnel-reminder', '1');
  if (state.token) headers.set('Authorization', `Bearer ${state.token}`);
  const method = opts.method || 'GET';
  let url = path;
  const init = {
    method,
    headers,
    cache: opts.cache || 'no-store',
  };
  if (opts.signal) init.signal = opts.signal;
  if (opts.json !== undefined) {
    if (method === 'GET' || method === 'HEAD') {
      const sep = url.includes('?') ? '&' : '?';
      url += `${sep}payload=${encodePayload(opts.json)}`;
    } else {
      headers.set('Content-Type', 'application/json');
      init.body = JSON.stringify(opts.json);
    }
  } else if (opts.body !== undefined && method !== 'GET' && method !== 'HEAD') {
    init.body = opts.body;
  }
  let resp;
  try {
    resp = await fetchWithTimeout(url, init, Number(opts.timeoutMs) || 15000);
  } catch (err) {
    if (err && err.code === 'timeout') {
      err.message = 'SparkCord’s Activity API took too long to respond. Check your connection and try again.';
    }
    throw err;
  }
  if (resp.status === 401 && state.standaloneLive) {
    return resp;
  }
  if (resp.status === 401 && allowRetry && path !== '/api/session') {
    cacheToken(null);
    state.token = null;
    await establishSession();
    return apiFetch(path, opts, false);
  }
  return resp;
}

async function apiJson(path, opts = {}) {
  const resp = await apiFetch(path, opts);
  let data = {};
  try {
    data = await resp.json();
  } catch {
    data = {};
  }
  if (!resp.ok || data.ok === false) {
    const err = new Error(data.error || `Request failed (HTTP ${resp.status}).`);
    err.code = data.code;
    err.status = resp.status;
    err.data = data;
    throw err;
  }
  return data;
}

async function startSession() {
  state.token = loadCachedToken();
  if (!state.token) await establishSession();
}

let bootSeq = 0;

async function fetchConfigWithRetry() {
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const resp = await fetchWithTimeout('/api/config', {
        cache: 'no-store',
        headers: { 'bypass-tunnel-reminder': '1' },
      }, 9000);
      const cfgText = await resp.text();
      return { resp, cfgText };
    } catch (err) {
      lastErr = err;
      if (attempt === 0) await wait(450);
    }
  }
  throw lastErr || timeoutError('SparkCord’s Activity API did not respond.');
}

function isStandaloneLive() {
  try {
    if (document.documentElement.getAttribute('data-sparkcord-standalone') === '1') return true;
    const path = window.location.pathname.replace(/\/+$/, '');
    if (path === '/live.html' || path === '/live' || path === '/api/live/standalone') return true;
    const params = new URLSearchParams(window.location.search);
    return params.get('live') === '1' && params.has('handoff');
  } catch (err) {
    return false;
  }
}

function standaloneLaunchParams() {
  const params = new URLSearchParams(window.location.search);
  const docEl = document.documentElement;
  const code = String(
    params.get('handoff') ||
    (docEl && docEl.getAttribute('data-handoff')) ||
    ''
  ).trim();
  const consent = params.get('consent') === '1' || (docEl && docEl.getAttribute('data-consent') === '1');
  return { code, consent };
}

function notifyStandaloneParentReady() {
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'sparkcord-standalone-ready' }, '*');
    }
  } catch (err) {
    /* parent may not be reachable in some webviews */
  }
}

async function enterStandaloneWithCachedToken(consent) {
  const cached = loadCachedToken();
  if (!cached) return false;
  state.token = cached;
  try {
    const me = await apiJson('/api/me');
    state.me = me;
    if (!me.age_verified) {
      state.token = null;
      cacheToken(null);
      hideIntroNow();
      showError('Age confirmation required', 'Confirm you are 18 or older in Discord before using SparkCord Live.');
      return true;
    }
    if (!me.has_profile) {
      state.token = null;
      cacheToken(null);
      hideIntroNow();
      showError('SparkCord profile required', 'Build your SparkCord profile in Discord before using SparkCord Live.');
      return true;
    }
    showScreen('live-screen');
    hideIntroNow();
    await openLiveScreen();
    if (consent) {
      const consentBox = $('live-consent-check');
      if (consentBox) consentBox.checked = true;
    }
    updateLiveStartButton();
    return true;
  } catch (err) {
    state.token = null;
    cacheToken(null);
    return false;
  }
}

async function bootStandaloneLive() {
  state.standaloneLive = true;
  showScreen('loading');
  const { code, consent } = standaloneLaunchParams();
  if (!code) {
    if (await enterStandaloneWithCachedToken(consent)) return;
    hideIntroNow();
    showError('Open SparkCord Live from Discord', 'This Live camera page needs a fresh link from the SparkCord Activity.');
    return;
  }
  try {
    const data = await apiJson('/api/live/handoff/exchange', {
      method: 'GET',
      json: { code, fingerprint: getDeviceFingerprint() },
    });
    state.token = data.token;
    cacheToken(data.token);
    state.me = Object.assign({ age_verified: true, has_profile: true }, data.profile || {});
    try {
      const cleanPath = window.location.pathname === '/api/live/standalone' ? '/api/live/standalone' : '/live.html';
      const clean = consent ? `${cleanPath}?consent=1` : cleanPath;
      window.history.replaceState(null, '', clean);
    } catch (err) {
      /* history may be restricted in about:srcdoc iframes */
    }
    notifyStandaloneParentReady();
    showScreen('live-screen');
    hideIntroNow();
    await openLiveScreen();
    const consentBox = $('live-consent-check');
    if (consentBox && consent) consentBox.checked = true;
    updateLiveStartButton();
  } catch (err) {
    hideIntroNow();
    if (handleLiveConnectError(err)) return;
    showError('Live camera tab could not start', err.message || 'Go back to Discord and open the Live camera tab again.');
  }
}

async function boot() {
  if (isStandaloneLive()) {
    await bootStandaloneLive();
    return;
  }
  const seq = ++bootSeq;
  showScreen('loading');

  const slowTimer = setTimeout(() => {
    if (seq !== bootSeq) return;
    const status = $('loading-text');
    if (!status) return;
    status.textContent = 'Still connecting to SparkCord…';
    status.classList.remove('swap');
    void status.offsetWidth;
    status.classList.add('swap');
  }, 4200);

  const watchdog = setTimeout(() => {
    if (seq !== bootSeq) return;
    bootSeq += 1;
    showError(
      'SparkCord is taking too long',
      'The Activity connection did not finish in time. Check your connection, then tap Try again.'
    );
  }, 20000);

  try {
    const { resp: cfgResp, cfgText } = await fetchConfigWithRetry();
    if (seq !== bootSeq) return;
    try {
      state.cfg = JSON.parse(cfgText);
    } catch {
      if (cfgText.includes('Tunnel Unavailable')) {
        throw new Error(
          'SparkCord’s Activity tunnel is offline right now — try again in a moment.'
        );
      }
      if (cfgResp.status === 511 || cfgText.includes('Tunnel website ahead')) {
        throw new Error(
          'The SparkCord Activity tunnel requested browser verification. Close and relaunch the Activity in a moment.'
        );
      }
      throw new Error(
        `SparkCord's Activity API returned HTTP ${cfgResp.status} instead of JSON. ` +
        'Check that the Discord Developer Portal /api URL mapping points to the live SparkCord tunnel.'
      );
    }
    if (!state.cfg || !state.cfg.ok) throw new Error('SparkCord Activity configuration is unavailable.');

    if (!state.sdk) {
      try {
        state.sdk = new DiscordSDK(String(state.cfg.app_id), {
          disableConsoleLogOverride: true,
        });
      } catch (err) {
        console.warn('DiscordSDK init failed:', err);
        showError(
          'Open SparkCord inside Discord',
          'This page only works inside Discord. Open your SparkCord profile card and tap 🎮 Launch Activity, or run /activity in Discord.'
        );
        return;
      }
    }

    await withTimeout(state.sdk.ready(), 9000, 'Discord did not finish connecting the Activity. Close and reopen it, then tap Try again.');
    if (seq !== bootSeq) return;
    await startSession();
    if (seq !== bootSeq) return;
    await refreshMe(seq);
  } catch (err) {
    if (seq !== bootSeq) return;
    console.error('SparkCord Activity boot failed:', err);
    if (err.code === 'banned') {
      showBannedScreen(err.message, err.ban || (err.data && err.data.ban));
    } else if (err.code === 'multi_user' || err.code === 'multi_user_no_oauth') {
      showError('Launch SparkCord privately', err.message);
    } else if (err.code === 'age_channel') {
      showError('SparkCord is 18+', err.message || 'Open SparkCord from an age-restricted channel.');
    } else if (err.code === 'instance_not_found' || err.code === 'session_expired') {
      showError('Activity session expired', err.message || 'Close this Activity and launch it again from Discord.');
    } else if (err.code === 'timeout' || (err && err.name === 'AbortError')) {
      showError('SparkCord took too long to load', err.message || 'Check your connection and tap Try again.');
    } else {
      showError('SparkCord couldn’t load', err.message || 'Close this Activity and try again.');
    }
  } finally {
    clearTimeout(slowTimer);
    clearTimeout(watchdog);
  }
}

async function refreshMe(seq = bootSeq) {
  const me = await apiJson('/api/me');
  if (seq !== bootSeq) return false;
  state.me = me;
  if (!me.age_verified) {
    showScreen('age-gate');
    return false;
  }
  if (!me.has_profile) {
    showScreen('no-profile');
    return false;
  }
  showScreen('deck-screen');
  updatePrefHint();
  await loadDeck();
  loadChats({ silent: true });
  startChatPolling();
  loadArcadeState();
  return true;
}

function stopProfileSong() {
  audioPlayer.requestSeq += 1;
  if (audioPlayer.el) {
    try {
      audioPlayer.el.pause();
    } catch {
      /* noop */
    }
  }
  if (audioPlayer.url) {
    try {
      URL.revokeObjectURL(audioPlayer.url);
    } catch {
      /* noop */
    }
  }
  if (audioPlayer.button) {
    audioPlayer.button.textContent = '▶';
    audioPlayer.button.disabled = false;
  }
  audioPlayer.el = null;
  audioPlayer.url = null;
  audioPlayer.userId = null;
  audioPlayer.button = null;
}

function revokeDeck() {
  stopProfileSong();
  for (const item of state.deck) {
    if (item && item.blobUrl) {
      try {
        URL.revokeObjectURL(item.blobUrl);
      } catch {
        /* noop */
      }
    }
  }
}

function replaceDeck(items) {
  revokeDeck();
  state.deck = (items || []).map((item) => ({
    ...item,
    blobUrl: null,
    imgPromise: null,
  }));
}

function setDeckLoading(visible, text) {
  const el = $('deck-loading');
  if (!el) return;
  if (text) {
    const label = el.querySelector('span');
    if (label) label.textContent = text;
  }
  el.classList.toggle('hidden', !visible);
}

function updateActionButtons() {
  const enabled = !state.busy && !state.loadingDeck && state.deck.length > 0;
  for (const id of ['btn-block', 'btn-pass', 'btn-like']) {
    const el = $(id);
    if (el) el.disabled = !enabled;
  }
}

function updateDeckCount() {
  const el = $('deck-count');
  if (!el) return;
  const n = state.deck.length;
  if (!n) {
    el.textContent = 'No profiles waiting';
    return;
  }
  el.textContent = `${n} profile${n === 1 ? '' : 's'} waiting`;
}

function updateSharedPill(item) {
  const el = $('shared-pill');
  if (!el) return;
  const shared = (item && Array.isArray(item.shared)) ? item.shared : [];
  if (!shared.length) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  el.textContent = `🤝 You both love: ${shared.slice(0, 4).join(', ')}`;
  el.classList.remove('hidden');
}

function updatePrefHint() {
  const el = $('pref-hint');
  if (!el) return;
  const me = state.me;
  if (!me) {
    el.classList.add('hidden');
    return;
  }
  const pref = me.preferred_gender || 'everyone';
  if (pref === 'everyone') {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  const opt = (me.gender_options || []).find((o) => o.value === pref);
  const label = opt ? opt.label : pref;
  el.textContent = `🎚️ Showing: ${label} · SparkCord+`;
  el.classList.remove('hidden');
}

async function ensureCardImage(item) {
  if (!item) throw new Error('Missing profile.');
  if (item.blobUrl) return item.blobUrl;
  if (!item.imgPromise) {
    item.imgPromise = (async () => {
      const resp = await apiFetch(`/api/card/${encodeURIComponent(item.user_id)}`);
      if (!resp.ok) {
        let payload = {};
        try {
          payload = await resp.json();
        } catch {
          payload = {};
        }
        const err = new Error(payload.error || 'Could not load that profile card.');
        err.status = resp.status;
        err.code = payload.code;
        throw err;
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      item.blobUrl = url;
      return url;
    })().catch((err) => {
      item.imgPromise = null;
      throw err;
    });
  }
  return item.imgPromise;
}

function setSongButtonState(button, playing) {
  if (!button) return;
  button.textContent = playing ? '❚❚' : '▶';
  button.setAttribute('aria-label', playing ? 'Pause profile song' : 'Play profile song');
}

function updateAutoplayButton() {
  const btn = $('btn-autoplay');
  if (!btn) return;
  const on = state.autoplaySongs !== false;
  btn.textContent = on ? '🔊' : '🔇';
  btn.title = on ? 'Autoplay profile songs: on' : 'Autoplay profile songs: off';
  btn.setAttribute('aria-label', btn.title);
  btn.setAttribute('aria-pressed', on ? 'true' : 'false');
}

function songPlayable(song) {
  return Boolean(song && (song.has_audio || song.link));
}

async function startProfileSong(item, button, { auto = false } = {}) {
  const song = item && item.song ? item.song : null;
  if (!songPlayable(song)) return;
  stopProfileSong();
  const seq = audioPlayer.requestSeq;
  if (button) {
    button.disabled = true;
    button.textContent = '…';
  }
  let objectUrl = null;
  try {
    const resp = await apiFetch(`/api/song/${encodeURIComponent(item.user_id)}`);
    if (seq !== audioPlayer.requestSeq) return;
    if (!resp.ok) {
      let payload = {};
      try {
        payload = await resp.json();
      } catch {
        payload = {};
      }
      const err = new Error(payload.error || 'Could not load that song.');
      err.code = payload.code;
      err.status = resp.status;
      throw err;
    }
    const blob = await resp.blob();
    if (seq !== audioPlayer.requestSeq) return;
    objectUrl = URL.createObjectURL(blob);
    const audio = new Audio(objectUrl);
    audio.preload = 'auto';
    audio.addEventListener('play', () => {
      if (audioPlayer.el === audio) setSongButtonState(audioPlayer.button, true);
    });
    audio.addEventListener('pause', () => {
      if (audioPlayer.el === audio) setSongButtonState(audioPlayer.button, false);
    });
    audio.addEventListener('ended', () => {
      if (audioPlayer.el === audio) setSongButtonState(audioPlayer.button, false);
    });
    audio.addEventListener('error', () => {
      if (audioPlayer.el !== audio) return;
      const failedButton = audioPlayer.button;
      stopProfileSong();
      if (failedButton) failedButton.textContent = '▶';
      showToast('Could not play that song.');
    });
    audioPlayer.el = audio;
    audioPlayer.url = objectUrl;
    audioPlayer.userId = String(item.user_id);
    audioPlayer.button = button;
    if (button) {
      button.disabled = false;
      button.textContent = '▶';
    }
    await audio.play();
  } catch (err) {
    if (objectUrl && audioPlayer.url !== objectUrl) {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        /* noop */
      }
    }
    if (seq !== audioPlayer.requestSeq) return;
    stopProfileSong();
    if (button) {
      button.disabled = false;
      button.textContent = '▶';
    }
    const blockedByPolicy =
      auto && err && (err.name === 'NotAllowedError' || /not allowed/i.test(String(err.message || '')));
    if (blockedByPolicy) {
      if (!state.autoplayBlockedNotified) {
        state.autoplayBlockedNotified = true;
        showToast('Browser blocked autoplay — tap ▶ on the card to hear profile songs.', 3600);
      }
      return;
    }
    if (auto) return;
    showToast((err && err.message) || 'Could not play that song.');
  }
}

async function toggleProfileSong(item, button) {
  const song = item && item.song ? item.song : null;
  if (!songPlayable(song)) return;
  if (audioPlayer.userId === String(item.user_id) && audioPlayer.el) {
    if (audioPlayer.el.paused) {
      try {
        await audioPlayer.el.play();
      } catch {
        showToast('Could not play that song.');
      }
    } else {
      audioPlayer.el.pause();
    }
    return;
  }
  await startProfileSong(item, button);
}

function maybeAutoplayTop() {
  if (state.autoplaySongs === false) return;
  const top = state.deck[0];
  if (!top || !songPlayable(top.song)) return;
  const button = document.querySelector('#card-stack .swipe-card.top .card-song-btn[data-song-play]');
  if (!button) return;
  startProfileSong(top, button, { auto: true });
}

function buildSongOverlay(item) {
  const song = item && item.song ? item.song : null;
  if (!song) return null;
  const title = String(song.title || '').trim();
  const artist = String(song.artist || '').trim();
  const link = String(song.link || '').trim();
  const playable = songPlayable(song);
  if (!title && !artist && !link && !playable) return null;
  const wrap = document.createElement('div');
  wrap.className = 'card-song';
  wrap.addEventListener('pointerdown', (e) => e.stopPropagation());
  const meta = document.createElement('div');
  meta.className = 'card-song-meta';
  const icon = document.createElement('span');
  icon.className = 'card-song-icon';
  icon.textContent = '🎵';
  const text = document.createElement('div');
  text.className = 'card-song-text';
  const titleEl = document.createElement('div');
  titleEl.className = 'card-song-title';
  titleEl.textContent = title || (playable ? 'Profile song' : 'Song link');
  text.appendChild(titleEl);
  if (artist) {
    const artistEl = document.createElement('div');
    artistEl.className = 'card-song-artist';
    artistEl.textContent = artist;
    text.appendChild(artistEl);
  }
  meta.appendChild(icon);
  meta.appendChild(text);
  wrap.appendChild(meta);
  if (playable) {
    const play = document.createElement('button');
    play.type = 'button';
    play.className = 'card-song-btn';
    play.textContent = '▶';
    play.dataset.songPlay = '1';
    const playLabel = song.has_audio ? 'Play profile song' : 'Play 30s song preview';
    play.title = playLabel;
    play.setAttribute('aria-label', playLabel);
    play.addEventListener('pointerdown', (e) => e.stopPropagation());
    play.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleProfileSong(item, play);
    });
    wrap.appendChild(play);
  }
  if (link) {
    const linkBtn = document.createElement('button');
    linkBtn.type = 'button';
    linkBtn.className = 'card-song-btn';
    linkBtn.textContent = '🔗';
    linkBtn.title = 'Open song link';
    linkBtn.setAttribute('aria-label', 'Open song link');
    linkBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    linkBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openLink(link);
    });
    wrap.appendChild(linkBtn);
  }
  return wrap;
}

function buildCardElement(item, isTop) {
  const el = document.createElement('div');
  el.className = `swipe-card ${isTop ? 'top' : 'behind'}`;
  const img = document.createElement('img');
  img.src = item.blobUrl;
  img.alt = `${item.handle ? `@${item.handle} · ` : ''}${item.display_name || 'SparkCord member'} profile card`;
  img.draggable = false;
  img.setAttribute('draggable', 'false');
  el.appendChild(img);
  if (isTop) {
    const vibe = item.vibe && typeof item.vibe === 'object' ? item.vibe : null;
    if (vibe && (vibe.title || vibe.emoji)) {
      const badge = document.createElement('div');
      badge.className = 'card-vibe-badge';
      badge.textContent = `${vibe.emoji || '✨'} ${vibe.title || ''}`.trim();
      el.appendChild(badge);
    }
    const songOverlay = buildSongOverlay(item);
    if (songOverlay) el.appendChild(songOverlay);
    const like = document.createElement('div');
    like.className = 'stamp like';
    like.textContent = 'LIKE';
    like.style.opacity = '0';
    el.appendChild(like);
    const nope = document.createElement('div');
    nope.className = 'stamp nope';
    nope.textContent = 'NOPE';
    nope.style.opacity = '0';
    el.appendChild(nope);
  }
  return el;
}

function removeTopLocal() {
  stopProfileSong();
  const top = state.deck.shift();
  if (top && top.blobUrl) {
    try {
      URL.revokeObjectURL(top.blobUrl);
    } catch {
      /* noop */
    }
  }
  updateDeckCount();
}

function resetCardTransform(el) {
  if (!el) return;
  el.classList.remove('dragging');
  el.style.setProperty('--x', '0px');
  el.style.setProperty('--y', '0px');
  el.style.setProperty('--r', '0deg');
  el.style.setProperty('--s', '1');
  el.style.opacity = '1';
  const like = el.querySelector('.stamp.like');
  const nope = el.querySelector('.stamp.nope');
  if (like) like.style.opacity = '0';
  if (nope) nope.style.opacity = '0';
}

function attachDrag(el, item) {
  let dragging = false;
  let pointerId = null;
  let startX = 0;
  let startY = 0;
  let startT = 0;

  el.addEventListener('pointerdown', (e) => {
    if (state.busy || dragging) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    dragging = true;
    pointerId = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    startT = performance.now();
    try {
      el.setPointerCapture(pointerId);
    } catch {
      /* noop */
    }
    el.classList.add('dragging');
  });

  el.addEventListener('pointermove', (e) => {
    if (!dragging || e.pointerId !== pointerId) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    const rot = Math.max(-18, Math.min(18, dx / 18));
    el.style.setProperty('--x', `${dx}px`);
    el.style.setProperty('--y', `${dy * 0.35}px`);
    el.style.setProperty('--r', `${rot}deg`);
    const like = el.querySelector('.stamp.like');
    const nope = el.querySelector('.stamp.nope');
    if (like) like.style.opacity = String(Math.max(0, Math.min(1, dx / 100)));
    if (nope) nope.style.opacity = String(Math.max(0, Math.min(1, -dx / 100)));
  });

  const finishDrag = (e) => {
    if (!dragging || e.pointerId !== pointerId) return;
    dragging = false;
    try {
      el.releasePointerCapture(pointerId);
    } catch {
      /* noop */
    }
    const dx = e.clientX - startX;
    const dt = Math.max(1, performance.now() - startT);
    const velocity = Math.abs(dx) / dt;
    if (dx > 80 || (dx > 40 && velocity > 0.55)) {
      commitSwipe('like');
    } else if (dx < -80 || (dx < -40 && velocity > 0.55)) {
      commitSwipe('pass');
    } else {
      resetCardTransform(el);
    }
  };
  el.addEventListener('pointerup', finishDrag);
  el.addEventListener('pointercancel', (e) => {
    if (!dragging || e.pointerId !== pointerId) return;
    dragging = false;
    resetCardTransform(el);
  });
}

async function renderStack() {
  const stack = $('card-stack');
  const empty = $('empty-state');
  const actionBar = $('action-bar');
  if (!stack) return;
  stopProfileSong();

  const top = state.deck[0];
  if (!top) {
    stack.innerHTML = '';
    stack.classList.add('hidden');
    updateDeckCount();
    updateSharedPill(null);
    if (empty) empty.classList.remove('hidden');
    if (actionBar) actionBar.classList.add('hidden');
    setDeckLoading(false);
    updateActionButtons();
    renderSparkGame();
    return;
  }

  stack.classList.remove('hidden');
  if (empty) empty.classList.add('hidden');
  if (actionBar) actionBar.classList.remove('hidden');
  updateDeckCount();
  updateSharedPill(top);
  setDeckLoading(true, 'Loading profile…');
  updateActionButtons();

  if (state.deck[1]) {
    ensureCardImage(state.deck[1]).catch(() => {});
  }

  try {
    await ensureCardImage(top);
  } catch (err) {
    if (err.code === 'age') {
      setDeckLoading(false);
      showScreen('age-gate');
      return;
    }
    if (err.status === 404) {
      setDeckLoading(false);
      removeTopLocal();
      showToast('That profile is no longer available — skipped.');
      await renderStack();
      return;
    }
    setDeckLoading(false);
    console.error('Card render failed:', err);
    showToast(err.message || 'Could not load that profile card.');
    updateActionButtons();
    return;
  }

  stack.innerHTML = '';

  if (state.deck[1] && state.deck[1].blobUrl) {
    stack.appendChild(buildCardElement(state.deck[1], false));
  }
  const topEl = buildCardElement(top, true);
  stack.appendChild(topEl);
  attachDrag(topEl, top);
  setDeckLoading(false);
  updateActionButtons();
  maybeAutoplayTop();
}

async function postSwipe(targetId, action) {
  const resp = await apiFetch('/api/swipe', {
    json: { target_id: String(targetId), action },
  });
  let data = {};
  try {
    data = await resp.json();
  } catch {
    data = {};
  }
  if (!resp.ok && !data.error) {
    const err = new Error(`Could not save that swipe (HTTP ${resp.status}).`);
    err.status = resp.status;
    throw err;
  }
  return data;
}

async function commitSwipe(action) {
  if (state.busy || state.loadingDeck) return;
  const top = state.deck[0];
  if (!top) return;
  state.busy = true;
  updateActionButtons();
  hideToastSoon();

  const topEl = document.querySelector('#card-stack .swipe-card.top');
  let exited = false;

  if (topEl) {
    topEl.classList.remove('dragging');
    void topEl.offsetWidth;
    if (action === 'like') {
      topEl.style.setProperty('--x', `${window.innerWidth * 0.95 + 260}px`);
      topEl.style.setProperty('--y', '-24px');
      topEl.style.setProperty('--r', '22deg');
      const like = topEl.querySelector('.stamp.like');
      if (like) like.style.opacity = '1';
    } else if (action === 'pass') {
      topEl.style.setProperty('--x', `${-(window.innerWidth * 0.95 + 260)}px`);
      topEl.style.setProperty('--y', '-24px');
      topEl.style.setProperty('--r', '-22deg');
      const nope = topEl.querySelector('.stamp.nope');
      if (nope) nope.style.opacity = '1';
    } else {
      topEl.style.setProperty('--x', '0px');
      topEl.style.setProperty('--y', `${window.innerHeight * 0.65 + 120}px`);
      topEl.style.setProperty('--r', '0deg');
      topEl.style.setProperty('--s', '0.86');
      topEl.style.opacity = '0';
    }
    exited = true;
  }

  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const animation = wait(exited && !reduced ? 240 : 0);
  const swipePromise = postSwipe(top.user_id, action).catch((err) => ({ __networkError: err }));

  const [result] = await Promise.all([swipePromise, animation]);

  if (!result || result.__networkError) {
    resetCardTransform(topEl);
    state.busy = false;
    updateActionButtons();
    showToast((result && result.__networkError && result.__networkError.message) || 'Could not save that swipe — try again.');
    return;
  }

  if (result.ok) {
    removeTopLocal();
    if (result.mutual && result.match) {
      showMatchModal(result);
    } else {
      showToast(stripMarkdown(result.message || 'Saved.'));
    }
    state.busy = false;
    await renderStack();
    return;
  }

  if (result.code === 'age') {
    state.busy = false;
    showScreen('age-gate');
    return;
  }
  if (result.code === 'no_profile') {
    state.busy = false;
    showScreen('no-profile');
    return;
  }
  if (['unavailable', 'already_matched', 'blocked', 'self'].includes(result.code)) {
    removeTopLocal();
    showToast(stripMarkdown(result.error || 'That profile is no longer available — skipped.'));
    state.busy = false;
    await renderStack();
    return;
  }

  resetCardTransform(topEl);
  state.busy = false;
  updateActionButtons();
  showToast(stripMarkdown(result.error || 'Could not save that swipe — try again.'));
}

function hideToastSoon() {
  /* Leave an existing toast visible until replaced; nothing to do. */
}

function safeExternalUrl(url) {
  try {
    const parsed = new URL(String(url || '').trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

async function openLink(url) {
  const safeUrl = safeExternalUrl(url);
  if (!safeUrl) return false;
  let parsed = null;
  try { parsed = new URL(safeUrl); } catch { return false; }
  const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol === 'http:' && !isLocal) return false;
  try {
    if (state.sdk && state.sdk.commands && state.sdk.commands.openExternalLink) {
      await state.sdk.commands.openExternalLink({ url: safeUrl });
      return true;
    }
  } catch (err) {
    console.warn('openExternalLink failed; trying window.open.', err);
  }
  try {
    const opened = window.open(safeUrl, '_blank', 'noopener,noreferrer');
    return !!opened;
  } catch {
    return false;
  }
}

function makeLinkButton(label, url, primary) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `btn ${primary ? 'btn-primary' : 'btn-ghost'} link-btn`;
  btn.textContent = label;
  btn.addEventListener('click', () => openLink(url));
  return btn;
}

function formatChatTime(value) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function chatHandleInitial(handle) {
  const clean = String(handle || '?').replace(/^@+/, '').trim();
  return (clean.slice(0, 1) || '?').toUpperCase();
}

function applyChatAvatarHue(el, handle) {
  if (!el) return;
  const text = String(handle || '').replace(/^@+/, '').toUpperCase();
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash * 31) + text.charCodeAt(i)) >>> 0;
  }
  const hueA = hash % 360;
  const hueB = (hueA + 52) % 360;
  el.style.setProperty('--avatar-hue-a', String(hueA));
  el.style.setProperty('--avatar-hue-b', String(hueB));
}

function chatDateValue(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function chatDayKey(value) {
  const date = chatDateValue(value);
  if (!date) return '';
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function formatChatDayLabel(value) {
  const date = chatDateValue(value);
  if (!date) return '';
  const now = new Date();
  if (chatDayKey(date) === chatDayKey(now)) return 'Today';
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (chatDayKey(date) === chatDayKey(yesterday)) return 'Yesterday';
  return date.toLocaleDateString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}

function updateChatBadge() {
  const badge = $('chat-badge');
  if (!badge) return;
  const total = state.chats.reduce((sum, chat) => sum + (Number(chat.unread) || 0), 0);
  if (total > 0) {
    badge.textContent = total > 99 ? '99+' : String(total);
    badge.classList.remove('hidden');
  } else {
    badge.textContent = '';
    badge.classList.add('hidden');
  }
}

function updateChatThreadHeader() {
  const title = $('chat-thread-title');
  const input = $('chat-input');
  const avatar = $('chat-thread-avatar');
  const handle = state.activeChatHandle || 'MATCH';
  if (title) title.textContent = `@${handle}`;
  if (input) input.placeholder = `Message @${handle}…`;
  if (avatar) {
    avatar.textContent = chatHandleInitial(handle);
    applyChatAvatarHue(avatar, handle);
  }
}

function renderChatList() {
  const list = $('chat-list');
  const empty = $('chat-empty');
  if (!list) return;
  list.innerHTML = '';
  if (!state.chats.length) {
    if (empty) empty.classList.remove('hidden');
    return;
  }
  if (empty) empty.classList.add('hidden');
  for (const chat of state.chats) {
    const chatHandle = chat.handle || 'MEMBER';
    const unread = Number(chat.unread) || 0;
    const item = document.createElement('div');
    item.className = 'chat-item';
    if (state.activeChatId === chat.chat_id) item.classList.add('active');
    if (unread > 0) item.classList.add('unread');
    item.dataset.chatId = chat.chat_id;

    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'chat-item-open';
    open.setAttribute('aria-label', `Open chat with @${chatHandle}`);

    const avatar = document.createElement('div');
    avatar.className = 'chat-avatar';
    avatar.setAttribute('aria-hidden', 'true');
    avatar.textContent = chatHandleInitial(chatHandle);
    applyChatAvatarHue(avatar, chatHandle);

    const main = document.createElement('div');
    main.className = 'chat-item-main';

    const top = document.createElement('div');
    top.className = 'chat-item-top';
    const handle = document.createElement('div');
    handle.className = 'chat-item-handle';
    handle.textContent = `@${chatHandle}`;
    const time = document.createElement('span');
    time.className = 'chat-item-time';
    const stamp = (chat.last_message && chat.last_message.ts) || chat.matched_at;
    time.textContent = formatChatTime(stamp);
    const stampDate = chatDateValue(stamp);
    if (stampDate) time.title = stampDate.toLocaleString();
    top.append(handle, time);

    const bottom = document.createElement('div');
    bottom.className = 'chat-item-bottom';
    const preview = document.createElement('div');
    preview.className = 'chat-item-preview';
    const last = chat.last_message;
    let previewText = 'Say hi — you matched!';
    if (last && last.text) {
      const oneLine = String(last.text).replace(/\s+/g, ' ').trim();
      previewText = `${last.from_me ? 'You: ' : ''}${oneLine}`;
    }
    preview.textContent = previewText;
    bottom.appendChild(preview);
    if (unread > 0) {
      const badge = document.createElement('span');
      badge.className = 'chat-item-unread';
      badge.textContent = unread > 99 ? '99+' : String(unread);
      badge.setAttribute('aria-label', `${unread} unread messages`);
      bottom.appendChild(badge);
    }

    main.append(top, bottom);
    open.append(avatar, main);
    open.addEventListener('click', () => openChatThread(chat.chat_id));

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'chat-item-delete';
    del.title = `Delete chat with @${chatHandle}`;
    del.setAttribute('aria-label', `Delete chat with @${chatHandle}`);
    del.textContent = '🗑';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      askDeleteChat(chat.chat_id, chatHandle);
    });

    item.append(open, del);
    list.appendChild(item);
  }
}

function loadChats({ silent = false } = {}) {
  if (state.chatListPromise) return state.chatListPromise;
  state.chatListLoading = true;
  const run = (async () => {
    try {
      const data = await apiJson('/api/chats');
      state.chats = Array.isArray(data.chats) ? data.chats : [];
      state.chatsLoaded = true;
      if (state.activeChatId) {
        const active = state.chats.find((chat) => chat.chat_id === state.activeChatId);
        if (active) {
          state.activeChatHandle = active.handle || state.activeChatHandle;
          updateChatThreadHeader();
        } else if (state.chatPanelOpen) {
          if (state.profileModalChatId === state.activeChatId) closeProfileModal();
          state.activeChatId = null;
          state.activeChatHandle = '';
          state.activeChatMessages = [];
          state.activeChatLastId = 0;
          $('chat-panel').classList.remove('thread-open');
          showToast('That chat is no longer available.');
        }
      }
      if (state.chatPanelOpen) renderChatList();
      updateChatBadge();
      return data;
    } catch (err) {
      if (err.code === 'age') {
        closeChatPanel();
        showScreen('age-gate');
      } else if (err.code === 'no_profile') {
        closeChatPanel();
        showScreen('no-profile');
      } else if (!silent) {
        showToast(err.message || 'Could not load chats.');
      }
      return null;
    } finally {
      state.chatListLoading = false;
      state.chatListPromise = null;
    }
  })();
  state.chatListPromise = run;
  return run;
}

function showChatError(message) {
  const el = $('chat-error');
  if (!el) return;
  if (!message) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  el.textContent = message;
  el.classList.remove('hidden');
}

function scrollChatToBottom() {
  const box = $('chat-messages');
  if (!box) return;
  box.scrollTop = box.scrollHeight;
}

function buildChatMessageEl(message, { groupStart = true, groupEnd = true } = {}) {
  const isMe = Boolean(message.from_me);
  const wrap = document.createElement('div');
  wrap.className = `chat-msg ${isMe ? 'me' : 'them'}${groupStart ? '' : ' grouped'}${groupEnd ? ' group-end' : ''}`;

  if (!isMe) {
    if (groupStart) {
      const avatar = document.createElement('div');
      avatar.className = 'chat-msg-avatar';
      avatar.setAttribute('aria-hidden', 'true');
      avatar.textContent = chatHandleInitial(state.activeChatHandle);
      applyChatAvatarHue(avatar, state.activeChatHandle);
      wrap.appendChild(avatar);
    } else {
      const spacer = document.createElement('div');
      spacer.className = 'chat-msg-avatar-spacer';
      spacer.setAttribute('aria-hidden', 'true');
      wrap.appendChild(spacer);
    }
  }

  const body = document.createElement('div');
  body.className = 'chat-msg-body';

  if (!isMe && groupStart) {
    const who = document.createElement('div');
    who.className = 'chat-msg-who';
    who.textContent = `@${state.activeChatHandle || 'MATCH'}`;
    body.appendChild(who);
  }

  const bubble = document.createElement('div');
  bubble.className = 'chat-bubble';
  bubble.textContent = String(message.text || '');
  body.appendChild(bubble);

  const time = document.createElement('div');
  time.className = 'chat-msg-time';
  time.textContent = formatChatTime(message.ts);
  const stampDate = chatDateValue(message.ts);
  if (stampDate) time.title = stampDate.toLocaleString();
  body.appendChild(time);

  wrap.appendChild(body);
  return wrap;
}

function renderChatEmptyHint() {
  const box = $('chat-messages');
  if (!box || box.querySelector('.chat-msg') || box.querySelector('.chat-empty-inline')) return;
  const handle = state.activeChatHandle || 'MATCH';
  const hint = document.createElement('div');
  hint.className = 'chat-empty-inline chat-welcome';

  const orb = document.createElement('div');
  orb.className = 'welcome-orb';
  orb.setAttribute('aria-hidden', 'true');
  orb.textContent = '💫';

  const title = document.createElement('div');
  title.className = 'welcome-title';
  title.textContent = `Say hi to @${handle}`;

  const copy = document.createElement('div');
  copy.className = 'welcome-copy';
  copy.textContent = 'You matched! Break the ice with a quick hello — your Discord usernames stay hidden.';

  hint.append(orb, title, copy);
  box.appendChild(hint);
}

function renderChatMessages() {
  const box = $('chat-messages');
  if (!box) return;
  box.innerHTML = '';
  const messages = state.activeChatMessages;
  if (!messages.length) {
    renderChatEmptyHint();
    return;
  }
  const fragment = document.createDocumentFragment();
  let prevDayKey = '';
  let prevSender = '';
  for (let i = 0; i < messages.length; i += 1) {
    const message = messages[i];
    const dayKey = chatDayKey(message.ts);
    if (dayKey && dayKey !== prevDayKey) {
      const divider = document.createElement('div');
      divider.className = 'chat-day-divider';
      divider.textContent = formatChatDayLabel(message.ts);
      fragment.appendChild(divider);
      prevDayKey = dayKey;
      prevSender = '';
    }
    const sender = message.from_me ? 'me' : 'them';
    const next = messages[i + 1];
    const nextSender = next ? (next.from_me ? 'me' : 'them') : '';
    const nextSameDay = Boolean(next) && chatDayKey(next.ts) === dayKey;
    const groupStart = sender !== prevSender;
    const groupEnd = !next || nextSender !== sender || !nextSameDay;
    fragment.appendChild(buildChatMessageEl(message, { groupStart, groupEnd }));
    prevSender = sender;
  }
  box.appendChild(fragment);
  scrollChatToBottom();
}

function appendChatMessages(incoming) {
  const box = $('chat-messages');
  if (!box) return;
  const seen = new Set(state.activeChatMessages.map((msg) => Number(msg.id) || 0));
  let appended = false;
  for (const message of incoming || []) {
    const id = Number(message && message.id) || 0;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    state.activeChatMessages.push(message);
    if (id > state.activeChatLastId) state.activeChatLastId = id;
    appended = true;
  }
  if (appended) {
    renderChatMessages();
  } else {
    renderChatEmptyHint();
  }
}

async function loadChatMessages({ initial = false, silent = false } = {}) {
  if (!state.activeChatId) return;
  const chatId = state.activeChatId;
  state.chatMessagesLoading = true;
  try {
    const query = !initial && state.activeChatLastId > 0
      ? `?after=${encodeURIComponent(String(state.activeChatLastId))}`
      : '';
    const data = await apiJson(`/api/chats/${encodeURIComponent(chatId)}/messages${query}`);
    if (state.activeChatId !== chatId) return;
    if (initial) {
      state.activeChatMessages = [];
      state.activeChatLastId = 0;
      const box = $('chat-messages');
      if (box) box.innerHTML = '';
    }
    if (data.chat && data.chat.handle) {
      state.activeChatHandle = String(data.chat.handle);
      updateChatThreadHeader();
    }
    appendChatMessages(Array.isArray(data.messages) ? data.messages : []);
    if (Number(data.last_id) > state.activeChatLastId) {
      state.activeChatLastId = Number(data.last_id);
    }
    const chat = state.chats.find((c) => c.chat_id === chatId);
    if (chat) chat.unread = 0;
    updateChatBadge();
    showChatError('');
  } catch (err) {
    if (state.activeChatId !== chatId) return;
    if (err.code === 'age') {
      closeChatPanel();
      showScreen('age-gate');
      return;
    }
    if (err.code === 'no_profile') {
      closeChatPanel();
      showScreen('no-profile');
      return;
    }
    if (err.status === 404 || err.code === 'chat_unavailable') {
      if (!silent) showToast('That chat is no longer available.');
      state.activeChatId = null;
      state.activeChatHandle = '';
      state.activeChatMessages = [];
      state.activeChatLastId = 0;
      $('chat-panel').classList.remove('thread-open');
      renderChatList();
      loadChats({ silent: true });
      return;
    }
    if (!silent) showChatError(err.message || 'Could not load messages.');
  } finally {
    if (state.activeChatId === chatId) state.chatMessagesLoading = false;
  }
}

async function openChatThread(chatId) {
  if (!chatId) return;
  if (!state.chatsLoaded || !state.chats.some((chat) => chat.chat_id === chatId)) {
    await loadChats({ silent: true });
  }
  const chat = state.chats.find((item) => item.chat_id === chatId);
  if (!chat) {
    showToast('That chat is no longer available.');
    showChatList();
    return;
  }
  state.chatPanelOpen = true;
  state.activeChatId = chatId;
  state.activeChatHandle = chat.handle || 'MEMBER';
  state.activeChatMessages = [];
  state.activeChatLastId = 0;
  $('chat-panel').classList.remove('hidden');
  $('chat-panel').classList.add('thread-open');
  updateChatThreadHeader();
  showChatError('');
  const input = $('chat-input');
  if (input) {
    input.value = '';
    autoResizeChatInput();
  }
  renderChatList();
  const box = $('chat-messages');
  if (box) {
    box.innerHTML = '';
    const loading = document.createElement('div');
    loading.className = 'chat-empty-inline chat-welcome';
    const orb = document.createElement('div');
    orb.className = 'welcome-orb';
    orb.setAttribute('aria-hidden', 'true');
    orb.textContent = '💫';
    const title = document.createElement('div');
    title.className = 'welcome-title';
    title.textContent = 'Opening chat';
    loading.append(orb, title);
    box.appendChild(loading);
  }
  await loadChatMessages({ initial: true });
}

function showChatList() {
  closeProfileModal();
  state.activeChatId = null;
  state.activeChatHandle = '';
  state.activeChatMessages = [];
  state.activeChatLastId = 0;
  $('chat-panel').classList.remove('thread-open');
  showChatError('');
  renderChatList();
  loadChats({ silent: true });
  updateChatComposerState();
}

async function openChatPanel(chatId = null) {
  state.chatPanelOpen = true;
  closeProfileModal();
  stopProfileSong();
  $('chat-panel').classList.remove('hidden');
  if (chatId) {
    state.activeChatId = null;
    $('chat-panel').classList.add('thread-open');
    await loadChats({ silent: true });
    await openChatThread(chatId);
    return;
  }
  state.activeChatId = null;
  state.activeChatHandle = '';
  state.activeChatMessages = [];
  state.activeChatLastId = 0;
  $('chat-panel').classList.remove('thread-open');
  renderChatList();
  await loadChats({ silent: false });
}

function closeChatPanel() {
  closeProfileModal();
  state.chatPanelOpen = false;
  state.activeChatId = null;
  state.activeChatHandle = '';
  state.activeChatMessages = [];
  state.activeChatLastId = 0;
  $('chat-panel').classList.add('hidden');
  $('chat-panel').classList.remove('thread-open');
  const input = $('chat-input');
  if (input) input.value = '';
  autoResizeChatInput();
  maybeAutoplayTop();
}

function updateChatComposerState() {
  const input = $('chat-input');
  const sendBtn = $('chat-send');
  const count = $('chat-char-count');
  const len = input ? String(input.value || '').length : 0;
  if (count) {
    count.textContent = `${len} / 1000`;
    count.classList.toggle('warn', len >= 900);
  }
  if (sendBtn) {
    sendBtn.disabled = state.chatSending || !input || !String(input.value || '').trim();
  }
}

function autoResizeChatInput() {
  const input = $('chat-input');
  if (!input) return;
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight || 42, 124)}px`;
  updateChatComposerState();
}

async function sendChatMessage() {
  if (state.chatSending || !state.activeChatId) return;
  const input = $('chat-input');
  const sendBtn = $('chat-send');
  const text = String(input ? input.value || '' : '').trim();
  const chatId = state.activeChatId;
  if (!text) return;
  state.chatSending = true;
  updateChatComposerState();
  showChatError('');
  try {
    const data = await apiJson(`/api/chats/${encodeURIComponent(chatId)}/send`, {
      json: { text },
    });
    if (state.activeChatId === chatId && data.message) {
      if (input) input.value = '';
      autoResizeChatInput();
      appendChatMessages([data.message]);
      const chat = state.chats.find((item) => item.chat_id === chatId);
      if (chat) {
        chat.unread = 0;
        chat.last_message = {
          text: String(data.message.text || ''),
          from_me: true,
          ts: data.message.ts || '',
        };
        chat.last_message && (chat.last_message.ts = data.message.ts || chat.last_message.ts);
      }
      renderChatList();
      updateChatBadge();
    }
  } catch (err) {
    showChatError(
      err.code === 'chat_unavailable' || err.status === 404
        ? 'This chat is no longer available.'
        : (err.message || 'Could not send that message.')
    );
  } finally {
    state.chatSending = false;
    updateChatComposerState();
  }
}

function startChatPolling() {
  if (state.chatPollStarted) return;
  state.chatPollStarted = true;
  setInterval(() => {
    if (!state.token || document.hidden) return;
    loadChats({ silent: true });
  }, 8000);
  setInterval(() => {
    if (!state.token || document.hidden) return;
    if (!state.chatPanelOpen || !state.activeChatId) return;
    loadChatMessages({ silent: true });
  }, 2500);
}

function showMatchModal(result) {
  const match = result.match || {};
  const handle = String(match.handle || result.target_name || 'your match').replace(/^@+/, '');
  const desc = $('match-desc');
  desc.textContent = 'You and ';
  const strong = document.createElement('strong');
  strong.textContent = `@${handle}`;
  desc.appendChild(strong);
  desc.appendChild(
    document.createTextNode(
      ' liked each other. Chat privately inside SparkCord — your Discord usernames stay hidden.'
    )
  );

  const links = $('match-links');
  links.innerHTML = '';
  if (match.chat_id) {
    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'btn btn-primary link-btn';
    openBtn.textContent = '💬 Open private chat';
    openBtn.addEventListener('click', () => {
      closeModal('match-modal');
      openChatPanel(match.chat_id);
    });
    links.appendChild(openBtn);
  }

  const note = $('match-note');
  note.textContent = '🔒 Messages stay inside the SparkCord Activity. Only your SparkCord usernames are shown — no Discord group or username is shared.';
  note.classList.remove('hidden');

  $('match-modal').classList.remove('hidden');
}

async function loadDeck() {
  if (state.loadingDeck) return;
  state.loadingDeck = true;
  updateActionButtons();
  setDeckLoading(true, 'Shuffling the deck…');
  const empty = $('empty-state');
  if (empty) empty.classList.add('hidden');
  try {
    const data = await apiJson('/api/deck');
    replaceDeck(data.deck || []);
    if (data.preferred_gender && state.me) state.me.preferred_gender = data.preferred_gender;
    updatePrefHint();
    setDeckLoading(false);
    await renderStack();
  } catch (err) {
    setDeckLoading(false);
    if (err.code === 'age') {
      showScreen('age-gate');
      return;
    }
    if (err.code === 'no_profile') {
      showScreen('no-profile');
      return;
    }
    console.error('Deck load failed:', err);
    showToast(err.message || 'Could not load the deck.');
    replaceDeck([]);
    await renderStack();
  } finally {
    state.loadingDeck = false;
    updateActionButtons();
  }
}

function showPrefError(message) {
  const el = $('pref-error');
  if (!el) return;
  if (!message) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  el.textContent = message;
  el.classList.remove('hidden');
}

function renderPrefs() {
  const me = state.me;
  if (!me) return;
  const status = $('pref-status');
  if (me.is_premium) {
    status.textContent = me.premium_label || 'SparkCord+ active';
    status.classList.remove('is-free');
  } else {
    status.textContent = 'Free plan · Everyone filter unlocked';
    status.classList.add('is-free');
  }

  const wrap = $('pref-options');
  wrap.innerHTML = '';
  const options = me.gender_options || [];
  for (const opt of options) {
    const locked = !!opt.premium && !me.is_premium;
    const label = document.createElement('label');
    label.className = 'pref-option';
    if (opt.value === state.prefSelection) label.classList.add('selected');
    if (locked) label.classList.add('locked');

    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'pref';
    input.value = opt.value;
    input.checked = opt.value === state.prefSelection;
    input.disabled = locked;
    input.addEventListener('change', () => {
      if (!input.checked) return;
      state.prefSelection = opt.value;
      for (const el of wrap.querySelectorAll('.pref-option')) el.classList.remove('selected');
      label.classList.add('selected');
      showPrefError('');
    });

    const text = document.createElement('span');
    text.className = 'pref-text';
    text.textContent = opt.label;

    const tag = document.createElement('span');
    tag.className = 'pref-tag';
    tag.textContent = locked ? '🔒 SparkCord+' : (opt.premium ? 'SparkCord+' : 'Free');

    label.append(input, text, tag);
    if (locked) {
      label.addEventListener('click', (e) => {
        e.preventDefault();
        showPrefError(
          'Gender filters are a SparkCord+ feature. Upgrade in Discord with /upgrade to unlock Women, Men, and Non-binary filters.'
        );
      });
    }
    wrap.appendChild(label);
  }
}

function openPrefs() {
  if (!state.me) return;
  state.prefSelection = state.me.preferred_gender || 'everyone';
  renderPrefs();
  showPrefError('');
  $('prefs-modal').classList.remove('hidden');
}

function closeModal(id) {
  const el = $(id);
  if (el) el.classList.add('hidden');
}

async function savePrefs() {
  if (!state.prefSelection) return;
  const btn = $('prefs-save');
  btn.disabled = true;
  showPrefError('');
  try {
    const data = await apiJson('/api/preferences', {
      json: { preferred_gender: state.prefSelection },
    });
    if (state.me) state.me.preferred_gender = data.preferred_gender;
    closeModal('prefs-modal');
    updatePrefHint();
    showToast(data.message || `Deck preference saved: ${data.label}.`);
    await loadDeck();
  } catch (err) {
    if (err.code === 'age') {
      closeModal('prefs-modal');
      showScreen('age-gate');
      return;
    }
    if (err.code === 'no_profile') {
      closeModal('prefs-modal');
      showScreen('no-profile');
      return;
    }
    showPrefError(err.message || 'Could not save that preference.');
  } finally {
    btn.disabled = false;
  }
}

function makeEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = text;
  return el;
}

function profileText(value) {
  return String(value === undefined || value === null ? '' : value).trim();
}

function safeCssColor(value, fallback = '#A855F7') {
  const text = String(value || '').trim();
  return /^#[0-9a-fA-F]{3,8}$/.test(text) ? text : fallback;
}

function stopProfileModalAudio() {
  profileAudio.reqSeq += 1;
  if (profileAudio.el) {
    try {
      profileAudio.el.pause();
    } catch {
      /* noop */
    }
  }
  if (profileAudio.url) {
    try {
      URL.revokeObjectURL(profileAudio.url);
    } catch {
      /* noop */
    }
  }
  if (profileAudio.button) {
    profileAudio.button.textContent = '▶';
    profileAudio.button.disabled = false;
    profileAudio.button.setAttribute('aria-label', 'Play profile song');
    profileAudio.button.title = 'Play profile song';
  }
  profileAudio.el = null;
  profileAudio.url = null;
  profileAudio.sourceUrl = null;
  profileAudio.button = null;
}

function clearProfileCardUrl() {
  if (state.profileCardUrl) {
    try {
      URL.revokeObjectURL(state.profileCardUrl);
    } catch {
      /* noop */
    }
  }
  state.profileCardUrl = null;
}

function clearProfilePfpUrl() {
  if (state.profilePfpUrl) {
    try {
      URL.revokeObjectURL(state.profilePfpUrl);
    } catch {
      /* noop */
    }
  }
  state.profilePfpUrl = null;
}

async function toggleProfileModalSong(audioUrl, button) {
  const url = String(audioUrl || '');
  const allowedUrl =
    url.startsWith('/api/chats/') ||
    url === '/api/me/song' ||
    url.startsWith('/api/me/song?');
  if (!url || !allowedUrl || !button) return;
  if (profileAudio.el && profileAudio.sourceUrl === url) {
    if (profileAudio.button && profileAudio.button !== button) {
      profileAudio.button.textContent = '▶';
      profileAudio.button.setAttribute('aria-label', 'Play profile song');
      profileAudio.button.title = 'Play profile song';
    }
    profileAudio.button = button;
    if (profileAudio.el.paused) {
      try {
        await profileAudio.el.play();
      } catch {
        showToast('Could not play that song.');
      }
    } else {
      profileAudio.el.pause();
    }
    return;
  }
  stopProfileModalAudio();
  const reqSeq = profileAudio.reqSeq;
  button.disabled = true;
  button.textContent = '…';
  try {
    const resp = await apiFetch(url);
    if (reqSeq !== profileAudio.reqSeq) return;
    if (!resp.ok) {
      let payload = {};
      try {
        payload = await resp.json();
      } catch {
        payload = {};
      }
      throw new Error(payload.error || 'Could not load that song.');
    }
    const blob = await resp.blob();
    if (reqSeq !== profileAudio.reqSeq) return;
    const objectUrl = URL.createObjectURL(blob);
    const audio = new Audio(objectUrl);
    audio.preload = 'auto';
    audio.addEventListener('play', () => {
      if (profileAudio.el === audio && profileAudio.button) {
        profileAudio.button.textContent = '❚❚';
        profileAudio.button.setAttribute('aria-label', 'Pause profile song');
        profileAudio.button.title = 'Pause profile song';
      }
    });
    audio.addEventListener('pause', () => {
      if (profileAudio.el === audio && profileAudio.button) {
        profileAudio.button.textContent = '▶';
        profileAudio.button.setAttribute('aria-label', 'Play profile song');
        profileAudio.button.title = 'Play profile song';
      }
    });
    audio.addEventListener('ended', () => {
      if (profileAudio.el === audio && profileAudio.button) {
        profileAudio.button.textContent = '▶';
        profileAudio.button.setAttribute('aria-label', 'Play profile song');
        profileAudio.button.title = 'Play profile song';
      }
    });
    audio.addEventListener('error', () => {
      if (profileAudio.el !== audio) return;
      stopProfileModalAudio();
      showToast('Could not play that song.');
    });
    profileAudio.el = audio;
    profileAudio.url = objectUrl;
    profileAudio.sourceUrl = url;
    profileAudio.button = button;
    button.disabled = false;
    button.textContent = '▶';
    await audio.play();
  } catch (err) {
    if (reqSeq !== profileAudio.reqSeq) return;
    stopProfileModalAudio();
    button.disabled = false;
    button.textContent = '▶';
    button.setAttribute('aria-label', 'Play profile song');
    button.title = 'Play profile song';
    showToast((err && err.message) || 'Could not play that song.');
  }
}

function closeProfileModal() {
  state.profileModalSeq += 1;
  state.profileModalChatId = null;
  state.ownProfileProfile = null;
  stopProfileModalAudio();
  clearProfileCardUrl();
  clearProfilePfpUrl();
  const modal = $('profile-modal');
  if (modal) modal.classList.add('hidden');
  const body = $('profile-modal-body');
  if (body) body.innerHTML = '';
}

function renderProfileModalError(message, retry) {
  const body = $('profile-modal-body');
  if (!body) return;
  body.innerHTML = '';
  const wrap = makeEl('div', 'profile-error');
  wrap.appendChild(makeEl('div', '', '😵'));
  wrap.appendChild(makeEl('p', '', message));
  if (retry) {
    const retryBtn = makeEl('button', 'btn btn-primary', 'Try again');
    retryBtn.type = 'button';
    retryBtn.addEventListener('click', retry);
    wrap.appendChild(retryBtn);
  }
  body.appendChild(wrap);
}

const PROFILE_BACKGROUND_PRESETS = [
  { key: 'nebula', label: '🌌 Nebula' },
  { key: 'sunset', label: '🌅 Sunset' },
  { key: 'midnight', label: '🌙 Midnight' },
  { key: 'ocean', label: '🌊 Ocean' },
  { key: 'rose', label: '🌹 Rose' },
  { key: 'forest', label: '🌿 Forest' },
  { key: 'cyber', label: '⚡ Cyber' },
  { key: 'ember', label: '🔥 Ember' },
  { key: 'pastel', label: '🍬 Pastel' },
  { key: 'none', label: '⬛ None (clean card)' },
];

function profileColorInputValue(value, fallback) {
  const text = String(value || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(text)) return text;
  if (/^#[0-9a-fA-F]{3}$/.test(text)) {
    return `#${text[1]}${text[1]}${text[2]}${text[2]}${text[3]}${text[3]}`;
  }
  return fallback;
}

function makeProfileEditorInput(name, value, options = {}) {
  const el = document.createElement(options.multiline ? 'textarea' : 'input');
  if (!options.multiline) el.type = options.type || 'text';
  el.className = 'profile-edit-input';
  el.name = name;
  el.value = String(value === undefined || value === null ? '' : value);
  if (options.maxLength) el.maxLength = options.maxLength;
  if (options.placeholder) el.placeholder = options.placeholder;
  if (options.required) el.required = true;
  if (options.multiline) el.rows = options.rows || 3;
  return el;
}

function makeProfileEditorField(label, input, className = '') {
  const wrap = makeEl('label', `profile-edit-field${className ? ` ${className}` : ''}`);
  wrap.appendChild(makeEl('span', 'profile-edit-label', label));
  wrap.appendChild(input);
  return wrap;
}

function buildOwnProfileEditor(profile, seq, options = {}) {
  const form = makeEl('form', 'profile-editor');

  const heading = makeEl('div', 'profile-edit-heading');
  const titleWrap = makeEl('div', 'profile-edit-title-wrap');
  titleWrap.appendChild(makeEl('h3', 'profile-edit-title', '✏️ Edit your profile'));
  titleWrap.appendChild(
    makeEl('div', 'profile-edit-sub', 'Changes save to your real profile and refresh the card preview.')
  );
  const cancelBtn = makeEl('button', 'btn btn-ghost profile-edit-cancel', 'Cancel');
  cancelBtn.type = 'button';
  cancelBtn.addEventListener('click', () => {
    if (state.ownProfileProfile) renderOwnProfile(state.ownProfileProfile, false);
  });
  heading.append(titleWrap, cancelBtn);
  form.appendChild(heading);

  if (options.notice) {
    form.appendChild(makeEl('div', 'profile-edit-success', options.notice));
  }
  const status = makeEl('div', 'profile-edit-status hidden');
  status.setAttribute('role', 'alert');
  form.appendChild(status);

  const textGrid = makeEl('div', 'profile-edit-grid');
  const basicGrid = makeEl('div', 'profile-edit-grid profile-edit-grid-2');
  basicGrid.appendChild(
    makeProfileEditorField(
      'Display name on your card *',
      makeProfileEditorInput('display_name', profile.display_name || '', {
        maxLength: 32, required: true, placeholder: 'What should people call you?',
      })
    )
  );
  basicGrid.appendChild(
    makeProfileEditorField(
      'Profile username (A-Z, 0-9)',
      makeProfileEditorInput('handle', profile.handle || '', {
        maxLength: 24, placeholder: '3–20 letters/numbers',
      })
    )
  );
  basicGrid.appendChild(
    makeProfileEditorField(
      'Pronouns',
      makeProfileEditorInput('pronouns', profile.pronouns || '', {
        maxLength: 24, placeholder: 'e.g. she/her, he/him, they/them',
      })
    )
  );
  basicGrid.appendChild(
    makeProfileEditorField(
      'Gender',
      makeProfileEditorInput('gender', profile.gender || '', {
        maxLength: 24, placeholder: 'woman · man · non-binary · other',
      })
    )
  );
  textGrid.appendChild(basicGrid);
  textGrid.appendChild(
    makeProfileEditorField(
      'Bio',
      makeProfileEditorInput('bio', profile.bio || '', {
        multiline: true, maxLength: 400, rows: 3, placeholder: 'A little about your vibe…',
      })
    )
  );
  const aboutGrid = makeEl('div', 'profile-edit-grid profile-edit-grid-2');
  aboutGrid.appendChild(
    makeProfileEditorField(
      'Looking for *',
      makeProfileEditorInput('looking_for', profile.looking_for || '', {
        maxLength: 100, required: true, placeholder: 'relationship · friends · gaming-buddy',
      })
    )
  );
  aboutGrid.appendChild(
    makeProfileEditorField(
      'Things you love *',
      makeProfileEditorInput('things_you_love', profile.things_you_love || '', {
        maxLength: 500, required: true, placeholder: 'music, games, late-night talks',
      })
    )
  );
  textGrid.appendChild(aboutGrid);
  textGrid.appendChild(
    makeProfileEditorField(
      'Dealbreakers',
      makeProfileEditorInput('dealbreakers', profile.dealbreakers || '', {
        multiline: true, maxLength: 500, rows: 2, placeholder: 'e.g. ghosting, bad memes',
      })
    )
  );
  const anycordLabel = makeEl('label', 'profile-edit-check');
  const anycordInput = document.createElement('input');
  anycordInput.type = 'checkbox';
  anycordInput.name = 'anycord_mode';
  anycordInput.checked = Boolean(profile.anycord_mode);
  anycordLabel.append(
    anycordInput,
    makeEl('span', '', '🌍 Anychord mode — open to cross-server matches')
  );
  textGrid.appendChild(anycordLabel);
  form.appendChild(makeEl('h4', 'profile-edit-section-title', 'Text & details'));
  form.appendChild(textGrid);

  // Background controls
  const bg = profile.background && typeof profile.background === 'object' ? profile.background : {};
  const bgKey = String(bg.key || '');
  const bgSelect = document.createElement('select');
  bgSelect.className = 'profile-edit-input';
  bgSelect.name = 'background_mode';
  const keepOpt = document.createElement('option');
  keepOpt.value = 'keep';
  keepOpt.textContent = `Keep current${bg.label ? ` — ${profileText(bg.label)}` : ''}`;
  bgSelect.appendChild(keepOpt);
  for (const preset of PROFILE_BACKGROUND_PRESETS) {
    const opt = document.createElement('option');
    opt.value = preset.key;
    opt.textContent = preset.label;
    bgSelect.appendChild(opt);
  }
  const customOpt = document.createElement('option');
  customOpt.value = 'custom';
  customOpt.textContent = '🎨 Custom colors';
  bgSelect.appendChild(customOpt);
  if (bgKey === 'custom') bgSelect.value = 'custom';
  else if (PROFILE_BACKGROUND_PRESETS.some((p) => p.key === bgKey)) bgSelect.value = bgKey;
  else bgSelect.value = 'keep';

  const bgColors = Array.isArray(bg.colors) ? bg.colors : [];
  const color1 = document.createElement('input');
  color1.type = 'color';
  color1.className = 'profile-edit-color';
  color1.name = 'background_color_1';
  color1.value = profileColorInputValue(bgColors[0], '#7C3AED');
  const color2 = document.createElement('input');
  color2.type = 'color';
  color2.className = 'profile-edit-color';
  color2.name = 'background_color_2';
  color2.value = profileColorInputValue(bgColors[1], '#EC4899');
  const colorRow = makeEl('div', 'profile-edit-colors');
  colorRow.append(
    makeEl('span', 'profile-edit-label', 'Custom colors'),
    color1,
    makeEl('span', 'profile-edit-color-arrow', '→'),
    color2
  );
  const syncBgColors = () => {
    colorRow.hidden = bgSelect.value !== 'custom';
  };
  bgSelect.addEventListener('change', syncBgColors);
  syncBgColors();
  const bgWrap = makeEl('div', 'profile-edit-block');
  bgWrap.appendChild(makeEl('h4', 'profile-edit-section-title', 'Card background'));
  bgWrap.appendChild(makeProfileEditorField('Background', bgSelect));
  bgWrap.appendChild(colorRow);
  if (bgKey === 'image') {
    bgWrap.appendChild(
      makeEl(
        'div',
        'profile-edit-hint',
        'Your current uploaded image stays unless you choose another background. Upload a new image with /background in Discord.'
      )
    );
  }
  form.appendChild(bgWrap);

  // Profile picture controls
  const pfpWrap = makeEl('div', 'profile-edit-block');
  pfpWrap.appendChild(makeEl('h4', 'profile-edit-section-title', 'Profile picture'));
  const pfpRow = makeEl('div', 'profile-edit-pfp-row');
  const pfpStatus = makeEl('div', 'profile-edit-hint', 'Keeping your current profile picture.');
  let pfpAction = 'keep';
  const discordPfpBtn = makeEl('button', 'profile-edit-chip', '🟣 Use Discord avatar');
  discordPfpBtn.type = 'button';
  const removePfpBtn = makeEl('button', 'profile-edit-chip', '🗑 Remove picture');
  removePfpBtn.type = 'button';
  removePfpBtn.hidden = !profile.pfp_url;
  const syncPfp = () => {
    discordPfpBtn.classList.toggle('active', pfpAction === 'discord');
    removePfpBtn.classList.toggle('active', pfpAction === 'remove');
    if (pfpAction === 'discord') {
      pfpStatus.textContent = 'Will load your Discord avatar when you save.';
    } else if (pfpAction === 'remove') {
      pfpStatus.textContent = 'Will remove your profile picture when you save.';
    } else {
      pfpStatus.textContent = 'Keeping your current profile picture.';
    }
  };
  discordPfpBtn.addEventListener('click', () => {
    pfpAction = pfpAction === 'discord' ? 'keep' : 'discord';
    syncPfp();
  });
  removePfpBtn.addEventListener('click', () => {
    pfpAction = pfpAction === 'remove' ? 'keep' : 'remove';
    syncPfp();
  });
  pfpRow.append(discordPfpBtn, removePfpBtn);
  pfpWrap.append(pfpRow, pfpStatus);
  pfpWrap.appendChild(
    makeEl('div', 'profile-edit-hint', 'To upload a custom image, use /pfp in Discord.')
  );
  form.appendChild(pfpWrap);

  // Profile song controls (SparkCord+ only)
  const canEditSong = Boolean(state.me && state.me.is_premium);
  const songWrap = makeEl('div', 'profile-edit-block');
  songWrap.appendChild(makeEl('h4', 'profile-edit-section-title', 'Profile song'));
  if (!canEditSong) {
    songWrap.appendChild(
      makeEl('div', 'profile-edit-hint', '🎵 Profile songs are a SparkCord+ feature. Upgrade with /upgrade in Discord.')
    );
  } else {
    const song = profile.song && typeof profile.song === 'object' ? profile.song : {};
    const songGrid = makeEl('div', 'profile-edit-grid profile-edit-grid-2');
    songGrid.appendChild(
      makeProfileEditorField(
        'Song title',
        makeProfileEditorInput('song_title', song.title || '', { maxLength: 80, placeholder: 'e.g. Nightcall' })
      )
    );
    songGrid.appendChild(
      makeProfileEditorField(
        'Artist',
        makeProfileEditorInput('song_artist', song.artist || '', { maxLength: 60, placeholder: 'e.g. Kavinsky' })
      )
    );
    songGrid.appendChild(
      makeProfileEditorField(
        'Song link (30s preview)',
        makeProfileEditorInput('song_link', song.link || '', {
          maxLength: 500, placeholder: 'https://open.spotify.com/track/...',
        }),
        'wide'
      )
    );
    songWrap.appendChild(songGrid);
    songWrap.appendChild(
      makeEl('div', 'profile-edit-hint', 'Leave title, artist, and link blank to clear song details. Upload audio with /song in Discord.')
    );
  }
  form.appendChild(songWrap);

  const actions = makeEl('div', 'profile-edit-actions');
  const saveBtn = makeEl('button', 'btn btn-primary profile-edit-save', 'Save changes');
  saveBtn.type = 'submit';
  actions.appendChild(saveBtn);
  form.appendChild(actions);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (saveBtn.disabled) return;
    status.classList.add('hidden');
    status.classList.remove('error');
    const fd = new FormData(form);
    const payload = {
      display_name: String(fd.get('display_name') || ''),
      handle: String(fd.get('handle') || ''),
      pronouns: String(fd.get('pronouns') || ''),
      gender: String(fd.get('gender') || ''),
      bio: String(fd.get('bio') || ''),
      looking_for: String(fd.get('looking_for') || ''),
      things_you_love: String(fd.get('things_you_love') || ''),
      dealbreakers: String(fd.get('dealbreakers') || ''),
      anycord_mode: Boolean(anycordInput.checked),
      pfp_action: pfpAction,
    };
    if (bgSelect.value === 'custom') {
      payload.background = { mode: 'custom', colors: [color1.value, color2.value] };
    } else if (bgSelect.value === 'keep') {
      payload.background = { mode: 'keep' };
    } else {
      payload.background = { mode: 'preset', key: bgSelect.value };
    }
    if (canEditSong) {
      payload.song = {
        title: String(fd.get('song_title') || ''),
        artist: String(fd.get('song_artist') || ''),
        link: String(fd.get('song_link') || ''),
      };
    }
    saveBtn.disabled = true;
    const originalLabel = saveBtn.textContent;
    saveBtn.textContent = 'Saving…';
    try {
      const data = await apiJson('/api/me/profile/update', {
        method: 'GET',
        json: payload,
      });
      if (seq !== state.profileModalSeq) return;
      const updated = data.profile || profile;
      if (state.me) {
        const prev = state.me.profile && typeof state.me.profile === 'object' ? state.me.profile : {};
        state.me.profile = {
          ...prev,
          handle: updated.handle,
          display_name: updated.display_name,
          song: updated.song,
        };
      }
      showToast(data.message || 'Profile updated.');
      renderOwnProfile(updated, true, data.message || '✓ Profile saved');
    } catch (err) {
      if (seq !== state.profileModalSeq) return;
      status.textContent = (err && err.message) || 'Could not save those profile changes.';
      status.classList.remove('hidden');
      status.classList.add('error');
      saveBtn.disabled = false;
      saveBtn.textContent = originalLabel;
    }
  });

  return form;
}

function buildProfileCardSongOverlay(profile) {
  const song = profile && profile.song && typeof profile.song === 'object' ? profile.song : null;
  if (!song) return null;
  const title = profileText(song.title);
  const artist = profileText(song.artist);
  const link = profileText(song.link);
  const playable = songPlayable(song) && Boolean(profile.song_url);
  if (!title && !artist && !link && !playable) return null;
  const wrap = makeEl('div', 'card-song profile-card-song');
  wrap.addEventListener('pointerdown', (e) => e.stopPropagation());
  const meta = makeEl('div', 'card-song-meta');
  const icon = makeEl('span', 'card-song-icon', '🎵');
  const text = makeEl('div', 'card-song-text');
  text.appendChild(makeEl('div', 'card-song-title', title || (playable ? 'Profile song' : 'Song link')));
  if (artist) text.appendChild(makeEl('div', 'card-song-artist', artist));
  meta.append(icon, text);
  wrap.appendChild(meta);
  if (playable) {
    const play = makeEl('button', 'card-song-btn profile-card-song-play', '▶');
    play.type = 'button';
    const playLabel = song.has_audio ? 'Play profile song' : 'Play 30s song preview';
    play.title = playLabel;
    play.setAttribute('aria-label', playLabel);
    play.addEventListener('pointerdown', (e) => e.stopPropagation());
    play.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleProfileModalSong(profile.song_url, play);
    });
    wrap.appendChild(play);
  }
  if (link) {
    const linkBtn = makeEl('button', 'card-song-btn', '🔗');
    linkBtn.type = 'button';
    linkBtn.title = 'Open song link';
    linkBtn.setAttribute('aria-label', 'Open song link');
    linkBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    linkBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openLink(link);
    });
    wrap.appendChild(linkBtn);
  }
  return wrap;
}

function buildProfileModalContent(profile, seq, fallbackHandle, options = {}) {
  const body = $('profile-modal-body');
  if (!body) return;
  body.innerHTML = '';

  const ownPreview = Boolean(options.ownPreview);
  const chatId = options.chatId || '';
  const handle = profileText(profile.handle) || profileText(fallbackHandle) || 'MEMBER';
  const displayName = profileText(profile.display_name) || handle;
  const view = makeEl('div', 'profile-view');
  if (ownPreview) {
    const banner = makeEl('div', 'profile-preview-banner');
    banner.appendChild(
      makeEl(
        'span',
        'profile-preview-banner-text',
        options.editMode
          ? '✏️ Editing your profile — what other members see'
          : '👀 Preview — this is how other members see your profile'
      )
    );
    if (!options.editMode) {
      const editBtn = makeEl('button', 'profile-edit-toggle', '✏️ Edit profile');
      editBtn.type = 'button';
      editBtn.addEventListener('click', () => {
        if (state.ownProfileProfile) renderOwnProfile(state.ownProfileProfile, true);
      });
      banner.appendChild(editBtn);
    }
    view.appendChild(banner);
  }

  const bg = profile.background && typeof profile.background === 'object' ? profile.background : {};
  const bgKey = String(bg.key || '');
  const bgStyle = String(bg.style || '');
  const colors = (Array.isArray(bg.colors) ? bg.colors : [])
    .map((c) => safeCssColor(c, ''))
    .filter(Boolean);
  const accent = safeCssColor(bg.accent, '#A855F7');

  // Hero identity banner
  const hero = makeEl('div', 'profile-hero');
  if (colors.length >= 2) {
    hero.style.background = `linear-gradient(135deg, ${colors[0]}, ${colors[1]})`;
  } else {
    hero.style.background = `linear-gradient(135deg, ${accent}, rgba(255, 79, 154, 0.55))`;
  }
  const heroAvatar = makeEl('div', 'chat-avatar profile-hero-avatar', chatHandleInitial(handle));
  heroAvatar.setAttribute('aria-hidden', 'true');
  applyChatAvatarHue(heroAvatar, handle);
  const pfpUrl = profileText(profile.pfp_url);
  if (pfpUrl && (pfpUrl.startsWith('/api/chats/') || pfpUrl === '/api/me/pfp')) {
    (async () => {
      try {
        const resp = await apiFetch(`${pfpUrl}${pfpUrl.includes('?') ? '&' : '?'}t=${Date.now()}`);
        if (seq !== state.profileModalSeq || !resp.ok) return;
        const blob = await resp.blob();
        if (seq !== state.profileModalSeq) return;
        const objectUrl = URL.createObjectURL(blob);
        if (seq !== state.profileModalSeq) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        clearProfilePfpUrl();
        state.profilePfpUrl = objectUrl;
        const img = document.createElement('img');
        img.src = objectUrl;
        img.alt = '';
        img.draggable = false;
        heroAvatar.textContent = '';
        heroAvatar.classList.add('has-pfp');
        heroAvatar.appendChild(img);
      } catch {
        /* keep the monogram fallback */
      }
    })();
  }
  const heroId = makeEl('div', 'profile-hero-id');
  const nameEl = makeEl('h2', 'profile-name', displayName);
  nameEl.id = 'profile-modal-title';
  heroId.appendChild(nameEl);
  heroId.appendChild(makeEl('div', 'profile-handle', `@${handle}`));
  const chips = makeEl('div', 'profile-chips');
  const vibe = profile.vibe && typeof profile.vibe === 'object' ? profile.vibe : null;
  if (vibe && (vibe.title || vibe.emoji)) {
    chips.appendChild(
      makeEl('span', 'profile-chip vibe', `${vibe.emoji || '✨'} ${vibe.title || ''}`.trim())
    );
  }
  if (profile.is_ai) chips.appendChild(makeEl('span', 'profile-chip ai', '🤖 AI companion'));
  if (profileText(profile.pronouns)) chips.appendChild(makeEl('span', 'profile-chip', profileText(profile.pronouns)));
  if (profileText(profile.gender)) chips.appendChild(makeEl('span', 'profile-chip', profileText(profile.gender)));
  if (chips.childNodes.length) heroId.appendChild(chips);
  hero.append(heroAvatar, heroId);
  view.appendChild(hero);

  if (profile.is_ai) {
    view.appendChild(
      makeEl('div', 'profile-ai-notice', '🤖 AI companion — automated replies, not a real person.')
    );
  }

  // Full profile card image (background included)
  const cardSection = makeEl('section', 'profile-section');
  cardSection.appendChild(makeEl('h3', 'profile-section-title', 'Profile card'));
  const cardFrame = makeEl('div', 'profile-card-frame');
  const cardLoading = makeEl('div', 'profile-card-loading');
  cardLoading.append(makeEl('div', 'spinner small'), makeEl('span', '', 'Loading card…'));
  cardFrame.appendChild(cardLoading);
  cardSection.appendChild(cardFrame);
  view.appendChild(cardSection);

  (async () => {
    try {
      const baseCardUrl =
        profileText(profile.card_url) ||
        (chatId ? `/api/chats/${encodeURIComponent(chatId)}/card` : '/api/me/card');
      const cardUrl = `${baseCardUrl}${baseCardUrl.includes('?') ? '&' : '?'}t=${Date.now()}`;
      const resp = await apiFetch(cardUrl);
      if (seq !== state.profileModalSeq) return;
      if (!resp.ok) throw new Error('Card image unavailable.');
      const blob = await resp.blob();
      if (seq !== state.profileModalSeq) return;
      const objectUrl = URL.createObjectURL(blob);
      if (seq !== state.profileModalSeq) {
        URL.revokeObjectURL(objectUrl);
        return;
      }
      clearProfileCardUrl();
      state.profileCardUrl = objectUrl;
      const img = document.createElement('img');
      img.src = objectUrl;
      img.alt = ownPreview ? `@${handle} profile card preview` : `@${handle} profile card`;
      img.draggable = false;
      cardFrame.innerHTML = '';
      cardFrame.appendChild(img);
      const overlay = buildProfileCardSongOverlay(profile);
      if (overlay) cardFrame.appendChild(overlay);
    } catch {
      if (seq !== state.profileModalSeq) return;
      cardFrame.innerHTML = '';
      cardFrame.appendChild(
        makeEl('div', 'profile-card-error', 'Couldn’t load the profile card image right now.')
      );
    }
  })();

  if (ownPreview && options.editMode) {
    view.appendChild(buildOwnProfileEditor(profile, seq, options));
    body.appendChild(view);
    return;
  }

  // Background details
  const bgSection = makeEl('section', 'profile-section');
  bgSection.appendChild(makeEl('h3', 'profile-section-title', 'Background'));
  const bgCard = makeEl('div', 'profile-bg-card');
  const swatch = makeEl('div', 'profile-bg-swatch');
  let bgDesc = 'Stylized background — shown on their profile card above.';
  if (bgStyle === 'image' || bgKey === 'image') {
    swatch.classList.add('is-image');
    swatch.textContent = '🖼️';
    bgDesc = 'Custom uploaded background — shown on their profile card above.';
  } else if (colors.length >= 2) {
    swatch.style.background = `linear-gradient(135deg, ${colors[0]}, ${colors[1]})`;
    bgDesc = `Colors ${colors[0]} → ${colors[1]} — shown on their profile card above.`;
  } else if (bgStyle === 'none' || bgKey === 'none') {
    swatch.classList.add('is-none');
    swatch.textContent = '∅';
    bgDesc = 'No background image — accent color only.';
  } else {
    swatch.style.background = `linear-gradient(135deg, ${accent}, rgba(255, 255, 255, 0.16))`;
  }
  const bgInfo = makeEl('div', 'profile-bg-info');
  const bgLabel =
    bgStyle === 'image' || bgKey === 'image'
      ? '🖼️ Custom image'
      : profileText(bg.label) || (bgKey ? bgKey : 'Default background');
  bgInfo.appendChild(makeEl('div', 'profile-bg-label', bgLabel));
  bgInfo.appendChild(makeEl('div', 'profile-bg-desc', bgDesc));
  bgCard.append(swatch, bgInfo);
  bgSection.appendChild(bgCard);
  view.appendChild(bgSection);

  // Profile song
  const songSection = makeEl('section', 'profile-section');
  songSection.appendChild(makeEl('h3', 'profile-section-title', 'Profile song'));
  const song = profile.song && typeof profile.song === 'object' ? profile.song : null;
  if (song) {
    const songCard = makeEl('div', 'profile-song-card');
    const songIcon = makeEl('div', 'profile-song-icon', '🎵');
    const songMeta = makeEl('div', 'profile-song-meta');
    const titleText = profileText(song.title) || 'Profile song';
    const artistText = profileText(song.artist);
    const link = profileText(song.link);
    songMeta.appendChild(makeEl('div', 'profile-song-title', titleText));
    if (artistText) {
      songMeta.appendChild(makeEl('div', 'profile-song-artist', artistText));
    } else if (link) {
      songMeta.appendChild(makeEl('div', 'profile-song-artist', 'Tap 🔗 to open the song link'));
    }
    const songActions = makeEl('div', 'profile-song-actions');
    if (songPlayable(song) && profile.song_url) {
      const play = makeEl('button', 'profile-song-btn', '▶');
      play.type = 'button';
      const playLabel = song.has_audio ? 'Play profile song' : 'Play 30s song preview';
      play.title = playLabel;
      play.setAttribute('aria-label', playLabel);
      play.addEventListener('click', () => toggleProfileModalSong(profile.song_url, play));
      songActions.appendChild(play);
    }
    if (link) {
      const linkBtn = makeEl('button', 'profile-song-btn', '🔗');
      linkBtn.type = 'button';
      linkBtn.title = 'Open song link';
      linkBtn.setAttribute('aria-label', 'Open song link');
      linkBtn.addEventListener('click', () => openLink(link));
      songActions.appendChild(linkBtn);
    }
    songCard.append(songIcon, songMeta, songActions);
    songSection.appendChild(songCard);
  } else {
    songSection.appendChild(makeEl('div', 'profile-song-empty', 'No profile song set.'));
  }
  view.appendChild(songSection);

  // Everything else about the profile
  const aboutSection = makeEl('section', 'profile-section');
  aboutSection.appendChild(makeEl('h3', 'profile-section-title', 'About'));
  const bioText = profileText(profile.bio);
  const bio = makeEl('div', `profile-bio${bioText ? '' : ' muted'}`, bioText || 'No bio yet.');
  aboutSection.appendChild(bio);
  const facts = makeEl('div', 'profile-facts');
  const addFact = (label, value, wide = false) => {
    const fact = makeEl('div', `profile-fact${wide ? ' wide' : ''}`);
    fact.appendChild(makeEl('div', 'profile-fact-label', label));
    fact.appendChild(makeEl('div', 'profile-fact-value', value));
    facts.appendChild(fact);
  };
  addFact('Looking for', profileText(profile.looking_for) || 'Not set yet', true);
  addFact('Things you love', profileText(profile.things_you_love) || 'Not set yet', true);
  addFact('Dealbreakers', profileText(profile.dealbreakers) || 'None', true);
  addFact('Gender', profileText(profile.gender) || 'Not specified');
  addFact('Pronouns', profileText(profile.pronouns) || 'Not specified');
  addFact(
    'Anydcord mode',
    profile.anycord_mode
      ? 'On — open to cross-server matches'
      : 'Off — matches inside this server/hub',
    true
  );
  aboutSection.appendChild(facts);
  view.appendChild(aboutSection);

  view.appendChild(
    makeEl(
      'div',
      'profile-footnote',
      ownPreview
        ? `🔒 This is how @${handle} appears to other members. Discord identities stay hidden.`
        : `🔒 This is @${handle}’s SparkCord profile. Discord identities stay hidden.`
    )
  );
  body.appendChild(view);
}

async function openProfileModal(chatId, handle) {
  if (!chatId) return;
  stopProfileSong();
  stopProfileModalAudio();
  clearProfileCardUrl();
  state.profileModalSeq += 1;
  const seq = state.profileModalSeq;
  state.profileModalChatId = chatId;
  const modal = $('profile-modal');
  const body = $('profile-modal-body');
  if (!modal || !body) return;
  body.innerHTML = '';
  const loading = makeEl('div', 'profile-loading');
  loading.append(makeEl('div', 'spinner small'), makeEl('span', '', 'Loading profile…'));
  body.appendChild(loading);
  modal.classList.remove('hidden');
  try {
    const data = await apiJson(`/api/chats/${encodeURIComponent(chatId)}/profile`);
    if (seq !== state.profileModalSeq || state.profileModalChatId !== chatId) return;
    buildProfileModalContent(data.profile || {}, seq, handle, { chatId });
  } catch (err) {
    if (seq !== state.profileModalSeq) return;
    if (err.code === 'chat_unavailable' || err.status === 404) {
      closeProfileModal();
      showToast('That chat is no longer available.');
      loadChats({ silent: true });
      return;
    }
    if (err.code === 'age') {
      closeProfileModal();
      showScreen('age-gate');
      return;
    }
    if (err.code === 'no_profile') {
      closeProfileModal();
      showScreen('no-profile');
      return;
    }
    renderProfileModalError(
      err.message || 'Could not load that profile.',
      () => openProfileModal(chatId, handle)
    );
  }
}

function renderOwnProfile(profile, editMode = false, notice = '') {
  stopProfileModalAudio();
  clearProfileCardUrl();
  clearProfilePfpUrl();
  state.profileModalSeq += 1;
  const seq = state.profileModalSeq;
  state.profileModalChatId = null;
  state.ownProfileProfile = profile || {};
  const handle =
    profileText(profile && profile.handle) ||
    (state.me && state.me.profile ? profileText(state.me.profile.handle) : '');
  buildProfileModalContent(profile || {}, seq, handle, {
    ownPreview: true,
    editMode: Boolean(editMode),
    notice,
  });
}

async function openOwnProfileModal() {
  stopProfileSong();
  stopProfileModalAudio();
  clearProfileCardUrl();
  clearProfilePfpUrl();
  state.profileModalSeq += 1;
  const seq = state.profileModalSeq;
  state.profileModalChatId = null;
  state.ownProfileProfile = null;
  const modal = $('profile-modal');
  const body = $('profile-modal-body');
  if (!modal || !body) return;
  body.innerHTML = '';
  const loading = makeEl('div', 'profile-loading');
  loading.append(makeEl('div', 'spinner small'), makeEl('span', '', 'Loading your profile preview…'));
  body.appendChild(loading);
  modal.classList.remove('hidden');
  try {
    const data = await apiJson('/api/me/profile');
    if (seq !== state.profileModalSeq) return;
    renderOwnProfile(data.profile || {}, false);
  } catch (err) {
    if (seq !== state.profileModalSeq) return;
    if (err.code === 'age') {
      closeProfileModal();
      showScreen('age-gate');
      return;
    }
    if (err.code === 'no_profile') {
      closeProfileModal();
      showScreen('no-profile');
      return;
    }
    renderProfileModalError(
      err.message || 'Could not load your profile preview.',
      () => openOwnProfileModal()
    );
  }
}

function askDeleteChat(chatId, handle) {
  if (!chatId) return;
  state.pendingDeleteChatId = chatId;
  const label = handle ? `@${String(handle).replace(/^@+/, '')}` : 'this member';
  const desc = $('delete-chat-desc');
  if (desc) {
    desc.textContent = `This removes your match and the whole conversation with ${label} for both of you. This can’t be undone.`;
  }
  const modal = $('delete-chat-modal');
  if (modal) modal.classList.remove('hidden');
}

function cancelDeleteChat() {
  state.pendingDeleteChatId = null;
  closeModal('delete-chat-modal');
}

function finishDeletedChat(chatId) {
  cancelDeleteChat();
  if (state.profileModalChatId === chatId) closeProfileModal();
  state.chats = state.chats.filter((chat) => chat.chat_id !== chatId);
  if (state.activeChatId === chatId) {
    state.activeChatId = null;
    state.activeChatHandle = '';
    state.activeChatMessages = [];
    state.activeChatLastId = 0;
    const panel = $('chat-panel');
    if (panel) panel.classList.remove('thread-open');
    const box = $('chat-messages');
    if (box) box.innerHTML = '';
    showChatError('');
    updateChatComposerState();
  }
  if (state.chatPanelOpen) renderChatList();
  updateChatBadge();
  showToast('Chat deleted.');
}

async function confirmDeleteChat() {
  const chatId = state.pendingDeleteChatId;
  if (!chatId) {
    cancelDeleteChat();
    return;
  }
  const btn = $('delete-chat-confirm');
  const originalLabel = btn ? btn.textContent : 'Delete chat';
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Deleting…';
  }
  try {
    await apiJson(`/api/chats/${encodeURIComponent(chatId)}/delete`, {
      method: 'GET',
      json: {},
    });
    finishDeletedChat(chatId);
  } catch (err) {
    if (err.code === 'chat_unavailable' || err.status === 404) {
      finishDeletedChat(chatId);
    } else {
      cancelDeleteChat();
      showToast(err.message || 'Could not delete that chat.');
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = originalLabel;
    }
  }
}

/* ---------- SparkCord Live (WebRTC cam + WS/HTTP signaling) ---------- */
const live = {
  started: false,
  starting: false,
  ended: true,
  stopping: false,
  leaving: false,
  screenOpen: false,
  allowed: true,
  aiEnabled: true,
  policy: null,
  iceServers: [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  ],
  frameSampleSeconds: 4,
  transport: null,
  wsUnavailable: false,
  ws: null,
  clientId: null,
  pollController: null,
  pollToken: 0,
  stream: null,
  micAvailable: true,
  camAvailable: true,
  muted: false,
  camOff: false,
  pc: null,
  pendingIce: [],
  joined: false,
  connected: false,
  roomId: '',
  peerToken: '',
  peerName: '',
  handle: '',
  role: '',
  reportable: false,
  reportSnapshot: null,
  reportPending: false,
  reportTimer: null,
  frameTimer: null,
  frameKickTimer: null,
  frameBusy: false,
  sendChain: Promise.resolve(),
  uploadSeq: 0,
  reconnectAttempts: 0,
  reconnecting: false,
  reconnectTimer: null,
};

function liveSetText(id, text) {
  const el = $(id);
  if (el) el.textContent = text;
}

function showLiveConsentError(message) {
  const el = $('live-error');
  if (!el) return;
  if (!message) {
    el.textContent = '';
    el.classList.add('hidden');
    return;
  }
  el.textContent = message;
  el.classList.remove('hidden');
}

function updateLiveAiBadge() {
  const el = $('live-ai-badge');
  if (!el) return;
  el.textContent = live.aiEnabled ? '🛡️ AI safety on' : '🛡️ AI safety off';
}

function setLiveOverlay(opts) {
  const ov = $('live-overlay');
  if (!ov) return;
  const show = !!(opts && opts.show);
  ov.classList.toggle('hidden', !show);
  if (!show) return;
  const spinner = opts.spinner !== false;
  const sp = $('live-overlay-spinner');
  if (sp) sp.classList.toggle('hidden', !spinner);
  liveSetText('live-overlay-title', opts.title || '');
  liveSetText('live-overlay-text', opts.text || '');
}

function setLiveStatus(text, connected = false) {
  liveSetText('live-status', text || '');
  const dot = document.querySelector('.live-status-dot');
  if (dot) dot.classList.toggle('connected', !!connected);
}

function clearLiveChat() {
  const log = $('live-chat-log');
  if (log) log.textContent = '';
}

function appendLiveChat(kind, text, tsSeconds) {
  const log = $('live-chat-log');
  if (!log) return;
  const row = makeEl('div', `live-msg ${kind || 'stranger'}`);
  if (kind !== 'system') {
    const who = kind === 'self'
      ? 'You'
      : (live.peerName ? `@${String(live.peerName).replace(/^@+/, '')}` : 'Stranger');
    const when = formatChatTime(tsSeconds ? new Date(Number(tsSeconds) * 1000) : new Date());
    row.appendChild(makeEl('div', 'live-msg-meta', when ? `${who} · ${when}` : who));
  }
  row.appendChild(makeEl('div', 'live-msg-bubble', String(text || '')));
  log.appendChild(row);
  while (log.children.length > 100) log.removeChild(log.firstElementChild);
  log.scrollTop = log.scrollHeight;
}

function updateLiveMediaButtons() {
  const active = live.started && !live.ended;
  const mute = $('live-mute');
  if (mute) {
    const hasAudio = !!(live.stream && live.stream.getAudioTracks().length);
    mute.textContent = live.muted ? '🔇' : '🎤';
    mute.classList.toggle('is-off', !!live.muted);
    mute.title = live.muted ? 'Unmute microphone' : 'Mute microphone';
    mute.setAttribute('aria-label', mute.title);
    mute.setAttribute('aria-pressed', String(!live.muted));
    mute.disabled = !(active && hasAudio);
  }
  const cam = $('live-cam');
  if (cam) {
    const hasVideo = !!(live.stream && live.stream.getVideoTracks().length);
    cam.textContent = live.camOff ? '🚫' : '📷';
    cam.classList.toggle('is-off', !!live.camOff);
    cam.title = live.camOff ? 'Turn camera on' : 'Turn camera off';
    cam.setAttribute('aria-label', cam.title);
    cam.setAttribute('aria-pressed', String(!live.camOff));
    cam.disabled = !(active && hasVideo);
  }
}

function updateLiveControls() {
  const active = live.started && !live.ended;
  const next = $('live-next');
  if (next) next.disabled = !(active && live.joined);
  const report = $('live-report');
  if (report) report.disabled = !(active && live.reportable && !!live.peerToken);
  const canChat = active && live.connected && !!live.roomId && live.joined;
  const input = $('live-chat-input');
  const send = $('live-chat-send');
  if (input) input.disabled = !canChat;
  if (send) send.disabled = !canChat;
  updateLiveMediaButtons();
}

function updateLiveStartButton() {
  const btn = $('live-start');
  const cb = $('live-consent-check');
  if (!btn) return;
  if (live.starting) {
    btn.disabled = true;
    btn.textContent = 'Starting camera…';
    return;
  }
  btn.textContent = '🎥 Turn on camera & find someone';
  btn.disabled = !(cb && cb.checked) || live.allowed === false || live.started;
}

function renderLivePolicy(policy) {
  const body = $('live-policy-body');
  if (!body) return;
  body.textContent = '';
  if (!policy || typeof policy !== 'object') {
    body.appendChild(makeEl('p', 'muted small', 'Loading policy…'));
    return;
  }
  body.appendChild(makeEl(
    'p',
    'muted small',
    'SparkCord Live is an 18+ peer-to-peer video chat inside the Discord Activity. Video and live chat are relayed in memory and are not recorded by SparkCord. Sampled frames are checked by automated moderation; unflagged frames are discarded immediately.'
  ));
  const rd = policy.retention_days || {};
  body.appendChild(makeEl('h3', 'live-policy-h', 'Evidence retention schedule'));
  const grid = makeEl('div', 'live-policy-grid');
  const rows = [
    ['Report metadata', rd.report_metadata],
    ['Report snapshot + chat excerpt', rd.standard_evidence],
    ['AI-flagged frame evidence', rd.ai_evidence],
    ['Suspected underage/sexual quarantine', rd.quarantine],
    ['Closed ban records after expiry', rd.ban_after_expiry],
    ['Identity hashes (device/IP/UA)', rd.identity_records],
  ];
  for (const [label, days] of rows) {
    if (days === undefined || days === null) continue;
    const row = makeEl('div', 'live-policy-row');
    row.appendChild(makeEl('span', 'live-policy-label', label));
    row.appendChild(makeEl('span', 'live-policy-value', `${days} days`));
    grid.appendChild(row);
  }
  body.appendChild(grid);
  const principles = Array.isArray(policy.principles) ? policy.principles : [];
  if (principles.length) {
    body.appendChild(makeEl('h3', 'live-policy-h', 'How moderation works'));
    const list = makeEl('ul', 'live-policy-list');
    for (const line of principles) list.appendChild(makeEl('li', null, String(line)));
    body.appendChild(list);
  }
  if (policy.frame_sample_seconds) {
    body.appendChild(makeEl(
      'p',
      'fine-print',
      `Frames are sampled about every ${policy.frame_sample_seconds} seconds while you are in a live match.`
    ));
  }
}

async function loadLivePolicy() {
  try {
    const data = await apiJson('/api/live/policy');
    live.policy = data;
    if (typeof data.ai_enabled === 'boolean') live.aiEnabled = data.ai_enabled;
    updateLiveAiBadge();
    return data;
  } catch (err) {
    return live.policy;
  }
}

function openLivePolicyModal() {
  const modal = $('live-policy-modal');
  if (!modal) return;
  modal.classList.remove('hidden');
  renderLivePolicy(live.policy);
  loadLivePolicy().then((data) => {
    if (data) renderLivePolicy(data);
  });
}

function showLiveBanModal(info) {
  const modal = $('live-ban-modal');
  if (!modal) return;
  const data = info && typeof info === 'object' ? info : {};
  liveSetText('live-ban-title', data.title || 'Access restricted');
  liveSetText(
    'live-ban-message',
    data.message || data.error || 'SparkCord Live is unavailable for this account.'
  );
  const parts = [];
  if (data.reason) parts.push(`Reason: ${data.reason}`);
  if (data.category) parts.push(`Category: ${data.category}`);
  if (data.expires_at) parts.push(`Restriction ends: ${data.expires_at}`);
  else if (data.reason || data.category) parts.push('Duration: permanent');
  if (data.ban_id) parts.push(`Ref: ${data.ban_id}`);
  liveSetText('live-ban-meta', parts.join(' · '));
  modal.classList.remove('hidden');
}

function extractLiveBanInfo(err) {
  if (!err) return null;
  const data = err.data && typeof err.data === 'object' ? err.data : {};
  const ban = data.ban && typeof data.ban === 'object'
    ? data.ban
    : (err.ban && typeof err.ban === 'object' ? err.ban : {});
  const code = String(data.code || err.code || ban.code || '');
  const isBan = code === 'banned'
    || code === 'evasion_detected'
    || code === 'restricted_network'
    || data.type === 'banned'
    || !!err.ban;
  if (!isBan) return null;
  const merged = Object.assign({}, data, ban);
  merged.message = (err && err.message) || data.message || data.error || ban.message || 'Access is restricted.';
  merged.code = code || ban.code || 'banned';
  merged.scope = String(ban.scope || data.scope || (ban ? 'activity' : 'live'));
  return merged;
}

function handleLiveConnectError(err) {
  const info = extractLiveBanInfo(err);
  if (!info) return false;
  if (info.scope === 'activity') showBannedScreen(info.message, info);
  else showLiveBanModal(info);
  return true;
}

async function refreshLiveStatus() {
  try {
    const data = await apiJson('/api/live/status');
    if (data.policy) live.policy = data.policy;
    if (typeof data.ai_enabled === 'boolean') live.aiEnabled = data.ai_enabled;
    if (Array.isArray(data.ice_servers) && data.ice_servers.length) live.iceServers = data.ice_servers;
    if (data.policy && data.policy.frame_sample_seconds) {
      live.frameSampleSeconds = Number(data.policy.frame_sample_seconds) || live.frameSampleSeconds;
    }
    updateLiveAiBadge();
    live.allowed = data.allowed !== false;
    if (!live.allowed) {
      const ban = data.ban && typeof data.ban === 'object' ? data.ban : {};
      const info = Object.assign({}, ban, {
        message: data.error || ban.message || 'SparkCord Live is unavailable for this account.',
      });
      if (info.scope === 'activity') {
        hideLiveScreen();
        showBannedScreen(info.message, info);
      } else {
        showLiveBanModal(info);
      }
      updateLiveStartButton();
      return false;
    }
    updateLiveStartButton();
    return true;
  } catch (err) {
    const info = extractLiveBanInfo(err);
    if (info) {
      if (info.scope === 'activity') {
        hideLiveScreen();
        showBannedScreen(info.message, info);
      } else {
        showLiveBanModal(info);
      }
      return false;
    }
    showLiveConsentError(err.message || 'Could not check SparkCord Live status. Try again.');
    return false;
  }
}

function hideLiveScreen() {
  const screen = $('live-screen');
  if (screen) screen.classList.add('hidden');
  live.screenOpen = false;
}

async function openLiveScreen() {
  const screen = $('live-screen');
  if (!screen) return;
  stopProfileSong();
  live.screenOpen = true;
  screen.classList.remove('hidden');
  if (live.started) {
    $('live-consent')?.classList.add('hidden');
    $('live-stage')?.classList.remove('hidden');
    return;
  }
  $('live-consent')?.classList.remove('hidden');
  $('live-stage')?.classList.add('hidden');
  showLiveConsentError('');
  showLiveExternalStatus('');
  showLiveExternalOption(isEmbeddedActivity() && !state.standaloneLive);
  $('live-ban-modal')?.classList.add('hidden');
  live.allowed = true;
  updateLiveStartButton();
  updateLiveAiBadge();
  await refreshLiveStatus();
  updateLiveStartButton();
}

function isEmbeddedActivity() {
  try {
    return window.self !== window.top;
  } catch (err) {
    return true;
  }
}

function showLiveExternalOption(show) {
  const btn = $('live-external-btn');
  if (!btn) return;
  btn.classList.toggle('hidden', !show);
  const back = $('live-back');
  if (back) back.classList.toggle('hidden', !!state.standaloneLive);
}

function showLiveExternalStatus(message) {
  const el = $('live-external-status');
  if (!el) return;
  if (!message) {
    el.textContent = '';
    el.classList.add('hidden');
    return;
  }
  el.textContent = message;
  el.classList.remove('hidden');
}

function liveMediaErrorMessage(err) {
  const name = (err && err.name) || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    if (isEmbeddedActivity() && !state.standaloneLive) {
      return 'Discord blocks camera and microphone access inside Activity windows. Tap “Open camera in browser tab” below to continue securely in your browser with the same SparkCord account.';
    }
    return 'Camera and microphone permission was blocked. Allow camera/mic access in your browser’s site settings for this page and try again.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No camera was found. Connect a camera, then try again.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Your camera is busy in another app or blocked by your browser. Close other camera apps and try again.';
  }
  if (name === 'NotSupportedError') {
    if (isEmbeddedActivity() && !state.standaloneLive) {
      return 'Camera access is not available inside Discord Activity windows. Tap “Open camera in browser tab” below to continue securely in your browser.';
    }
    return (err && err.message) || 'Camera access is not supported in this window.';
  }
  return `Could not start your camera: ${(err && err.message) || 'unknown error'}`;
}

async function openLiveInBrowser() {
  const consent = $('live-consent-check');
  if (!consent || !consent.checked) {
    showLiveConsentError('Confirm you’re 18 or older and agree to the Live safety rules first.');
    return;
  }
  const btn = $('live-external-btn');
  const originalLabel = btn ? btn.textContent : '🎥 Open camera in browser tab';
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Preparing browser tab…';
  }
  showLiveExternalStatus('');
  showLiveConsentError('');
  try {
    if (!state.token) await establishSession();
    const data = await apiJson('/api/live/handoff', {
      method: 'GET',
      json: { fingerprint: getDeviceFingerprint() },
      timeoutMs: 15000,
    });
    let liveUrl = data.hosted_url;
    if (!liveUrl) {
      const url = new URL('/standalone.html', 'https://chaosenginee.github.io');
      url.searchParams.set('handoff', data.code);
      url.searchParams.set('consent', '1');
      liveUrl = url.toString();
    }
    const opened = await openLink(liveUrl);
    if (!opened) {
      showLiveConsentError('Could not open a browser tab. Allow popups for this Activity or tap the button again.');
      return;
    }
    showLiveExternalStatus(
      'Opened SparkCord Live in your browser. Switch to the new tab to turn on your camera and match — you can leave this Activity open.'
    );
  } catch (err) {
    if (handleLiveConnectError(err)) return;
    showLiveConsentError(err.message || 'Could not prepare the browser Live tab — try again.');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = originalLabel || '🎥 Open camera in browser tab';
    }
  }
}

async function acquireLiveMedia() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    const err = new Error('Camera access is not available in this embedded Activity window.');
    err.name = 'NotSupportedError';
    throw err;
  }
  const attempts = [
    { video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' }, audio: true },
    { video: true, audio: true },
    { video: true, audio: false },
  ];
  let lastErr = null;
  for (const constraints of attempts) {
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (err) {
      lastErr = err;
      const name = (err && err.name) || '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') break;
    }
  }
  throw lastErr || new Error('No camera available.');
}

function attachLiveLocalStream() {
  const video = $('live-local');
  if (!video) return;
  video.srcObject = live.stream || null;
  video.muted = true;
  if (live.stream) {
    const p = video.play();
    if (p && p.catch) p.catch(() => {});
  }
}

async function startSparkLive() {
  if (live.starting || live.started) return;
  const consent = $('live-consent-check');
  if (!consent || !consent.checked) {
    showLiveConsentError('Confirm you’re 18 or older and agree to the Live safety rules first.');
    return;
  }
  if (!state.me || !state.me.age_verified) {
    showLiveConsentError('Confirm you’re 18 or older before using SparkCord Live.');
    return;
  }
  if (!state.me.has_profile) {
    showLiveConsentError('Build your SparkCord profile first before using SparkCord Live.');
    return;
  }
  live.starting = true;
  live.reconnectAttempts = 0;
  live.reconnecting = false;
  live.wsUnavailable = false;
  showLiveConsentError('');
  updateLiveStartButton();
  try {
    if (!state.token) await establishSession();
  } catch (err) {
    live.starting = false;
    if (!handleLiveConnectError(err)) {
      showLiveConsentError(err.message || 'Your SparkCord session expired — reopen the Activity.');
    }
    updateLiveStartButton();
    return;
  }
  const allowed = await refreshLiveStatus();
  if (!allowed) {
    live.starting = false;
    updateLiveStartButton();
    return;
  }
  let stream = null;
  try {
    stream = await acquireLiveMedia();
  } catch (err) {
    live.starting = false;
    if (isEmbeddedActivity() && !state.standaloneLive) showLiveExternalOption(true);
    showLiveConsentError(liveMediaErrorMessage(err));
    updateLiveStartButton();
    return;
  }
  const hasVideo = stream.getVideoTracks().length > 0;
  if (!hasVideo) {
    for (const track of stream.getTracks()) {
      try { track.stop(); } catch (_) { /* noop */ }
    }
    live.starting = false;
    showLiveConsentError('No camera video track is available. Connect a camera and try again.');
    updateLiveStartButton();
    return;
  }
  live.stream = stream;
  live.micAvailable = stream.getAudioTracks().length > 0;
  live.camAvailable = hasVideo;
  live.muted = false;
  live.camOff = false;
  live.joined = false;
  live.connected = false;
  live.roomId = '';
  live.peerToken = '';
  live.peerName = '';
  live.reportable = false;
  live.reportSnapshot = null;
  live.pendingIce = [];
  live.ended = false;
  live.stopping = false;
  live.leaving = false;
  attachLiveLocalStream();
  clearLiveChat();
  $('live-consent')?.classList.add('hidden');
  $('live-stage')?.classList.remove('hidden');
  const badge = $('live-peer-name');
  if (badge) badge.textContent = 'Stranger';
  setLiveOverlay({
    show: true,
    spinner: true,
    title: 'Connecting to Live…',
    text: 'Setting up a private peer-to-peer connection.',
  });
  setLiveStatus('Connecting…', false);
  live.started = true;
  live.starting = false;
  updateLiveControls();
  updateLiveStartButton();
  try {
    await connectLiveTransport();
  } catch (err) {
    const info = extractLiveBanInfo(err);
    if (info) {
      await stopLive({ toDeck: true, sendLeave: false });
      if (info.scope === 'activity') showBannedScreen(info.message, info);
      else showLiveBanModal(info);
    } else {
      await stopLive({ toDeck: false, sendLeave: false });
      showLiveConsentError(err.message || 'Could not start SparkCord Live.');
    }
  }
}

function closeLiveTransport() {
  live.pollToken += 1;
  if (live.pollController) {
    try { live.pollController.abort(); } catch (_) { /* noop */ }
    live.pollController = null;
  }
  const ws = live.ws;
  live.ws = null;
  if (ws) {
    try {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close();
    } catch (_) { /* noop */ }
  }
  live.transport = null;
  live.clientId = null;
}

function onLiveWsMessage(event) {
  let data = null;
  try {
    data = JSON.parse(event.data);
  } catch (err) {
    return;
  }
  if (data && typeof data === 'object') handleLiveEvent(data);
}

function connectLiveWs() {
  return new Promise((resolve, reject) => {
    if (!state.token) {
      reject(new Error('Your SparkCord session expired — reopen the Activity.'));
      return;
    }
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/api/live/ws?token=${encodeURIComponent(state.token)}`;
    let ws = null;
    try {
      ws = new WebSocket(url);
    } catch (err) {
      reject(err);
      return;
    }
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { ws.close(); } catch (_) { /* noop */ }
      reject(new Error('Live WebSocket timed out.'));
    }, 4500);
    ws.onopen = () => {
      if (settled) {
        try { ws.close(); } catch (_) { /* noop */ }
        return;
      }
      settled = true;
      clearTimeout(timer);
      live.ws = ws;
      live.transport = 'ws';
      ws.onmessage = onLiveWsMessage;
      ws.onerror = () => {};
      ws.onclose = (ev) => {
        if (live.ws !== ws) return;
        live.ws = null;
        if (live.transport === 'ws') live.transport = null;
        if (
          live.started && !live.ended && !live.stopping && !live.leaving
          && ev.code !== 4000 && ev.code !== 4001 && ev.code !== 4003
        ) {
          scheduleLiveReconnect('Live connection lost — reconnecting…');
        }
      };
      resolve(ws);
    };
    ws.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch (_) { /* noop */ }
      reject(new Error('Live WebSocket unavailable.'));
    };
    ws.onclose = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error('Live WebSocket unavailable.'));
    };
  });
}

async function connectLiveTransport() {
  closeLiveTransport();
  live.joined = false;
  let wsReady = false;
  if (!live.wsUnavailable) {
    try {
      await connectLiveWs();
      wsReady = true;
    } catch (err) {
      live.wsUnavailable = true;
    }
  }
  if (wsReady) {
    await liveSend({ type: 'join', fingerprint: getDeviceFingerprint() });
    return;
  }
  const data = await apiJson('/api/live/http/connect', {
    method: 'GET',
    json: { fingerprint: getDeviceFingerprint() },
    timeoutMs: 15000,
  });
  if (!data || !data.ok) {
    const err = new Error((data && (data.error || data.message)) || 'Could not connect to SparkCord Live.');
    err.code = data && data.code;
    err.data = data;
    throw err;
  }
  live.transport = 'http';
  live.clientId = data.client_id;
  if (data.handle) live.handle = data.handle;
  const events = Array.isArray(data.events) ? data.events : [];
  for (const ev of events) handleLiveEvent(ev);
  if (!data.closed) startHttpPollLoop(data.client_id);
}

function startHttpPollLoop(clientId) {
  live.pollToken += 1;
  const pollToken = live.pollToken;
  if (live.pollController) {
    try { live.pollController.abort(); } catch (_) { /* noop */ }
    live.pollController = null;
  }
  let consecutiveErrors = 0;
  const loop = async () => {
    while (
      live.started && !live.ended && !live.stopping && !live.leaving
      && live.transport === 'http' && live.clientId === clientId && live.pollToken === pollToken
    ) {
      const controller = new AbortController();
      live.pollController = controller;
      let data = null;
      try {
        data = await apiJson('/api/live/http/poll', {
          method: 'GET',
          json: { client_id: clientId },
          timeoutMs: 20000,
          signal: controller.signal,
        });
      } catch (err) {
        if (live.pollToken !== pollToken || live.ended || live.stopping || live.leaving) break;
        if (err && err.name === 'AbortError') break;
        const banInfo = extractLiveBanInfo(err);
        if (banInfo) {
          await stopLive({ toDeck: true, sendLeave: false });
          if (banInfo.scope === 'activity') showBannedScreen(banInfo.message, banInfo);
          else showLiveBanModal(banInfo);
          break;
        }
        if (err && err.status === 404) {
          scheduleLiveReconnect('Live connection expired — reconnecting…');
          break;
        }
        consecutiveErrors += 1;
        if (consecutiveErrors >= 4) {
          scheduleLiveReconnect('Live connection lost — reconnecting…');
          break;
        }
        await wait(Math.min(2000, 500 * consecutiveErrors));
        continue;
      }
      if (live.pollToken !== pollToken || live.ended || live.stopping || live.leaving) break;
      if (live.transport !== 'http' || live.clientId !== clientId) break;
      live.pollController = null;
      consecutiveErrors = 0;
      const events = Array.isArray(data.events) ? data.events : [];
      for (const ev of events) {
        if (live.ended || live.stopping || live.leaving || live.pollToken !== pollToken) break;
        handleLiveEvent(ev);
      }
      if (data.closed) {
        if (live.started && !live.ended && !live.stopping && !live.leaving) {
          scheduleLiveReconnect('Live connection closed — reconnecting…');
        }
        break;
      }
    }
  };
  loop().catch((err) => {
    console.warn('SparkCord Live poll loop stopped:', err);
  });
}

async function httpSendNow(message) {
  if (!live.clientId || live.transport !== 'http') throw new Error('Live connection is not ready.');
  const raw = JSON.stringify(message);
  if (raw.length <= 2800) {
    await apiJson('/api/live/http/send', {
      method: 'GET',
      json: Object.assign({}, message, { client_id: live.clientId }),
      timeoutMs: 15000,
    });
    return;
  }
  const chunkSize = 3000;
  const parts = [];
  let idx = 0;
  while (idx < raw.length) {
    let end = Math.min(raw.length, idx + chunkSize);
    if (end < raw.length) {
      const code = raw.charCodeAt(end - 1);
      if (code >= 0xd800 && code <= 0xdbff) end -= 1;
    }
    if (end <= idx) end = Math.min(raw.length, idx + 1);
    parts.push(raw.slice(idx, end));
    idx = end;
  }
  live.uploadSeq += 1;
  const uploadId = `u${live.uploadSeq}-${Date.now().toString(36)}`;
  for (let seq = 0; seq < parts.length; seq += 1) {
    if (live.ended || live.stopping || live.leaving || live.transport !== 'http' || !live.clientId) {
      throw new Error('Live connection closed.');
    }
    await apiJson('/api/live/http/send', {
      method: 'GET',
      json: {
        client_id: live.clientId,
        upload_id: uploadId,
        seq,
        total: parts.length,
        chunk: parts[seq],
      },
      timeoutMs: 15000,
    });
  }
}

function liveSend(message) {
  const task = async () => {
    if (!live.started || live.ended || live.stopping || live.leaving) {
      throw new Error('Live session is not active.');
    }
    if (live.transport === 'ws') {
      const ws = live.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) throw new Error('Live connection is not ready.');
      ws.send(JSON.stringify(message));
      return;
    }
    if (live.transport === 'http') {
      await httpSendNow(message);
      return;
    }
    throw new Error('Live connection is not ready.');
  };
  const p = live.sendChain.then(task);
  live.sendChain = p.catch(() => {});
  return p;
}

function renderVideoFrame(video, maxWidth, quality) {
  if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;
  try {
    const scale = Math.min(1, maxWidth / video.videoWidth);
    const w = Math.max(1, Math.round(video.videoWidth * scale));
    const h = Math.max(1, Math.round(video.videoHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', quality);
  } catch (err) {
    return null;
  }
}

function captureRemoteSnapshot() {
  if (!live.connected) return null;
  return renderVideoFrame($('live-remote'), 440, 0.66);
}

function stopFrameSampling() {
  if (live.frameTimer) {
    clearInterval(live.frameTimer);
    live.frameTimer = null;
  }
  if (live.frameKickTimer) {
    clearTimeout(live.frameKickTimer);
    live.frameKickTimer = null;
  }
  live.frameBusy = false;
}

async function sendSampledLocalFrame() {
  if (!live.started || live.ended || live.stopping || !live.roomId || !live.connected) return;
  if (live.frameBusy || live.camOff) return;
  const data = renderVideoFrame($('live-local'), 320, 0.62);
  if (!data || data.length > 360000) return;
  live.frameBusy = true;
  try {
    await liveSend({ type: 'frame', data });
  } catch (err) {
    /* transient send failure is ignored; next sample retries */
  } finally {
    setTimeout(() => { live.frameBusy = false; }, 1200);
  }
}

function startFrameSampling() {
  stopFrameSampling();
  const intervalMs = Math.max(2000, (Number(live.frameSampleSeconds) || 4) * 1000);
  live.frameKickTimer = setTimeout(() => { sendSampledLocalFrame(); }, 1200);
  live.frameTimer = setInterval(() => { sendSampledLocalFrame(); }, intervalMs);
}

function closePeerConnection() {
  live.pendingIce = [];
  const pc = live.pc;
  live.pc = null;
  if (pc) {
    pc.onicecandidate = null;
    pc.ontrack = null;
    pc.onconnectionstatechange = null;
    pc.oniceconnectionstatechange = null;
    try { pc.close(); } catch (_) { /* noop */ }
  }
  const remote = $('live-remote');
  if (remote) {
    try { remote.pause(); } catch (_) { /* noop */ }
    remote.srcObject = null;
  }
  $('live-remote-placeholder')?.classList.remove('hidden');
}

function createPeerConnection() {
  const oldPc = live.pc;
  if (oldPc) {
    oldPc.onicecandidate = null;
    oldPc.ontrack = null;
    oldPc.onconnectionstatechange = null;
    try { oldPc.close(); } catch (_) { /* noop */ }
  }
  const servers = Array.isArray(live.iceServers) && live.iceServers.length
    ? live.iceServers
    : [{ urls: ['stun:stun.l.google.com:19302'] }];
  const pc = new RTCPeerConnection({ iceServers: servers });
  live.pc = pc;
  if (live.stream) {
    for (const track of live.stream.getTracks()) {
      try { pc.addTrack(track, live.stream); } catch (_) { /* noop */ }
    }
  }
  pc.onicecandidate = (event) => {
    if (live.pc !== pc || !event.candidate) return;
    liveSend({
      type: 'signal',
      data: { type: 'ice', candidate: event.candidate.toJSON() },
    }).catch(() => {});
  };
  pc.ontrack = (event) => {
    if (live.pc !== pc) return;
    const remote = $('live-remote');
    if (!remote) return;
    let stream = event.streams && event.streams[0];
    if (!stream) {
      if (!remote.srcObject) remote.srcObject = new MediaStream();
      stream = remote.srcObject;
      try { stream.addTrack(event.track); } catch (_) { /* noop */ }
    } else {
      remote.srcObject = stream;
    }
    const playPromise = remote.play();
    if (playPromise && playPromise.catch) playPromise.catch(() => {});
    $('live-remote-placeholder')?.classList.add('hidden');
    if (live.connected) {
      setLiveOverlay({ show: false });
      setLiveStatus(`Connected with @${String(live.peerName || 'Stranger').replace(/^@+/, '')}`, true);
    }
  };
  pc.onconnectionstatechange = () => {
    if (live.pc !== pc) return;
    const state = pc.connectionState;
    if (state === 'connected') {
      if (live.connected) {
        setLiveOverlay({ show: false });
        setLiveStatus(`Connected with @${String(live.peerName || 'Stranger').replace(/^@+/, '')}`, true);
      }
    } else if (state === 'failed' && live.connected) {
      setLiveOverlay({
        show: true,
        spinner: false,
        title: 'Video connection failed',
        text: 'Tap ⏭ to meet someone new.',
      });
      setLiveStatus('Video connection failed — tap Next', false);
    } else if (state === 'disconnected' && live.connected) {
      setLiveStatus('Video connection interrupted…', false);
    }
  };
  return pc;
}

async function flushPendingIce(pc) {
  if (!pc || live.pc !== pc) return;
  const pending = live.pendingIce.slice();
  live.pendingIce = [];
  for (const ice of pending) {
    try { await pc.addIceCandidate(ice); } catch (_) { /* noop */ }
  }
}

async function handlePeerSignal(signal) {
  if (!signal || typeof signal !== 'object' || !live.roomId || live.ended) return;
  try {
    if (signal.type === 'offer') {
      if (!signal.sdp) return;
      const pc = createPeerConnection();
      await pc.setRemoteDescription({ type: 'offer', sdp: String(signal.sdp) });
      await flushPendingIce(pc);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (live.pc !== pc) return;
      await liveSend({
        type: 'signal',
        data: { type: 'answer', sdp: pc.localDescription.sdp },
      });
    } else if (signal.type === 'answer') {
      const pc = live.pc;
      if (!pc || !signal.sdp) return;
      if (pc.signalingState !== 'have-local-offer') return;
      await pc.setRemoteDescription({ type: 'answer', sdp: String(signal.sdp) });
      await flushPendingIce(pc);
    } else if (signal.type === 'ice') {
      const raw = signal.candidate;
      if (!raw) return;
      let ice = null;
      try {
        ice = raw instanceof RTCIceCandidate ? raw : new RTCIceCandidate(raw);
      } catch (_) {
        return;
      }
      const pc = live.pc;
      if (pc && pc.remoteDescription && pc.remoteDescription.type) {
        try { await pc.addIceCandidate(ice); } catch (_) { /* noop */ }
      } else {
        live.pendingIce.push(ice);
        if (live.pendingIce.length > 80) live.pendingIce.shift();
      }
    }
  } catch (err) {
    console.warn('SparkCord Live signal handling failed:', err);
  }
}

async function makeLiveOffer() {
  const pc = live.pc;
  if (!pc) return;
  try {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    if (live.pc !== pc || !live.roomId || !live.connected) return;
    await liveSend({
      type: 'signal',
      data: { type: 'offer', sdp: pc.localDescription.sdp },
    });
  } catch (err) {
    console.warn('SparkCord Live offer failed:', err);
    if (live.connected) {
      setLiveStatus('Could not start video — tap Next to try someone new.', false);
    }
  }
}

function resetLivePeerFields() {
  live.connected = false;
  live.roomId = '';
  live.peerToken = '';
  live.peerName = '';
  live.role = '';
  live.reportable = false;
  live.reportSnapshot = null;
  const badge = $('live-peer-name');
  if (badge) badge.textContent = 'Stranger';
}

function handleLiveSearching() {
  resetLivePeerFields();
  closePeerConnection();
  stopFrameSampling();
  setLiveOverlay({
    show: true,
    spinner: true,
    title: 'Looking for someone…',
    text: 'Keep this window open. You’ll connect as soon as someone else is waiting.',
  });
  setLiveStatus('Searching for a stranger…', false);
  updateLiveControls();
}

function handleLiveMatched(ev) {
  closePeerConnection();
  live.pendingIce = [];
  live.connected = true;
  live.roomId = String(ev.room_id || '');
  live.peerToken = String(ev.peer_token || '');
  live.peerName = String(ev.peer_name || 'Stranger');
  live.role = String(ev.role || 'answer');
  live.reportable = true;
  live.reportSnapshot = null;
  const cleanName = live.peerName.replace(/^@+/, '');
  const badge = $('live-peer-name');
  if (badge) badge.textContent = `@${cleanName}`;
  clearLiveChat();
  appendLiveChat('system', `You matched with @${cleanName}`);
  setLiveOverlay({
    show: true,
    spinner: true,
    title: 'Connecting video…',
    text: 'Starting a private peer-to-peer video connection.',
  });
  setLiveStatus(`Matched with @${cleanName}`, false);
  updateLiveControls();
  startFrameSampling();
  if (live.role === 'offer') {
    createPeerConnection();
    makeLiveOffer();
  }
}

function handleLivePeerLeft(reason) {
  live.connected = false;
  closePeerConnection();
  stopFrameSampling();
  const title = reason === 'moderation'
    ? 'Session ended by moderation'
    : (reason === 'skipped' ? 'Stranger moved on' : 'Stranger left');
  setLiveOverlay({
    show: true,
    spinner: false,
    title,
    text: 'Tap ⏭ to meet someone new. You can still report this session if needed.',
  });
  setLiveStatus('Not connected — tap Next', false);
  updateLiveControls();
}

function skipLiveStranger() {
  if (!live.started || live.ended || live.stopping || !live.joined) return;
  resetLivePeerFields();
  closePeerConnection();
  stopFrameSampling();
  setLiveOverlay({
    show: true,
    spinner: true,
    title: 'Looking for someone…',
    text: 'Skipping to the next available stranger.',
  });
  setLiveStatus('Finding someone new…', false);
  updateLiveControls();
  liveSend({ type: 'next' }).catch((err) => {
    if (!live.ended) showToast(err.message || 'Could not skip right now — try again.');
  });
}

function handleLiveServerError(ev) {
  const code = String((ev && ev.code) || '');
  const message = (ev && ev.message) || 'SparkCord Live hit a snag.';
  if (code === 'rate_limited') {
    showToast(message, 3600);
    return;
  }
  if (code === 'not_joined') {
    liveSend({ type: 'ping' }).catch(() => {});
    return;
  }
  if (code === 'unauthorized') {
    apiJson('/api/me')
      .then(() => scheduleLiveReconnect('Reconnecting to Live…'))
      .catch((err) => {
        const info = extractLiveBanInfo(err);
        if (info) {
          stopLive({ toDeck: true, sendLeave: false }).then(() => {
            if (info.scope === 'activity') showBannedScreen(info.message, info);
            else showLiveBanModal(info);
          });
        } else {
          scheduleLiveReconnect('Reconnecting to Live…');
        }
      });
    return;
  }
  if (code === 'age' || code === 'no_profile') {
    stopLive({ toDeck: false, sendLeave: false }).then(() => showLiveConsentError(message));
    return;
  }
  showToast(message);
}

async function handleLiveBannedEvent(ev) {
  const scope = String(ev.scope || 'live');
  const info = Object.assign({}, ev, {
    message: ev.message || 'Access to SparkCord Live is restricted.',
    scope,
  });
  if (live.stopping || (live.ended && !live.started)) {
    if (scope === 'activity') showBannedScreen(info.message, info);
    else showLiveBanModal(info);
    return;
  }
  await stopLive({ toDeck: true, sendLeave: false });
  if (scope === 'activity') showBannedScreen(info.message, info);
  else showLiveBanModal(info);
}

async function handleLiveReplacedEvent(ev) {
  if (live.stopping || (live.ended && !live.started)) return;
  await stopLive({ toDeck: true, sendLeave: false });
  showLiveBanModal({
    title: 'Live opened elsewhere',
    message: (ev && ev.message) || 'SparkCord Live opened in another window.',
  });
}

function scheduleLiveReconnect(reason) {
  if (!live.started || live.ended || live.stopping || live.leaving || live.reconnecting) return;
  if (live.reconnectAttempts >= 3) {
    stopLive({ toDeck: false, sendLeave: false }).then(() => {
      showLiveConsentError('Lost connection to SparkCord Live. Check your connection and try again.');
    });
    return;
  }
  live.reconnectAttempts += 1;
  live.reconnecting = true;
  live.connected = false;
  live.joined = false;
  closePeerConnection();
  stopFrameSampling();
  resetLivePeerFields();
  setLiveOverlay({
    show: true,
    spinner: true,
    title: 'Reconnecting…',
    text: reason || 'Restoring your live connection.',
  });
  setLiveStatus('Reconnecting…', false);
  updateLiveControls();
  closeLiveTransport();
  const attempt = live.reconnectAttempts;
  if (live.reconnectTimer) clearTimeout(live.reconnectTimer);
  live.reconnectTimer = setTimeout(async () => {
    live.reconnectTimer = null;
    if (!live.started || live.ended || live.stopping || live.leaving) {
      live.reconnecting = false;
      return;
    }
    try {
      await connectLiveTransport();
    } catch (err) {
      const info = extractLiveBanInfo(err);
      if (info) {
        await stopLive({ toDeck: true, sendLeave: false });
        if (info.scope === 'activity') showBannedScreen(info.message, info);
        else showLiveBanModal(info);
        return;
      }
      live.reconnecting = false;
      scheduleLiveReconnect(reason);
    }
  }, Math.min(2500, 800 * attempt));
}

function handleLiveEvent(ev) {
  if (!ev || typeof ev !== 'object') return;
  const type = String(ev.type || '');
  if (live.ended && type !== 'report_ack' && type !== 'report_error') return;
  switch (type) {
    case 'ready':
      if (ev.handle) live.handle = ev.handle;
      if (typeof ev.ai_enabled === 'boolean') live.aiEnabled = ev.ai_enabled;
      if (ev.policy) {
        live.policy = ev.policy;
        live.frameSampleSeconds = Number(ev.frame_sample_seconds || ev.policy.frame_sample_seconds || live.frameSampleSeconds) || 4;
      }
      updateLiveAiBadge();
      break;
    case 'joined':
      live.joined = true;
      live.reconnectAttempts = 0;
      live.reconnecting = false;
      if (ev.handle) live.handle = ev.handle;
      updateLiveControls();
      break;
    case 'searching':
      handleLiveSearching();
      break;
    case 'matched':
      handleLiveMatched(ev);
      break;
    case 'signal':
      handlePeerSignal(ev.data);
      break;
    case 'chat':
      appendLiveChat('stranger', String(ev.text || ''), Number(ev.ts || 0));
      break;
    case 'chat_ack':
      appendLiveChat('self', String(ev.text || ''), Number(ev.ts || 0));
      break;
    case 'peer_left':
      handleLivePeerLeft(String(ev.reason || 'left'));
      break;
    case 'report_ack':
      handleLiveReportAck(ev);
      break;
    case 'report_error':
      handleLiveReportError(ev);
      break;
    case 'banned':
      handleLiveBannedEvent(ev);
      break;
    case 'replaced':
      handleLiveReplacedEvent(ev);
      break;
    case 'error':
      handleLiveServerError(ev);
      break;
    default:
      break;
  }
}

function updateLiveMuteState() {
  updateLiveMediaButtons();
}

function toggleLiveMute() {
  if (!live.stream) return;
  const tracks = live.stream.getAudioTracks();
  if (!tracks.length) return;
  live.muted = !live.muted;
  for (const track of tracks) track.enabled = !live.muted;
  updateLiveMuteState();
}

function toggleLiveCam() {
  if (!live.stream) return;
  const tracks = live.stream.getVideoTracks();
  if (!tracks.length) return;
  live.camOff = !live.camOff;
  for (const track of tracks) track.enabled = !live.camOff;
  updateLiveMuteState();
}

function sendLiveChatMessage() {
  const input = $('live-chat-input');
  if (!input) return;
  const text = input.value.trim();
  if (!text) return;
  if (!live.started || live.ended || !live.connected || !live.roomId) return;
  input.value = '';
  liveSend({ type: 'chat', text }).catch((err) => {
    if (!live.ended) showToast(err.message || 'Message was not sent.');
  });
}

function showLiveReportError(message) {
  const el = $('live-report-error');
  if (!el) return;
  if (!message) {
    el.textContent = '';
    el.classList.add('hidden');
    return;
  }
  el.textContent = message;
  el.classList.remove('hidden');
}

function openLiveReportModal() {
  if (!live.started || live.ended || !live.peerToken) return;
  const modal = $('live-report-modal');
  if (!modal) return;
  live.reportSnapshot = captureRemoteSnapshot();
  const snapCb = $('live-report-snapshot');
  const snapLabel = $('live-report-snapshot-label');
  if (snapCb) {
    if (live.reportSnapshot) {
      snapCb.disabled = false;
      snapCb.checked = true;
      if (snapLabel) snapLabel.textContent = 'Include a snapshot of their video';
    } else {
      snapCb.disabled = true;
      snapCb.checked = false;
      if (snapLabel) snapLabel.textContent = 'No video snapshot available right now';
    }
  }
  const trCb = $('live-report-transcript');
  if (trCb) {
    trCb.checked = true;
    trCb.disabled = false;
  }
  const cat = $('live-report-category');
  if (cat) {
    cat.disabled = false;
    cat.value = 'nudity';
  }
  const desc = $('live-report-desc');
  if (desc) {
    desc.disabled = false;
    desc.value = '';
  }
  showLiveReportError('');
  const success = $('live-report-success');
  if (success) {
    success.textContent = '';
    success.classList.add('hidden');
  }
  const submit = $('live-report-submit');
  if (submit) {
    submit.disabled = false;
    submit.textContent = 'Submit report';
  }
  const cancel = $('live-report-cancel');
  if (cancel) cancel.textContent = 'Cancel';
  live.reportPending = false;
  modal.classList.remove('hidden');
}

function closeLiveReportModal() {
  const modal = $('live-report-modal');
  if (modal) modal.classList.add('hidden');
  if (live.reportTimer) {
    clearTimeout(live.reportTimer);
    live.reportTimer = null;
  }
  live.reportPending = false;
  showLiveReportError('');
}

async function submitLiveReport() {
  if (live.reportPending) return;
  if (!live.peerToken) {
    showLiveReportError('That live session is no longer available to report.');
    return;
  }
  const submit = $('live-report-submit');
  const cat = $('live-report-category');
  const desc = $('live-report-desc');
  const snapshotCb = $('live-report-snapshot');
  const transcriptCb = $('live-report-transcript');
  showLiveReportError('');
  const payload = {
    type: 'report',
    peer_token: live.peerToken,
    room_id: live.roomId || '',
    category: cat ? cat.value : 'other',
    description: desc ? desc.value.trim() : '',
    include_transcript: transcriptCb ? transcriptCb.checked : true,
  };
  if (snapshotCb && snapshotCb.checked) {
    const snapshot = captureRemoteSnapshot() || live.reportSnapshot;
    if (snapshot) payload.snapshot = snapshot;
  }
  live.reportPending = true;
  if (submit) {
    submit.disabled = true;
    submit.textContent = 'Submitting…';
  }
  if (live.reportTimer) clearTimeout(live.reportTimer);
  live.reportTimer = setTimeout(() => {
    if (!live.reportPending) return;
    live.reportPending = false;
    if (submit) {
      submit.disabled = false;
      submit.textContent = 'Submit report';
    }
    showLiveReportError('The report is taking too long — check your connection and try again.');
  }, 25000);
  try {
    await liveSend(payload);
  } catch (err) {
    if (live.reportTimer) {
      clearTimeout(live.reportTimer);
      live.reportTimer = null;
    }
    live.reportPending = false;
    if (submit) {
      submit.disabled = false;
      submit.textContent = 'Submit report';
    }
    showLiveReportError(err.message || 'Could not send the report — check your connection and try again.');
  }
}

function handleLiveReportAck(ev) {
  if (live.reportTimer) {
    clearTimeout(live.reportTimer);
    live.reportTimer = null;
  }
  live.reportPending = false;
  const message = ev.message
    || `Report received (ref ${ev.report_id || 'pending'}). Evidence is retained for ${ev.retention_days || 30} days.`;
  const modal = $('live-report-modal');
  const isOpen = modal && !modal.classList.contains('hidden');
  if (!isOpen) {
    showToast(message, 6500);
    return;
  }
  showLiveReportError('');
  const success = $('live-report-success');
  if (success) {
    success.textContent = message;
    success.classList.remove('hidden');
  }
  const submit = $('live-report-submit');
  if (submit) {
    submit.disabled = true;
    submit.textContent = 'Submitted';
  }
  const cancel = $('live-report-cancel');
  if (cancel) cancel.textContent = 'Done';
  const snapCb = $('live-report-snapshot');
  const trCb = $('live-report-transcript');
  const cat = $('live-report-category');
  const desc = $('live-report-desc');
  if (snapCb) snapCb.disabled = true;
  if (trCb) trCb.disabled = true;
  if (cat) cat.disabled = true;
  if (desc) desc.disabled = true;
}

function handleLiveReportError(ev) {
  if (live.reportTimer) {
    clearTimeout(live.reportTimer);
    live.reportTimer = null;
  }
  live.reportPending = false;
  const message = (ev && ev.message) || 'Could not submit that report right now.';
  const submit = $('live-report-submit');
  if (submit) {
    submit.disabled = false;
    submit.textContent = 'Submit report';
  }
  const modal = $('live-report-modal');
  if (modal && !modal.classList.contains('hidden')) showLiveReportError(message);
  else showToast(message, 4500);
}

async function stopLive(opts = {}) {
  if (live.stopping) return;
  const toDeck = opts.toDeck !== false;
  const sendLeave = opts.sendLeave !== false;
  const keepLiveScreen = !!opts.keepLiveScreen && !!state.standaloneLive;
  live.stopping = true;
  live.leaving = true;
  const wasStarted = live.started && !live.ended;
  const transport = live.transport;
  const clientId = live.clientId;
  const ws = live.ws;
  if (sendLeave && wasStarted) {
    try {
      if (transport === 'ws' && ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'leave' }));
      } else if (transport === 'http' && clientId && state.token) {
        const url = `/api/live/http/send?payload=${encodePayload({ client_id: clientId, type: 'leave' })}`;
        await Promise.race([
          fetchWithTimeout(url, {
            method: 'GET',
            headers: {
              'bypass-tunnel-reminder': '1',
              Authorization: `Bearer ${state.token}`,
            },
            cache: 'no-store',
          }, 1500),
          wait(900),
        ]);
      }
    } catch (err) {
      /* best-effort leave */
    }
  }
  if (live.reconnectTimer) {
    clearTimeout(live.reconnectTimer);
    live.reconnectTimer = null;
  }
  live.ended = true;
  live.started = false;
  live.starting = false;
  live.joined = false;
  live.connected = false;
  live.reconnecting = false;
  live.reconnectAttempts = 0;
  stopFrameSampling();
  closePeerConnection();
  closeLiveTransport();
  resetLivePeerFields();
  if (live.stream) {
    for (const track of live.stream.getTracks()) {
      try { track.stop(); } catch (_) { /* noop */ }
    }
  }
  live.stream = null;
  const localVideo = $('live-local');
  if (localVideo) {
    try { localVideo.pause(); } catch (_) { /* noop */ }
    localVideo.srcObject = null;
  }
  closeLiveReportModal();
  clearLiveChat();
  $('live-stage')?.classList.add('hidden');
  $('live-consent')?.classList.remove('hidden');
  if (toDeck) {
    if (!keepLiveScreen) {
      hideLiveScreen();
      $('live-policy-modal')?.classList.add('hidden');
    } else {
      live.screenOpen = true;
      $('live-screen')?.classList.remove('hidden');
    }
  }
  const consent = $('live-consent-check');
  if (consent) consent.checked = false;
  setLiveOverlay({ show: false });
  setLiveStatus('Not connected', false);
  updateLiveMediaButtons();
  updateLiveControls();
  live.stopping = false;
  live.leaving = false;
  updateLiveStartButton();
}

async function leaveLiveToDeck() {
  if (live.stopping) return;
  if (state.standaloneLive) {
    await stopLive({ toDeck: true, keepLiveScreen: true });
    return;
  }
  await stopLive({ toDeck: true });
}

function wireLiveEvents() {
  $('btn-live')?.addEventListener('click', () => { openLiveScreen(); });
  $('live-back')?.addEventListener('click', () => { leaveLiveToDeck(); });
  $('live-leave')?.addEventListener('click', () => { leaveLiveToDeck(); });
  $('live-consent-check')?.addEventListener('change', () => {
    if ($('live-consent-check')?.checked) showLiveConsentError('');
    updateLiveStartButton();
  });
  $('live-start')?.addEventListener('click', () => { startSparkLive(); });
  $('live-external-btn')?.addEventListener('click', () => { openLiveInBrowser(); });
  $('live-next')?.addEventListener('click', () => { skipLiveStranger(); });
  $('live-report')?.addEventListener('click', () => { openLiveReportModal(); });
  $('live-mute')?.addEventListener('click', () => { toggleLiveMute(); });
  $('live-cam')?.addEventListener('click', () => { toggleLiveCam(); });
  $('live-chat-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    sendLiveChatMessage();
  });
  $('live-policy-btn')?.addEventListener('click', () => { openLivePolicyModal(); });
  $('live-policy-link')?.addEventListener('click', () => { openLivePolicyModal(); });
  $('live-ai-badge')?.addEventListener('click', () => { openLivePolicyModal(); });
  $('live-policy-close')?.addEventListener('click', () => {
    $('live-policy-modal')?.classList.add('hidden');
  });
  $('live-policy-modal')?.addEventListener('click', (e) => {
    if (e.target === $('live-policy-modal')) $('live-policy-modal')?.classList.add('hidden');
  });
  $('live-report-close')?.addEventListener('click', () => { closeLiveReportModal(); });
  $('live-report-cancel')?.addEventListener('click', () => { closeLiveReportModal(); });
  $('live-report-submit')?.addEventListener('click', () => { submitLiveReport(); });
  $('live-report-modal')?.addEventListener('click', (e) => {
    if (e.target === $('live-report-modal')) closeLiveReportModal();
  });
  $('live-ban-ack')?.addEventListener('click', () => {
    $('live-ban-modal')?.classList.add('hidden');
  });
  updateLiveAiBadge();
  updateLiveMediaButtons();
  updateLiveControls();
}

const ARCADE_LEGACY_KEY = 'sparkcord_spark_lounge_v1';
const arcadeState = {
  loaded: false,
  loading: false,
  error: '',
  date: '',
  questions: [],
  total: 0,
  stats: null,
  open: false,
  tab: 'daily',
  inlineStep: 0,
  inlineAnswers: [],
  inlineResult: null,
  inlineLocked: false,
  inlineTimer: null,
  inlineSubmitting: false,
  inlineError: '',
  inlineReplay: false,
  modalStep: 0,
  modalAnswers: [],
  modalResult: null,
  modalLocked: false,
  modalTimer: null,
  modalSubmitting: false,
  modalError: '',
  modalReplay: false,
  guess: null,
  guessLoading: false,
  guessSelected: '',
  guessSubmitting: false,
  guessResult: null,
  guessError: '',
  prompt: null,
  promptLoading: false,
  promptError: '',
};

function readArcadeLegacy() {
  try {
    const raw = window.localStorage.getItem(ARCADE_LEGACY_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    const streak = Number(parsed.streak);
    const plays = Number(parsed.plays);
    const lastPlayed = typeof parsed.lastPlayed === 'string' ? parsed.lastPlayed.slice(0, 10) : '';
    const clean = {
      lastPlayed,
      streak: Number.isFinite(streak) && streak > 0 ? Math.floor(streak) : 0,
      plays: Number.isFinite(plays) && plays > 0 ? Math.floor(plays) : 0,
    };
    if (!clean.streak && !clean.plays) return null;
    return clean;
  } catch (err) {
    return null;
  }
}

function clearArcadeLegacy() {
  try {
    window.localStorage.removeItem(ARCADE_LEGACY_KEY);
  } catch (err) {
    /* storage unavailable */
  }
}

function arcadeVibeMeta(stats) {
  const s = stats || {};
  const streak = Number(s.streak) || 0;
  const plays = Number(s.plays) || 0;
  if (streak > 0) return `🔥 ${streak}-day streak · played ${plays} time${plays === 1 ? '' : 's'}`;
  return `✨ Played ${plays} time${plays === 1 ? '' : 's'}`;
}

function resetArcadeDailyIfNeeded(dateKey) {
  if (arcadeState.date && arcadeState.date !== dateKey) {
    arcadeState.inlineStep = 0;
    arcadeState.inlineAnswers = [];
    arcadeState.inlineResult = null;
    arcadeState.inlineReplay = false;
    arcadeState.inlineError = '';
    arcadeState.inlineLocked = false;
    arcadeState.modalStep = 0;
    arcadeState.modalAnswers = [];
    arcadeState.modalResult = null;
    arcadeState.modalReplay = false;
    arcadeState.modalError = '';
    arcadeState.modalLocked = false;
  }
  arcadeState.date = dateKey;
}

async function loadArcadeState({ force = false } = {}) {
  if (arcadeState.loading) return;
  if (arcadeState.loaded && !force) {
    renderArcadeSurfaces();
    return;
  }
  arcadeState.loading = true;
  arcadeState.error = '';
  renderArcadeSurfaces();
  try {
    const data = await apiJson('/api/arcade/state');
    const game = data.game || {};
    const questions = Array.isArray(game.questions) ? game.questions : [];
    if (!questions.length) throw new Error('Daily Spark is not ready yet — try again in a moment.');
    resetArcadeDailyIfNeeded(String(game.date || ''));
    arcadeState.questions = questions;
    arcadeState.total = Number(game.total) || questions.length;
    arcadeState.stats = data.stats || null;
    arcadeState.loaded = true;
  } catch (err) {
    arcadeState.error = err.message || 'Could not load Spark Arcade right now.';
  } finally {
    arcadeState.loading = false;
    renderArcadeSurfaces();
  }
}

async function submitArcadeDaily(answers, source) {
  const isInline = source === 'inline';
  if (isInline ? arcadeState.inlineSubmitting : arcadeState.modalSubmitting) return;
  const total = arcadeState.total || arcadeState.questions.length;
  if (!Array.isArray(answers) || answers.length !== total) return;
  if (isInline) {
    arcadeState.inlineSubmitting = true;
    arcadeState.inlineError = '';
  } else {
    arcadeState.modalSubmitting = true;
    arcadeState.modalError = '';
  }
  renderArcadeSurfaces();
  let failure = '';
  try {
    const body = { answers };
    const legacy = readArcadeLegacy();
    if (legacy) body.legacy = legacy;
    const data = await apiJson('/api/arcade/daily', { method: 'POST', json: body });
    arcadeState.stats = data.stats || arcadeState.stats;
    const result = data.result || null;
    if (isInline) {
      arcadeState.inlineResult = result;
      arcadeState.inlineReplay = false;
      arcadeState.inlineStep = 0;
      arcadeState.inlineAnswers = [];
      arcadeState.modalResult = null;
      arcadeState.modalReplay = false;
    } else {
      arcadeState.modalResult = result;
      arcadeState.modalReplay = false;
      arcadeState.modalStep = 0;
      arcadeState.modalAnswers = [];
      arcadeState.inlineResult = null;
      arcadeState.inlineReplay = false;
    }
    clearArcadeLegacy();
  } catch (err) {
    failure = err.message || 'Could not save your Spark — try again.';
  }
  if (failure) {
    if (isInline) arcadeState.inlineError = failure;
    else arcadeState.modalError = failure;
  }
  if (isInline) {
    arcadeState.inlineSubmitting = false;
    arcadeState.inlineLocked = false;
  } else {
    arcadeState.modalSubmitting = false;
    arcadeState.modalLocked = false;
  }
  renderArcadeSurfaces();
}

function renderArcadeInlineLoading(body, text) {
  const row = makeEl('div', 'arcade-inline-loading');
  const spinner = makeEl('div', 'spinner small');
  row.append(spinner, makeEl('span', '', text));
  body.appendChild(row);
}

function renderDailyQuestion(body, source) {
  const isInline = source === 'inline';
  const total = arcadeState.total || arcadeState.questions.length;
  const rawStep = isInline ? arcadeState.inlineStep : arcadeState.modalStep;
  const step = Math.min(Math.max(rawStep, 0), Math.max(total - 1, 0));
  const question = arcadeState.questions[step];
  if (!question) {
    body.appendChild(makeEl('p', 'spark-game-hint', 'Daily Spark is not ready yet.'));
    return;
  }
  const locked = isInline
    ? (arcadeState.inlineLocked || arcadeState.inlineSubmitting)
    : (arcadeState.modalLocked || arcadeState.modalSubmitting);
  const error = isInline ? arcadeState.inlineError : arcadeState.modalError;
  const answers = isInline ? arcadeState.inlineAnswers : arcadeState.modalAnswers;

  const progress = makeEl('div', 'spark-game-progress');
  progress.appendChild(makeEl('span', '', `Question ${Math.min(step + 1, total)} of ${total}`));
  const bar = makeEl('div', 'spark-game-progress-bar');
  const fill = makeEl('div', 'spark-game-progress-fill');
  fill.style.width = `${Math.round((step / total) * 100)}%`;
  bar.appendChild(fill);
  progress.appendChild(bar);
  body.appendChild(progress);
  body.appendChild(makeEl('p', 'spark-game-question', question.q || ''));
  if (question.hint) body.appendChild(makeEl('p', 'spark-game-hint', question.hint));

  const choices = makeEl('div', 'spark-game-choices');
  [
    { value: '0', choice: question.a || {} },
    { value: '1', choice: question.b || {} },
  ].forEach(({ value, choice }) => {
    const btn = makeEl('button', 'spark-choice');
    btn.type = 'button';
    btn.dataset.sparkChoice = value;
    btn.dataset.sparkSource = source;
    btn.disabled = locked;
    if (answers[step] === Number(value) && locked) btn.classList.add('is-picked');
    btn.appendChild(makeEl('span', 'spark-choice-emoji', choice.emoji || '✨'));
    btn.appendChild(makeEl('span', '', choice.label || ''));
    choices.appendChild(btn);
  });
  body.appendChild(choices);

  if (isInline && arcadeState.inlineSubmitting) renderArcadeInlineLoading(body, 'Saving your Spark…');
  if (!isInline && arcadeState.modalSubmitting) renderArcadeInlineLoading(body, 'Saving your Spark…');
  if (error) {
    body.appendChild(makeEl('div', 'inline-error', error));
    if (answers.length === total) {
      const retry = makeEl('button', 'btn btn-ghost arcade-inline-btn', '🔄 Try saving again');
      retry.type = 'button';
      retry.dataset.arcadeAction = isInline ? 'inline-submit-retry' : 'modal-submit-retry';
      retry.disabled = locked;
      body.appendChild(retry);
    }
  }
}

function renderSparkGame() {
  const pill = $('spark-streak');
  const body = $('spark-game-body');
  if (!body) return;
  const stats = arcadeState.stats || {};
  const streak = Number(stats.streak) || 0;
  if (pill) {
    if (streak > 0) {
      pill.textContent = `🔥 ${streak}-day streak`;
      pill.classList.remove('hidden');
    } else {
      pill.classList.add('hidden');
    }
  }
  body.innerHTML = '';

  if (!arcadeState.loaded) {
    if (arcadeState.loading) {
      renderArcadeInlineLoading(body, 'Loading Daily Spark…');
    } else if (arcadeState.error) {
      body.appendChild(makeEl('p', 'spark-game-hint', arcadeState.error));
      const retry = makeEl('button', 'btn btn-ghost arcade-inline-btn', '🔄 Try again');
      retry.type = 'button';
      retry.dataset.arcadeAction = 'retry';
      body.appendChild(retry);
    } else {
      const open = makeEl('button', 'btn btn-ghost arcade-inline-btn', '🕹️ Open Spark Arcade');
      open.type = 'button';
      open.dataset.arcadeAction = 'open-arcade';
      body.appendChild(open);
    }
    return;
  }

  const todayResult = stats.played_today ? stats.today_result : null;
  const result = arcadeState.inlineResult || (!arcadeState.inlineReplay ? todayResult : null);
  if (result) {
    const wrap = makeEl('div', 'spark-result');
    wrap.appendChild(makeEl('div', 'spark-result-emoji', result.emoji || '✨'));
    wrap.appendChild(makeEl('h3', 'spark-result-title', result.title || 'Your Spark vibe'));
    if (result.desc) wrap.appendChild(makeEl('p', 'spark-result-desc', result.desc));
    const scoreLine = result.score != null ? ` · ${result.score}/${result.total || arcadeState.total}` : '';
    wrap.appendChild(makeEl('div', 'spark-result-meta', `${arcadeVibeMeta(stats)}${scoreLine}`));
    const actions = makeEl('div', 'spark-result-actions');
    const again = makeEl('button', 'btn btn-ghost', '🔁 Play again');
    again.type = 'button';
    again.dataset.arcadeAction = 'inline-again';
    again.disabled = arcadeState.inlineSubmitting;
    const guess = makeEl('button', 'btn btn-ghost', '🕵️ Guess profile');
    guess.type = 'button';
    guess.dataset.arcadeAction = 'open-guess';
    const prompt = makeEl('button', 'btn btn-ghost', '💬 Spark prompt');
    prompt.type = 'button';
    prompt.dataset.arcadeAction = 'open-prompt';
    actions.append(again, guess, prompt);
    wrap.appendChild(actions);
    body.appendChild(wrap);
    return;
  }

  renderDailyQuestion(body, 'inline');
}

function renderArcadeLauncherVibe() {
  const el = $('arcade-launcher-vibe');
  if (!el) return;
  const vibe = arcadeState.stats && arcadeState.stats.vibe;
  if (vibe && (vibe.emoji || vibe.title)) {
    el.textContent = `${vibe.emoji || '✨'} ${vibe.title || ''}`.trim();
    el.classList.remove('hidden');
  } else {
    el.classList.add('hidden');
  }
}

function renderArcadeStats() {
  const wrap = $('arcade-stats');
  if (!wrap) return;
  wrap.innerHTML = '';
  const stats = arcadeState.stats;
  if (!stats) {
    wrap.appendChild(makeEl('span', 'arcade-stat-chip muted', arcadeState.loading ? 'Loading stats…' : 'Play to build your streak'));
    return;
  }
  const streak = Number(stats.streak) || 0;
  const plays = Number(stats.plays) || 0;
  const best = Number(stats.best_score) || 0;
  const guessCorrect = Number(stats.guess_correct) || 0;
  const guessTotal = Number(stats.guess_total) || 0;
  wrap.appendChild(makeEl('span', 'arcade-stat-chip', `🔥 ${streak}-day streak`));
  wrap.appendChild(makeEl('span', 'arcade-stat-chip', `🎯 ${plays} play${plays === 1 ? '' : 's'}`));
  if (guessTotal > 0) {
    wrap.appendChild(makeEl('span', 'arcade-stat-chip', `🕵️ ${guessCorrect}/${guessTotal} guessed`));
  } else if (best > 0) {
    wrap.appendChild(makeEl('span', 'arcade-stat-chip', `🏆 Best ${best}/${arcadeState.total || 6}`));
  }
  if (stats.vibe && (stats.vibe.emoji || stats.vibe.title)) {
    wrap.appendChild(
      makeEl('span', 'arcade-stat-chip vibe', `${stats.vibe.emoji || '✨'} ${stats.vibe.title || 'Your vibe'}`.trim())
    );
  }
}

function renderArcadeDailyTab(body) {
  if (!arcadeState.loaded) {
    if (arcadeState.loading) {
      renderArcadeInlineLoading(body, 'Loading today’s Daily Spark…');
      return;
    }
    if (arcadeState.error) {
      body.appendChild(makeEl('div', 'inline-error', arcadeState.error));
      const retry = makeEl('button', 'btn btn-primary arcade-inline-btn', '🔄 Try again');
      retry.type = 'button';
      retry.dataset.arcadeAction = 'retry';
      body.appendChild(retry);
      return;
    }
    const load = makeEl('button', 'btn btn-primary arcade-inline-btn', '✨ Load Daily Spark');
    load.type = 'button';
    load.dataset.arcadeAction = 'retry';
    body.appendChild(load);
    return;
  }

  const stats = arcadeState.stats || {};
  const todayResult = stats.played_today ? stats.today_result : null;
  const result = arcadeState.modalResult || (!arcadeState.modalReplay ? todayResult : null);
  if (result) {
    const wrap = makeEl('div', 'spark-result arcade-result');
    wrap.appendChild(makeEl('div', 'spark-result-emoji', result.emoji || '✨'));
    wrap.appendChild(makeEl('h3', 'spark-result-title', result.title || 'Your Daily Spark'));
    if (result.desc) wrap.appendChild(makeEl('p', 'spark-result-desc', result.desc));
    const scoreLine = result.score != null ? ` · ${result.score}/${result.total || arcadeState.total}` : '';
    wrap.appendChild(makeEl('div', 'spark-result-meta', `${arcadeVibeMeta(stats)}${scoreLine}`));
    const actions = makeEl('div', 'spark-result-actions');
    const again = makeEl('button', 'btn btn-ghost', '🔁 Play again');
    again.type = 'button';
    again.dataset.arcadeAction = 'modal-again';
    again.disabled = arcadeState.modalSubmitting;
    const guess = makeEl('button', 'btn btn-ghost', '🕵️ Guess profile');
    guess.type = 'button';
    guess.dataset.arcadeAction = 'tab-guess';
    const prompt = makeEl('button', 'btn btn-ghost', '💬 Spark prompt');
    prompt.type = 'button';
    prompt.dataset.arcadeAction = 'tab-prompt';
    actions.append(again, guess, prompt);
    wrap.appendChild(actions);
    wrap.appendChild(makeEl('p', 'fine-print', 'Streaks count once per day. Replays update your best score and vibe.'));
    body.appendChild(wrap);
    return;
  }

  const flow = makeEl('div', 'arcade-daily-flow');
  renderDailyQuestion(flow, 'modal');
  body.appendChild(flow);
}

function ensureArcadeGuess(force = false) {
  if (arcadeState.guessLoading) return;
  if (!force && arcadeState.guess) {
    renderArcadeModal();
    return;
  }
  if (!force && arcadeState.guessResult) {
    renderArcadeModal();
    return;
  }
  if (!force && arcadeState.guessError) {
    renderArcadeModal();
    return;
  }
  arcadeState.guessLoading = true;
  arcadeState.guessError = '';
  arcadeState.guessSelected = '';
  if (force) {
    arcadeState.guess = null;
    arcadeState.guessResult = null;
  }
  renderArcadeModal();
  apiJson('/api/arcade/guess')
    .then((data) => {
      arcadeState.guess = {
        puzzle_id: data.puzzle_id,
        clues: Array.isArray(data.clues) ? data.clues : [],
        options: Array.isArray(data.options) ? data.options : [],
      };
      arcadeState.guessResult = null;
      arcadeState.guessError = '';
      arcadeState.guessSelected = '';
    })
    .catch((err) => {
      arcadeState.guess = null;
      arcadeState.guessResult = null;
      arcadeState.guessError = err.message || 'Could not load a profile puzzle right now.';
    })
    .finally(() => {
      arcadeState.guessLoading = false;
      if (arcadeState.open && arcadeState.tab === 'guess') renderArcadeModal();
    });
}

async function submitArcadeGuess(handle) {
  if (!handle || !arcadeState.guess || arcadeState.guessSubmitting || arcadeState.guessResult) return;
  arcadeState.guessSelected = handle;
  arcadeState.guessSubmitting = true;
  arcadeState.guessError = '';
  renderArcadeModal();
  let moved = false;
  try {
    const data = await apiJson('/api/arcade/guess-answer', {
      method: 'POST',
      json: { puzzle_id: arcadeState.guess.puzzle_id, choice: handle },
    });
    arcadeState.guessResult = {
      correct: Boolean(data.correct),
      answer: data.answer || {},
      choice: handle,
    };
    arcadeState.stats = data.stats || arcadeState.stats;
    arcadeState.guess = null;
    moved = true;
  } catch (err) {
    if (err.code === 'puzzle_expired' || err.status === 404) {
      arcadeState.guess = null;
      arcadeState.guessError = err.message || 'That puzzle expired — grab a fresh clue.';
      moved = true;
    } else {
      arcadeState.guessError = err.message || 'Could not check that answer — try again.';
    }
  } finally {
    arcadeState.guessSubmitting = false;
    if (moved) arcadeState.guessSelected = '';
    renderArcadeSurfaces();
  }
}

function renderArcadeGuessTab(body) {
  body.appendChild(
    makeEl(
      'p',
      'arcade-tab-intro',
      'Read the anonymous clues, then pick which SparkCord handle matches. No Discord identities are shown.'
    )
  );
  if (arcadeState.guessResult) {
    const res = arcadeState.guessResult;
    const wrap = makeEl('div', `arcade-guess-result ${res.correct ? 'is-correct' : 'is-wrong'}`);
    wrap.appendChild(makeEl('div', 'arcade-guess-emoji', res.correct ? '🎉' : '🫤'));
    wrap.appendChild(makeEl('h3', 'arcade-guess-title', res.correct ? 'Correct!' : 'Not quite'));
    const ans = res.answer || {};
    const who = `@${ans.handle || ''}${ans.display_name ? ` (${ans.display_name})` : ''}`;
    wrap.appendChild(
      makeEl(
        'p',
        'arcade-guess-desc',
        res.correct ? `You spotted ${who}.` : `The answer was ${who}.`
      )
    );
    const stats = arcadeState.stats || {};
    if (Number(stats.guess_total) > 0) {
      wrap.appendChild(
        makeEl('div', 'spark-result-meta', `🕵️ ${Number(stats.guess_correct) || 0}/${Number(stats.guess_total) || 0} correct`)
      );
    }
    const actions = makeEl('div', 'spark-result-actions');
    const next = makeEl('button', 'btn btn-primary', '🆕 New puzzle');
    next.type = 'button';
    next.dataset.arcadeAction = 'guess-new';
    actions.appendChild(next);
    wrap.appendChild(actions);
    body.appendChild(wrap);
    return;
  }
  if (arcadeState.guessLoading) {
    renderArcadeInlineLoading(body, 'Picking an anonymous profile…');
    return;
  }
  if (arcadeState.guessError && !arcadeState.guess) {
    body.appendChild(makeEl('div', 'inline-error', arcadeState.guessError));
    const retry = makeEl('button', 'btn btn-primary arcade-inline-btn', '🔄 Try again');
    retry.type = 'button';
    retry.dataset.arcadeAction = 'guess-new';
    body.appendChild(retry);
    return;
  }
  if (!arcadeState.guess) {
    const start = makeEl('button', 'btn btn-primary arcade-inline-btn', '🕵️ Start guessing');
    start.type = 'button';
    start.dataset.arcadeAction = 'guess-new';
    body.appendChild(start);
    return;
  }

  const clues = makeEl('div', 'arcade-clues');
  (arcadeState.guess.clues || []).forEach((clue) => {
    const card = makeEl('div', 'arcade-clue');
    card.appendChild(makeEl('div', 'arcade-clue-label', clue.label || 'Clue'));
    card.appendChild(makeEl('div', 'arcade-clue-value', clue.value || ''));
    clues.appendChild(card);
  });
  body.appendChild(clues);
  if (arcadeState.guessError) body.appendChild(makeEl('div', 'inline-error', arcadeState.guessError));

  const options = makeEl('div', 'arcade-guess-options');
  (arcadeState.guess.options || []).forEach((opt) => {
    const btn = makeEl('button', 'arcade-guess-option');
    btn.type = 'button';
    btn.dataset.arcadeGuess = opt.handle || '';
    btn.disabled = arcadeState.guessSubmitting;
    if (arcadeState.guessSelected === opt.handle) btn.classList.add('is-picked');
    btn.appendChild(makeEl('span', 'arcade-guess-handle', `@${opt.handle || ''}`));
    if (opt.display_name) btn.appendChild(makeEl('span', 'arcade-guess-name', opt.display_name));
    options.appendChild(btn);
  });
  body.appendChild(options);
  if (arcadeState.guessSubmitting) renderArcadeInlineLoading(body, 'Checking your guess…');
}

function ensureArcadePrompt(force = false) {
  if (arcadeState.promptLoading) return;
  if (!force && arcadeState.prompt) {
    renderArcadeModal();
    return;
  }
  if (!force && arcadeState.promptError) {
    renderArcadeModal();
    return;
  }
  arcadeState.promptLoading = true;
  arcadeState.promptError = '';
  if (force) arcadeState.prompt = null;
  renderArcadeModal();
  apiJson('/api/arcade/prompt')
    .then((data) => {
      if (!data.prompt || !data.prompt.text) throw new Error('No prompt available right now.');
      arcadeState.prompt = data.prompt;
    })
    .catch((err) => {
      arcadeState.prompt = null;
      arcadeState.promptError = err.message || 'Could not load a prompt right now.';
    })
    .finally(() => {
      arcadeState.promptLoading = false;
      if (arcadeState.open && arcadeState.tab === 'prompt') renderArcadeModal();
    });
}

function renderArcadePromptTab(body) {
  body.appendChild(
    makeEl(
      'p',
      'arcade-tab-intro',
      'Use a Spark Prompt as an icebreaker with your match — or answer it on your profile bio.'
    )
  );
  if (arcadeState.promptLoading) {
    renderArcadeInlineLoading(body, 'Finding a prompt…');
    return;
  }
  if (arcadeState.promptError && !arcadeState.prompt) {
    body.appendChild(makeEl('div', 'inline-error', arcadeState.promptError));
    const retry = makeEl('button', 'btn btn-primary arcade-inline-btn', '🔄 Try again');
    retry.type = 'button';
    retry.dataset.arcadeAction = 'prompt-new';
    body.appendChild(retry);
    return;
  }
  if (!arcadeState.prompt) {
    const start = makeEl('button', 'btn btn-primary arcade-inline-btn', '💬 Give me a prompt');
    start.type = 'button';
    start.dataset.arcadeAction = 'prompt-new';
    body.appendChild(start);
    return;
  }
  const prompt = arcadeState.prompt;
  const card = makeEl('div', 'arcade-prompt-card');
  card.appendChild(makeEl('span', 'arcade-prompt-cat', prompt.category || 'Prompt'));
  card.appendChild(makeEl('p', 'arcade-prompt-text', prompt.text || ''));
  const actions = makeEl('div', 'spark-result-actions');
  const another = makeEl('button', 'btn btn-primary', '🔁 Another prompt');
  another.type = 'button';
  another.dataset.arcadeAction = 'prompt-new';
  const copy = makeEl('button', 'btn btn-ghost', '📋 Copy');
  copy.type = 'button';
  copy.dataset.arcadeAction = 'prompt-copy';
  actions.append(another, copy);
  card.appendChild(actions);
  body.appendChild(card);
  if (arcadeState.promptError) body.appendChild(makeEl('div', 'inline-error', arcadeState.promptError));
}

function copyArcadePrompt() {
  const text = arcadeState.prompt && arcadeState.prompt.text;
  if (!text) return;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(text)
        .then(() => showToast('📋 Prompt copied.'))
        .catch(() => showToast('Could not copy — select the prompt text instead.'));
      return;
    }
  } catch (err) {
    /* fall through */
  }
  showToast('Could not copy — select the prompt text instead.');
}

function renderArcadeModal() {
  if (!arcadeState.open) return;
  const modal = $('arcade-modal');
  const body = $('arcade-body');
  if (!modal || !body) return;
  modal.querySelectorAll('[data-arcade-tab]').forEach((btn) => {
    const active = btn.dataset.arcadeTab === arcadeState.tab;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  renderArcadeStats();
  body.innerHTML = '';
  if (arcadeState.tab === 'daily') renderArcadeDailyTab(body);
  else if (arcadeState.tab === 'guess') renderArcadeGuessTab(body);
  else renderArcadePromptTab(body);
}

function renderArcadeSurfaces() {
  renderSparkGame();
  renderArcadeLauncherVibe();
  if (arcadeState.open) renderArcadeModal();
}

function openArcade(tab = 'daily') {
  const modal = $('arcade-modal');
  if (!modal) return;
  arcadeState.open = true;
  arcadeState.tab = tab;
  modal.classList.remove('hidden');
  renderArcadeModal();
  if (!arcadeState.loaded && !arcadeState.loading) loadArcadeState();
  else renderArcadeModal();
  if (arcadeState.tab === 'guess') ensureArcadeGuess();
  if (arcadeState.tab === 'prompt') ensureArcadePrompt();
}

function closeArcade() {
  arcadeState.open = false;
  const modal = $('arcade-modal');
  if (modal) modal.classList.add('hidden');
}

function switchArcadeTab(tab) {
  arcadeState.tab = tab === 'guess' || tab === 'prompt' ? tab : 'daily';
  renderArcadeModal();
  if (arcadeState.tab === 'guess') ensureArcadeGuess();
  if (arcadeState.tab === 'prompt') ensureArcadePrompt();
}

function handleArcadeChoice(btn) {
  const source = btn.dataset.sparkSource === 'inline' ? 'inline' : 'modal';
  const isInline = source === 'inline';
  const value = btn.dataset.sparkChoice === '1' ? 1 : 0;
  const locked = isInline
    ? (arcadeState.inlineLocked || arcadeState.inlineSubmitting || Boolean(arcadeState.inlineResult))
    : (arcadeState.modalLocked || arcadeState.modalSubmitting || Boolean(arcadeState.modalResult));
  if (locked) return;
  const total = arcadeState.total || arcadeState.questions.length;
  const step = isInline ? arcadeState.inlineStep : arcadeState.modalStep;
  const answers = isInline ? arcadeState.inlineAnswers : arcadeState.modalAnswers;
  answers[step] = value;
  if (isInline) {
    arcadeState.inlineLocked = true;
    arcadeState.inlineError = '';
  } else {
    arcadeState.modalLocked = true;
    arcadeState.modalError = '';
  }
  renderArcadeSurfaces();
  const timer = setTimeout(() => {
    if (isInline) arcadeState.inlineTimer = null;
    else arcadeState.modalTimer = null;
    if (!isInline && !arcadeState.open) {
      arcadeState.modalLocked = false;
      return;
    }
    if (step + 1 < total) {
      if (isInline) {
        arcadeState.inlineStep = step + 1;
        arcadeState.inlineLocked = false;
      } else {
        arcadeState.modalStep = step + 1;
        arcadeState.modalLocked = false;
      }
      renderArcadeSurfaces();
    } else {
      submitArcadeDaily(answers.slice(0, total), source);
    }
  }, 240);
  if (isInline) arcadeState.inlineTimer = timer;
  else arcadeState.modalTimer = timer;
}

function handleArcadeAction(action) {
  switch (action) {
    case 'retry':
      loadArcadeState({ force: true });
      break;
    case 'open-arcade':
      openArcade('daily');
      break;
    case 'open-guess':
      openArcade('guess');
      break;
    case 'open-prompt':
      openArcade('prompt');
      break;
    case 'inline-again':
      if (arcadeState.inlineTimer) {
        clearTimeout(arcadeState.inlineTimer);
        arcadeState.inlineTimer = null;
      }
      arcadeState.inlineReplay = true;
      arcadeState.inlineResult = null;
      arcadeState.inlineStep = 0;
      arcadeState.inlineAnswers = [];
      arcadeState.inlineError = '';
      arcadeState.inlineLocked = false;
      renderArcadeSurfaces();
      break;
    case 'inline-submit-retry':
      submitArcadeDaily(arcadeState.inlineAnswers.slice(0, arcadeState.total), 'inline');
      break;
    case 'modal-again':
      if (arcadeState.modalTimer) {
        clearTimeout(arcadeState.modalTimer);
        arcadeState.modalTimer = null;
      }
      arcadeState.modalReplay = true;
      arcadeState.modalResult = null;
      arcadeState.modalStep = 0;
      arcadeState.modalAnswers = [];
      arcadeState.modalError = '';
      arcadeState.modalLocked = false;
      renderArcadeSurfaces();
      break;
    case 'modal-submit-retry':
      submitArcadeDaily(arcadeState.modalAnswers.slice(0, arcadeState.total), 'modal');
      break;
    case 'tab-guess':
      switchArcadeTab('guess');
      break;
    case 'tab-prompt':
      switchArcadeTab('prompt');
      break;
    case 'guess-new':
      ensureArcadeGuess(true);
      break;
    case 'prompt-new':
      ensureArcadePrompt(true);
      break;
    case 'prompt-copy':
      copyArcadePrompt();
      break;
    case 'live':
      openLiveScreen();
      break;
    default:
      break;
  }
}

function wireArcade() {
  const body = $('spark-game-body');
  if (body) {
    body.addEventListener('click', (e) => {
      const actionEl = e.target.closest('[data-arcade-action]');
      if (actionEl) {
        handleArcadeAction(actionEl.dataset.arcadeAction);
        return;
      }
      const choice = e.target.closest('[data-spark-choice]');
      if (choice) handleArcadeChoice(choice);
    });
  }
  const launcher = $('arcade-launcher');
  if (launcher) {
    launcher.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-arcade-open]');
      if (!btn) return;
      openArcade(btn.dataset.arcadeOpen || 'daily');
    });
  }
  const modal = $('arcade-modal');
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        closeArcade();
        return;
      }
      const tabBtn = e.target.closest('[data-arcade-tab]');
      if (tabBtn) {
        switchArcadeTab(tabBtn.dataset.arcadeTab || 'daily');
        return;
      }
      const actionEl = e.target.closest('[data-arcade-action]');
      if (actionEl) {
        handleArcadeAction(actionEl.dataset.arcadeAction);
        return;
      }
      const guessOpt = e.target.closest('[data-arcade-guess]');
      if (guessOpt) {
        submitArcadeGuess(guessOpt.dataset.arcadeGuess || '');
        return;
      }
      const choice = e.target.closest('[data-spark-choice]');
      if (choice) handleArcadeChoice(choice);
    });
  }
  const closeBtn = $('arcade-close');
  if (closeBtn) closeBtn.addEventListener('click', closeArcade);
  renderArcadeSurfaces();
}

function wireEvents() {
  wireArcade();
  wireLiveEvents();
  updateChatBadge();
  updateAutoplayButton();
  $('btn-arcade')?.addEventListener('click', () => openArcade('daily'));
  $('btn-chat').addEventListener('click', () => openChatPanel());
  $('btn-my-profile').addEventListener('click', () => openOwnProfileModal());
  $('empty-chats').addEventListener('click', () => openChatPanel());
  $('empty-live')?.addEventListener('click', () => { openLiveScreen(); });
  $('chat-back').addEventListener('click', () => closeChatPanel());
  $('chat-refresh').addEventListener('click', async () => {
    const btn = $('chat-refresh');
    if (btn) btn.classList.add('spinning');
    try {
      await loadChats({ silent: false });
      if (state.activeChatId) await loadChatMessages({ silent: true });
    } finally {
      if (btn) btn.classList.remove('spinning');
    }
  });
  $('chat-thread-back').addEventListener('click', () => showChatList());
  $('chat-view-profile').addEventListener('click', () => {
    if (!state.activeChatId) return;
    openProfileModal(state.activeChatId, state.activeChatHandle);
  });
  $('chat-delete').addEventListener('click', () => {
    if (!state.activeChatId) return;
    askDeleteChat(state.activeChatId, state.activeChatHandle);
  });
  $('profile-modal-close').addEventListener('click', () => closeProfileModal());
  $('profile-modal').addEventListener('click', (e) => {
    if (e.target === $('profile-modal')) closeProfileModal();
  });
  $('delete-chat-cancel').addEventListener('click', () => cancelDeleteChat());
  $('delete-chat-confirm').addEventListener('click', () => confirmDeleteChat());
  $('delete-chat-modal').addEventListener('click', (e) => {
    if (e.target === $('delete-chat-modal')) cancelDeleteChat();
  });
  $('chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    sendChatMessage();
  });
  $('chat-input').addEventListener('input', () => autoResizeChatInput());
  $('chat-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendChatMessage();
    }
  });
  $('btn-autoplay').addEventListener('click', () => {
    state.autoplaySongs = state.autoplaySongs === false;
    saveAutoplaySetting(state.autoplaySongs);
    updateAutoplayButton();
    if (state.autoplaySongs) {
      maybeAutoplayTop();
    } else {
      stopProfileSong();
    }
  });
  $('error-retry').addEventListener('click', () => boot());

  $('age-confirm').addEventListener('click', async () => {
    const confirmBtn = $('age-confirm');
    const declineBtn = $('age-decline');
    confirmBtn.disabled = true;
    declineBtn.disabled = true;
    try {
      await apiJson('/api/age', { json: { confirm: true } });
      const me = await apiJson('/api/me');
      state.me = me;
      if (!me.age_verified) throw new Error('Age confirmation was not saved.');
      if (me.has_profile) {
        showScreen('deck-screen');
        updatePrefHint();
        await loadDeck();
      } else {
        showScreen('no-profile');
      }
    } catch (err) {
      showToast(err.message || 'Could not save confirmation — try again.');
    } finally {
      confirmBtn.disabled = false;
      declineBtn.disabled = false;
    }
  });

  $('age-decline').addEventListener('click', () => showScreen('blocked'));

  $('no-profile-refresh').addEventListener('click', async () => {
    try {
      const me = await apiJson('/api/me');
      state.me = me;
      if (me.age_verified && me.has_profile) {
        showScreen('deck-screen');
        updatePrefHint();
        await loadDeck();
      } else if (!me.age_verified) {
        showScreen('age-gate');
      } else {
        showToast('Still no profile yet — run /match in Discord to build your card.');
      }
    } catch (err) {
      showToast(err.message || 'Could not refresh your profile.');
    }
  });

  for (const id of ['btn-refresh', 'empty-refresh']) {
    $(id).addEventListener('click', async () => {
      if (state.loadingDeck) return;
      await loadDeck();
    });
  }
  for (const id of ['btn-prefs', 'empty-prefs']) {
    $(id).addEventListener('click', () => openPrefs());
  }

  $('btn-like').addEventListener('click', () => commitSwipe('like'));
  $('btn-pass').addEventListener('click', () => commitSwipe('pass'));
  $('btn-block').addEventListener('click', () => {
    const top = state.deck[0];
    if (!top || state.busy) return;
    const blockTarget = top.handle ? `@${top.handle}` : (top.display_name || 'this member');
    $('block-desc').textContent = `You and ${blockTarget} won’t see each other in the Spark Deck or matches again.`;
    $('block-modal').classList.remove('hidden');
  });
  $('block-cancel').addEventListener('click', () => closeModal('block-modal'));
  $('block-confirm').addEventListener('click', () => {
    closeModal('block-modal');
    commitSwipe('block');
  });

  $('prefs-close').addEventListener('click', () => closeModal('prefs-modal'));
  $('prefs-cancel').addEventListener('click', () => closeModal('prefs-modal'));
  $('prefs-save').addEventListener('click', () => savePrefs());
  $('match-close').addEventListener('click', () => closeModal('match-modal'));

  for (const id of ['prefs-modal', 'block-modal', 'match-modal']) {
    $(id).addEventListener('click', (e) => {
      if (e.target === $(id)) closeModal(id);
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const liveReportModal = $('live-report-modal');
    if (liveReportModal && !liveReportModal.classList.contains('hidden')) {
      closeLiveReportModal();
      return;
    }
    const livePolicyModal = $('live-policy-modal');
    if (livePolicyModal && !livePolicyModal.classList.contains('hidden')) {
      livePolicyModal.classList.add('hidden');
      return;
    }
    const liveBanModal = $('live-ban-modal');
    if (liveBanModal && !liveBanModal.classList.contains('hidden')) {
      liveBanModal.classList.add('hidden');
      return;
    }
    const deleteModal = $('delete-chat-modal');
    if (deleteModal && !deleteModal.classList.contains('hidden')) {
      cancelDeleteChat();
      return;
    }
    const arcadeModal = $('arcade-modal');
    if (arcadeModal && !arcadeModal.classList.contains('hidden')) {
      closeArcade();
      return;
    }
    const profileModal = $('profile-modal');
    if (profileModal && !profileModal.classList.contains('hidden')) {
      closeProfileModal();
      return;
    }
    for (const id of ['prefs-modal', 'block-modal', 'match-modal']) {
      const modal = $(id);
      if (modal && !modal.classList.contains('hidden')) closeModal(id);
    }
  });
}

if (/(^|\.)chaosenginee\.github\.io$/i.test(window.location.hostname)) {
  const hostedTarget = new URL('/standalone.html', window.location.origin);
  hostedTarget.search = window.location.search;
  hostedTarget.hash = window.location.hash;
  window.location.replace(hostedTarget.toString());
} else {
  wireEvents();
  boot();
}
