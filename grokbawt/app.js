import { DiscordSDK } from './sdk/index.mjs';
import { buildReconCard } from './recon.js';

const $ = (id) => document.getElementById(id);

const state = {
  sdk: null,
  cfg: null,
  token: null,
  ws: null,
  wsRetry: 0,
  transport: null,
  pollTimer: null,
  pollSince: -1,
  pollErrors: 0,
  viewersSig: '',
  owner: false,
  user: null,
  viewers: [],
  history: [],
  histIdx: -1,
  draft: '',
  connecting: false,
};

const els = {
  boot: $('boot'),
  bootMsg: $('boot-msg'),
  bootError: $('boot-error'),
  bootErrorTitle: $('boot-error-title'),
  bootErrorDetail: $('boot-error-detail'),
  bootRetry: $('boot-retry'),
  app: $('app'),
  conn: $('conn'),
  connLabel: $('conn-label'),
  userAvatar: $('user-avatar'),
  userName: $('user-name'),
  modePill: $('mode-pill'),
  warnBar: $('warn-bar'),
  viewerCount: $('viewer-count'),
  viewers: $('viewers'),
  terminal: $('terminal'),
  lines: $('lines'),
  form: $('input-form'),
  input: $('cmd-input'),
  promptLabel: $('prompt-label'),
  sendBtn: $('send-btn'),
  footerRight: $('footer-right'),
};

const isEmbedded = (() => {
  try {
    return window.parent && window.parent !== window;
  } catch {
    return true;
  }
})();

function showBootError(title, detail) {
  els.boot.classList.remove('hidden');
  els.app.classList.add('hidden');
  els.bootMsg.classList.add('hidden');
  els.bootError.classList.remove('hidden');
  els.bootErrorTitle.textContent = title;
  els.bootErrorDetail.textContent = detail || '';
}

function setConn(mode, label) {
  els.conn.classList.remove('ok', 'warn');
  if (mode === 'ok') els.conn.classList.add('ok');
  if (mode === 'warn') els.conn.classList.add('warn');
  els.connLabel.textContent = label;
}

function encodePayload(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function fetchJson(url, opts = {}, timeoutMs = 9000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const headers = new Headers(opts.headers || {});
    if (!headers.has('bypass-tunnel-reminder')) headers.set('bypass-tunnel-reminder', '1');
    const resp = await fetch(url, { ...opts, headers, signal: ctrl.signal, cache: 'no-store' });
    let data = {};
    try {
      data = await resp.json();
    } catch {
      data = {};
    }
    return { resp, data };
  } finally {
    clearTimeout(timer);
  }
}

async function initSdk() {
  if (!isEmbedded) return null;
  try {
    const sdk = new DiscordSDK(String(state.cfg.app_id), {
      disableConsoleLogOverride: true,
    });
    await withTimeout(
      sdk.ready(),
      9000,
      'Discord did not finish connecting the Activity. Close and reopen it, then press RETRY.'
    );
    return sdk;
  } catch (err) {
    console.warn('DiscordSDK init failed:', err);
    return null;
  }
}

async function authorizeCode() {
  if (!state.sdk || !state.cfg.oauth_enabled) return null;
  try {
    const res = await withTimeout(
      state.sdk.commands.authorize({
        client_id: String(state.cfg.app_id),
        response_type: 'code',
        state: '',
        prompt: 'none',
        scope: ['identify'],
      }),
      10000,
      'Discord authorization timed out.'
    );
    return res && res.code ? res.code : null;
  } catch (err) {
    console.warn('Discord authorize failed:', err);
    return null;
  }
}

