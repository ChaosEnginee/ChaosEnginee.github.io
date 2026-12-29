import { DiscordSDK } from './sdk/index.mjs';

const $ = (id) => document.getElementById(id);
const SCREENS = ['loading', 'error', 'age-gate', 'blocked', 'no-profile', 'deck-screen'];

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
  pendingDeleteChatId: null,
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
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err && err.name === 'AbortError') throw timeoutError();
    throw err;
  } finally {
    clearTimeout(timer);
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

async function establishSession() {
  const code = await authorizeCode();
  const body = { instance_id: state.sdk.instanceId };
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

async function boot() {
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
    if (err.code === 'multi_user' || err.code === 'multi_user_no_oauth') {
      showError('Launch SparkCord privately', err.message);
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
    updateDeckCount();
    updateSharedPill(null);
    if (empty) empty.classList.remove('hidden');
    if (actionBar) actionBar.classList.add('hidden');
    setDeckLoading(false);
    updateActionButtons();
    return;
  }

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
  if (!safeUrl) return;
  if (safeUrl.startsWith('http://')) return;
  try {
    if (state.sdk && state.sdk.commands && state.sdk.commands.openExternalLink) {
      await state.sdk.commands.openExternalLink({ url: safeUrl });
      return;
    }
  } catch (err) {
    console.warn('openExternalLink failed; trying window.open.', err);
  }
  try {
    window.open(safeUrl, '_blank', 'noopener,noreferrer');
  } catch {
    /* noop */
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
    view.appendChild(
      makeEl(
        'div',
        'profile-preview-banner',
        '👀 Preview — this is how other members see your profile: card, song, background, and all.'
      )
    );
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

async function openOwnProfileModal() {
  stopProfileSong();
  stopProfileModalAudio();
  clearProfileCardUrl();
  state.profileModalSeq += 1;
  const seq = state.profileModalSeq;
  state.profileModalChatId = null;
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
    const profile = data.profile || {};
    const handle =
      profileText(profile.handle) ||
      (state.me && state.me.profile ? profileText(state.me.profile.handle) : '');
    buildProfileModalContent(profile, seq, handle, { ownPreview: true });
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

function wireEvents() {
  updateChatBadge();
  updateAutoplayButton();
  $('btn-chat').addEventListener('click', () => openChatPanel());
  $('btn-my-profile').addEventListener('click', () => openOwnProfileModal());
  $('empty-chats').addEventListener('click', () => openChatPanel());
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
    const deleteModal = $('delete-chat-modal');
    if (deleteModal && !deleteModal.classList.contains('hidden')) {
      cancelDeleteChat();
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

wireEvents();
boot();