async function establishSession() {
  const code = await authorizeCode();
  const body = {};
  if (state.sdk && state.sdk.instanceId) body.instance_id = state.sdk.instanceId;
  if (code) body.code = code;

  // Local development login (only honored by server when GROKBAWT_ACTIVITY_DEV=1).
  if (!body.instance_id) {
    const params = new URLSearchParams(location.search);
    const dev = params.get('dev') || params.get('dev_user_id');
    if (dev) body.dev_user_id = dev;
    else body.dev_user_id = '1240445264075165776';
  }

  const sessionUrl = `/api/session?payload=${encodePayload(body)}`;
  let out;
  try {
    out = await fetchJson(sessionUrl, { method: 'GET', headers: { 'bypass-tunnel-reminder': '1' } }, 10000);
  } catch (err) {
    if (err && err.code === 'network') throw err;
    const e = new Error('Could not reach the GrokBawt Activity backend. Check your connection and press RETRY.');
    e.code = 'network';
    throw e;
  }
  const { resp, data } = out;
  if (!resp.ok || !data.ok) {
    const err = new Error(data.error || `Could not start the session (HTTP ${resp.status}).`);
    err.code = data.code;
    err.status = resp.status;
    throw err;
  }
  return data;
}

function trimLines() {
  while (els.lines.childElementCount > 1200) {
    els.lines.removeChild(els.lines.firstChild);
  }
}

function addLine(line, { scroll = true } = {}) {
  if (line && line.kind === 'recon' && line.data) {
    const node = buildReconCard(line, { owner: state.owner });
    els.lines.appendChild(node);
    trimLines();
    if (scroll) scrollTerminal();
    return;
  }
  const div = document.createElement('div');
  div.className = `line ${line.kind || 'out'}`;
  div.textContent = line.text == null ? '' : String(line.text);
  els.lines.appendChild(div);
  trimLines();
  if (scroll) scrollTerminal();
}

function scrollTerminal(force = false) {
  const el = els.terminal;
  const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  if (force || nearBottom) el.scrollTop = el.scrollHeight;
}

function clearLines() {
  els.lines.replaceChildren();
}

function applyIdentity(data) {
  state.owner = Boolean(data.owner);
  state.user = data.user || {};

  const name = state.user.display_name || state.user.username || 'unknown';
  els.userName.textContent = name;
  if (state.user.avatar_url) {
    els.userAvatar.src = state.user.avatar_url;
    els.userAvatar.classList.remove('hidden');
  } else {
    els.userAvatar.classList.add('hidden');
  }
  els.modePill.textContent = state.owner ? 'OWNER' : 'SPECTATOR';
  els.modePill.classList.toggle('owner', state.owner);
  els.modePill.classList.toggle('spectator', !state.owner);

  els.input.disabled = !state.owner;
  els.sendBtn.disabled = !state.owner;
  els.form.classList.toggle('spectator', !state.owner);
  if (state.owner) {
    els.input.placeholder = 'type a command... (help)';
    els.promptLabel.textContent = `${(state.user.username || 'owner')}@grokbawt:~$`;
  } else {
    els.input.placeholder = 'read-only — spectators watch the live terminal';
    els.promptLabel.textContent = 'spectator@readonly:~$';
    els.input.value = '';
  }

  if (data.multi_user_no_oauth || data.warning) {
    els.warnBar.textContent =
      data.warning ||
      'Per-user identity is unavailable because DISCORD_CLIENT_SECRET is not configured. Everyone is read-only until it is added.';
    els.warnBar.classList.remove('hidden');
  } else {
    els.warnBar.classList.add('hidden');
  }
}

function renderViewers(viewers) {
  const list = Array.isArray(viewers) ? viewers : [];
  const sig = JSON.stringify(list);
  if (sig === state.viewersSig) return;
  state.viewersSig = sig;
  state.viewers = list;
  els.viewerCount.textContent = String(state.viewers.length);
  els.viewers.replaceChildren();
  for (const v of state.viewers) {
    const chip = document.createElement('span');
    chip.className = 'viewer-chip';
    if (v.is_owner) chip.classList.add('owner');
    if (v.anonymous) chip.classList.add('anon');
    const dot = document.createElement('span');
    dot.className = 'v-dot';
    chip.appendChild(dot);
    const label = document.createElement('span');
    const name = v.display_name || v.username || 'spectator';
    label.textContent = v.is_owner ? `${name} (owner)` : v.anonymous ? 'spectator' : name;
    chip.appendChild(label);
    els.viewers.appendChild(chip);
  }
}

function handleMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  switch (msg.type) {
    case 'init': {
      applyIdentity(msg);
      clearLines();
      for (const line of msg.lines || []) addLine(line, { scroll: false });
      renderViewers(msg.viewers || []);
      scrollTerminal(true);
      break;
    }
    case 'lines':
      for (const line of msg.lines || []) addLine(line);
      break;
    case 'clear':
      clearLines();
      break;
    case 'viewers':
      renderViewers(msg.viewers || []);
      break;
    case 'pong':
      break;
    default:
      break;
  }
}

function connectWs() {
  if (!state.token) return;
  if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const url = `${proto}://${location.host}/api/ws?token=${encodeURIComponent(state.token)}`;
  setConn('', 'CONNECTING');
  const ws = new WebSocket(url);
  state.ws = ws;

  ws.addEventListener('open', () => {
    state.wsRetry = 0;
    setConn('ok', 'LIVE');
    startPing();
  });

  ws.addEventListener('message', (ev) => {
    try {
      handleMessage(JSON.parse(ev.data));
    } catch (err) {
      console.warn('bad ws message', err);
    }
  });

  ws.addEventListener('close', () => {
    if (state.ws !== ws) return;
    state.ws = null;
    stopPing();
    setConn('warn', 'DISCONNECTED');
    const delay = Math.min(8000, 600 * Math.pow(1.6, state.wsRetry++));
    setTimeout(() => {
      if (state.token) connectWs();
    }, delay);
  });

  ws.addEventListener('error', () => {
    try {
      ws.close();
    } catch {
      /* ignore */
    }
  });
}

let pingTimer = null;
function startPing() {
  stopPing();
  pingTimer = setInterval(() => {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify({ type: 'ping', t: Date.now() }));
    }
  }, 20000);
}
function stopPing() {
  if (pingTimer) clearInterval(pingTimer);
  pingTimer = null;
}

function startPolling() {
  if (state.pollTimer) clearTimeout(state.pollTimer);
  state.pollTimer = null;
  state.pollSince = -1;
  state.pollErrors = 0;

  const tick = async () => {
    if (!state.token) return;
    let delay = 800;
    try {
      const since = state.pollSince;
      const url = `/api/poll?token=${encodeURIComponent(state.token)}${since >= 0 ? `&since=${since}` : ''}`;
      const { resp, data } = await fetchJson(url, { method: 'GET' }, 7000);
      if (!resp.ok || !data || !data.ok) {
        const err = new Error((data && data.error) || `HTTP ${resp.status}`);
        err.status = resp.status;
        throw err;
      }
      state.pollErrors = 0;
      setConn('ok', 'LIVE');
      if (typeof data.seq === 'number') state.pollSince = data.seq;
      if (data.type === 'init') {
        applyIdentity(data);
        clearLines();
        for (const line of data.lines || []) addLine(line, { scroll: false });
        renderViewers(data.viewers || []);
        scrollTerminal(true);
      } else {
        if (data.cleared) clearLines();
        for (const line of data.lines || []) addLine(line);
        renderViewers(data.viewers || []);
      }
    } catch (err) {
      state.pollErrors += 1;
      setConn('warn', err && err.status === 401 ? 'SESSION EXPIRED' : 'RECONNECTING');
      delay = Math.min(5000, 800 * Math.pow(1.5, state.pollErrors));
    } finally {
      if (state.token) state.pollTimer = setTimeout(tick, delay);
    }
  };
  tick();
}

function stopPolling() {
  if (state.pollTimer) clearTimeout(state.pollTimer);
  state.pollTimer = null;
}

async function sendCommand() {
  if (!state.owner) return;
  const cmd = els.input.value.trim();
  if (!cmd) return;
  const pushHistory = () => {
    if (!state.history.length || state.history[state.history.length - 1] !== cmd) {
      state.history.push(cmd);
    }
    if (state.history.length > 200) state.history.shift();
    state.histIdx = -1;
    state.draft = '';
    els.input.value = '';
  };
  if (state.transport === 'poll') {
    pushHistory();
    try {
      const payload = encodePayload({ type: 'exec', cmd });
      const { resp, data } = await fetchJson(
        `/api/send?token=${encodeURIComponent(state.token)}&payload=${payload}`,
        { method: 'GET' },
        9000
      );
      if (!resp.ok || !data || !data.ok) {
        addLine({ kind: 'err', text: (data && data.error) || `send failed (HTTP ${resp.status})` });
      }
    } catch (err) {
      addLine({ kind: 'err', text: 'send failed — connection error' });
    }
    return;
  }
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: 'exec', cmd }));
    pushHistory();
  } else {
    addLine({ kind: 'err', text: 'not connected — wait for LIVE, then try again' });
  }
}

els.form.addEventListener('submit', (ev) => {
  ev.preventDefault();
  sendCommand();
});

els.input.addEventListener('keydown', (ev) => {
  if (!state.owner) return;
  if (ev.key === 'ArrowUp') {
    if (!state.history.length) return;
    ev.preventDefault();
    if (state.histIdx === -1) {
      state.draft = els.input.value;
      state.histIdx = state.history.length - 1;
    } else if (state.histIdx > 0) {
      state.histIdx -= 1;
    }
    els.input.value = state.history[state.histIdx] || '';
    setTimeout(() => els.input.setSelectionRange(els.input.value.length, els.input.value.length), 0);
  } else if (ev.key === 'ArrowDown') {
    if (state.histIdx === -1) return;
    ev.preventDefault();
    if (state.histIdx < state.history.length - 1) {
      state.histIdx += 1;
      els.input.value = state.history[state.histIdx] || '';
    } else {
      state.histIdx = -1;
      els.input.value = state.draft || '';
    }
  } else if (ev.key === 'l' && ev.ctrlKey) {
    ev.preventDefault();
    clearLines();
  }
});

// Focus input when owner clicks terminal (but not when interacting with dashboard cards).
els.terminal.addEventListener('click', (ev) => {
  if (!state.owner) return;
  if (ev.target && ev.target.closest && ev.target.closest('.recon-line-wrap')) return;
  els.input.focus();
});

function startBoot() {
  els.bootRetry.addEventListener('click', () => location.reload());
}

async function boot() {
  startBoot();
  try {
    els.bootMsg.textContent = 'LOADING CONFIG';
    const { resp, data } = await fetchJson('/api/config', {}, 8000);
    if (!resp.ok || !data.ok) throw new Error('config endpoint unavailable');
    state.cfg = data;

    if (isEmbedded) {
      els.bootMsg.textContent = 'CONNECTING TO DISCORD';
      state.sdk = await initSdk();
    }

    els.bootMsg.textContent = state.cfg.oauth_enabled ? 'AUTHORIZING' : 'VERIFYING SESSION';
    const session = await establishSession();
    state.token = session.token;

    applyIdentity(session);
    els.boot.classList.add('hidden');
    els.app.classList.remove('hidden');
    els.footerRight.textContent = `activity backend v${session.version || state.cfg.version || '?'}`;

    if (/(^|\.)discordsays\.com$/i.test(location.hostname)) {
      state.transport = 'poll';
      startPolling();
    } else {
      state.transport = 'ws';
      connectWs();
    }
    if (state.owner) setTimeout(() => els.input.focus(), 150);
  } catch (err) {
    console.error('boot failed', err);
    let detail = err.message || String(err);
    if (err.code === 'instance_not_found') {
      detail += '\n\nClose this Activity and launch it again from Discord.';
    } else if (err.code === 'missing_instance' || err.code === 'bad_request') {
      detail +=
        '\n\nThis page must be launched INSIDE Discord, not opened directly in a browser.' +
        '\nOpen the GrokBawt bot profile in Discord and click Launch Activity.';
    }
    showBootError('FAILED TO START GROKBAWT CLI', detail);
  }
}

boot();
