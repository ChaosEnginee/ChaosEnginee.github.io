// Structured OSINT recon dashboard renderer for GrokBawt Activity.

const TYPE_META = {
  user: { glyph: '@', label: 'USER' },
  member: { glyph: '@', label: 'MEMBER' },
  guild: { glyph: '▣', label: 'GUILD' },
  channel: { glyph: '#', label: 'CHANNEL' },
  fact: { glyph: '✦', label: 'FACT' },
  episode: { glyph: '▤', label: 'EPISODE' },
  message: { glyph: '✉', label: 'MESSAGE' },
  relationship: { glyph: '⇄', label: 'RELATION' },
  character: { glyph: '☺', label: 'CHARACTER' },
  case: { glyph: '⚖', label: 'CASE' },
  evidence: { glyph: '⚑', label: 'EVIDENCE' },
  audit: { glyph: '⌘', label: 'AUDIT' },
  api_key: { glyph: '⚿', label: 'API KEY' },
  topup: { glyph: '₿', label: 'TOPUP' },
  perk: { glyph: '★', label: 'PERK' },
  rp_partner: { glyph: '♥', label: 'RP PARTNER' },
  rp_session: { glyph: '♡', label: 'RP SESSION' },
  activity: { glyph: '◉', label: 'ACTIVITY' },
};

const SENSITIVE_IDS = new Set(['api_keys', 'topups', 'rp_partners', 'rp_sessions', 'audit']);

const SECTION_TAB = {
  users: 'social',
  members: 'social',
  relationships: 'social',
  activity: 'social',
  guilds: 'discord',
  channels: 'discord',
  messages: 'timeline',
  episodes: 'timeline',
  facts: 'timeline',
  audit: 'api',
  api_keys: 'api',
  topups: 'api',
  perks: 'api',
  rp_partners: 'api',
  rp_sessions: 'api',
  cases: 'api',
  evidence: 'api',
  characters: 'api',
};

const TAB_DEFS = [
  { id: 'target', label: 'Target', ids: [] },
  { id: 'timeline', label: 'Timeline', ids: ['messages', 'episodes', 'facts'] },
  { id: 'social', label: 'Social Graph', ids: ['users', 'members', 'relationships', 'activity'] },
  { id: 'discord', label: 'Discord', ids: ['guilds', 'channels', 'members'] },
  {
    id: 'api',
    label: 'API / RP',
    ids: ['audit', 'api_keys', 'topups', 'perks', 'rp_partners', 'rp_sessions', 'cases', 'evidence', 'characters'],
  },
  { id: 'overview', label: 'Overview', ids: [] },
];

const TAB_BY_ID = Object.fromEntries(TAB_DEFS.map((t) => [t.id, t]));

function h(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function safeHttpUrl(url) {
  const s = String(url || '').trim();
  return /^https?:\/\//i.test(s) ? s : '';
}

function initials(name) {
  const clean = String(name || '?').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

function hueFor(text) {
  let hsh = 0;
  const s = String(text || '?');
  for (let i = 0; i < s.length; i += 1) {
    hsh = (hsh * 31 + s.charCodeAt(i)) % 360;
  }
  return hsh;
}

function discordDefaultAvatar(id) {
  try {
    const n = BigInt(String(id));
    const idx = Number(n % 5n);
    return `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
  } catch {
    return '';
  }
}

export async function copyText(text) {
  const value = String(text == null ? '' : text);
  try {
    if (navigator.clipboard && window.isSecureContext !== false) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return Boolean(ok);
  } catch {
    return false;
  }
}

function downloadText(filename, text, mime) {
  try {
    const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      try {
        document.body.removeChild(a);
      } catch {
        /* ignore */
      }
      URL.revokeObjectURL(url);
    }, 1500);
    return true;
  } catch {
    return false;
  }
}

function makeAvatar(opts) {
  const wrap = h('div', 'recon-avatar');
  const name = opts.name || opts.id || '?';
  const setFallback = () => {
    wrap.replaceChildren(h('span', 'recon-avatar-initials', initials(name)));
    wrap.style.background = `hsl(${hueFor(name)} 55% 22%)`;
    wrap.style.borderColor = `hsl(${hueFor(name)} 65% 42%)`;
  };
  let src = safeHttpUrl(opts.url);
  if (!src && opts.id && /^\d{17,20}$/.test(String(opts.id))) {
    src = discordDefaultAvatar(opts.id);
  }
  if (src) {
    const img = document.createElement('img');
    img.className = 'recon-avatar-img';
    img.alt = '';
    img.loading = 'lazy';
    img.src = src;
    img.addEventListener('error', () => setFallback(), { once: true });
    wrap.appendChild(img);
  } else {
    setFallback();
  }
  return wrap;
}

function makeCopyButton(value, label = 'COPY') {
  const btn = h('button', 'recon-chip-btn recon-copy', label);
  btn.type = 'button';
  btn.title = 'Copy to clipboard';
  btn.addEventListener('click', async (ev) => {
    ev.stopPropagation();
    const ok = await copyText(value);
    const prev = btn.textContent;
    btn.textContent = ok ? 'COPIED' : 'FAILED';
    btn.classList.toggle('ok', ok);
    setTimeout(() => {
      btn.textContent = prev;
      btn.classList.remove('ok');
    }, 1200);
  });
  return btn;
}

function linkifyInto(container, text) {
  const s = String(text || '');
  const rx = /(https?:\/\/[^\s<>"']+)/g;
  let last = 0;
  let m;
  while ((m = rx.exec(s))) {
    if (m.index > last) container.appendChild(document.createTextNode(s.slice(last, m.index)));
    const raw = m[1];
    const trailing = raw.match(/[.,;:!?)\]]+$/);
    const url = trailing ? raw.slice(0, -trailing[0].length) : raw;
    const tail = trailing ? trailing[0] : '';
    const safe = safeHttpUrl(url);
    if (safe) {
      const a = document.createElement('a');
      a.className = 'recon-inline-link';
      a.href = safe;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = url;
      container.appendChild(a);
    } else {
      container.appendChild(document.createTextNode(url));
    }
    if (tail) container.appendChild(document.createTextNode(tail));
    last = m.index + raw.length;
  }
  if (last < s.length) container.appendChild(document.createTextNode(s.slice(last)));
}

function renderItem(item, opts = {}) {
  const type = TYPE_META[item.type] ? item.type : 'fact';
  const meta = TYPE_META[type];
  const row = h('div', `recon-item recon-type-${type}`);

  const avatarOpts = {
    name: item.title || item.subtitle || '?',
    id: item.copy || item.user_id || '',
    url: item.avatar || '',
  };
  row.appendChild(makeAvatar(avatarOpts));

  const main = h('div', 'recon-item-main');
  const head = h('div', 'recon-item-head');
  head.appendChild(h('span', 'recon-item-type', meta.label));
  const title = h('span', 'recon-item-title');
  title.textContent = item.title || '(untitled)';
  head.appendChild(title);
  if (item.ts) head.appendChild(h('span', 'recon-item-ts', item.ts));
  main.appendChild(head);

  if (item.subtitle) {
    const sub = h('div', 'recon-item-sub');
    sub.textContent = item.subtitle;
    main.appendChild(sub);
  }

  if (item.body) {
    const body = h('div', 'recon-item-body');
    linkifyInto(body, item.body);
    if (String(item.body).length > 280) {
      body.classList.add('clamped');
      const more = h('button', 'recon-more', 'show more');
      more.type = 'button';
      more.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const clamped = body.classList.toggle('clamped');
        more.textContent = clamped ? 'show more' : 'show less';
      });
      main.appendChild(body);
      main.appendChild(more);
    } else {
      main.appendChild(body);
    }
  }

  const chips = Array.isArray(item.chips) ? item.chips.filter(Boolean) : [];
  if (chips.length) {
    const chipRow = h('div', 'recon-chips');
    for (const chip of chips) {
      chipRow.appendChild(h('span', 'recon-chip', chip));
    }
    main.appendChild(chipRow);
  }

  const actions = h('div', 'recon-item-actions');
  const links = Array.isArray(item.links) ? item.links : [];
  for (const link of links) {
    const url = safeHttpUrl(link && link.url);
    if (!url) continue;
    const a = document.createElement('a');
    a.className = 'recon-link-btn';
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = link.label || 'OPEN';
    a.addEventListener('click', (ev) => ev.stopPropagation());
    actions.appendChild(a);
  }
  if (item.copy) {
    actions.appendChild(makeCopyButton(item.copy, opts.copyLabel || 'COPY'));
  }
  if (actions.childElementCount) main.appendChild(actions);

  row.appendChild(main);
  return row;
}

function renderItemList(items, opts = {}) {
  const list = h('div', 'recon-items');
  if (!items || !items.length) {
    list.appendChild(h('div', 'recon-empty', opts.empty || 'no items'));
    return list;
  }
  for (const item of items) list.appendChild(renderItem(item, opts));
  return list;
}

function renderSection(sec) {
  const wrap = h('div', 'recon-section');
  wrap.dataset.section = sec.id;
  const body = h('div', 'recon-sec-body');

  const head = h('button', 'recon-sec-head');
  head.type = 'button';
  const chev = h('span', 'recon-chev', '▾');
  head.appendChild(chev);
  head.appendChild(h('span', 'recon-sec-title', sec.title || sec.id));
  head.appendChild(h('span', 'recon-sec-count', String(sec.total != null ? sec.total : (sec.items || []).length)));
  if (sec.sensitive || sec.redacted) head.appendChild(h('span', 'recon-sec-lock', '🔒'));
  if (sec.total > sec.shown && !sec.redacted) {
    head.appendChild(h('span', 'recon-sec-sub', `showing ${sec.shown}`));
  }
  head.addEventListener('click', (ev) => {
    ev.stopPropagation();
    wrap.classList.toggle('collapsed');
    chev.textContent = wrap.classList.contains('collapsed') ? '▸' : '▾';
  });
  wrap.appendChild(head);

  if (sec.redacted) {
    const note = h(
      'div',
      'recon-note locked',
      `🔒 ${sec.note || 'restricted to the GrokBawt owner'} — available in the owner view only.`
    );
    body.appendChild(note);
  } else if (Array.isArray(sec.items) && sec.items.length) {
    body.appendChild(renderItemList(sec.items));
  } else if (Array.isArray(sec.lines) && sec.lines.length) {
    const pre = h('pre', 'recon-pre', sec.lines.join('\n'));
    body.appendChild(pre);
  } else {
    body.appendChild(h('div', 'recon-empty', 'no matches in this source'));
  }
  wrap.appendChild(body);
  return wrap;
}

function renderServerRows(servers, sourceLabel) {
  const list = h('div', 'recon-items');
  if (!servers || !servers.length) {
    list.appendChild(h('div', 'recon-empty', 'no indexed servers'));
    return list;
  }
  for (const s of servers) {
    const title = s.guild_name || s.guild_id || 'server';
    const sub = `${s.guild_id || ''}${s.username ? ` · @${s.username}` : ''}${s.nick ? ` · nick ${s.nick}` : ''}`;
    const roles = Array.isArray(s.roles) ? s.roles : [];
    const item = {
      type: 'guild',
      title,
      subtitle: sub,
      chips: [
        ...(s.source ? [s.source === 'live' ? 'live membership' : 'indexed membership'] : [sourceLabel].filter(Boolean)),
        ...(s.joined_at ? [`joined ${s.joined_at}`] : []),
        ...(s.is_bot ? ['bot'] : []),
        ...roles.slice(0, 8),
      ],
      copy: s.guild_id || '',
      links: s.guild_id ? [{ label: 'Discord server', url: `https://discord.com/channels/${s.guild_id}` }] : [],
    };
    list.appendChild(renderItem(item));
  }
  return list;
}

function renderTarget(data, line) {
  const wrap = h('div', 'recon-target');
  const t = data.target;
  const live = data.live;
  const redacted = Boolean(data.redacted);
  const uid = (t && t.uid) || (live && live.uid) || data.target_uid || '';
  const liveProf = live && live.profile;

  if (!t && !liveProf && !(live && live.profile_status)) {
    wrap.appendChild(h('div', 'recon-empty', 'No specific target resolved. Try an exact username or a Discord user ID.'));
    return wrap;
  }

  // ── hero card ──
  const name = (t && t.names && t.names[0]) || (liveProf && (liveProf.global_name || liveProf.username)) || uid || 'target';
  const hero = h('div', 'recon-hero');
  hero.appendChild(
    makeAvatar({
      name,
      id: uid,
      url: (liveProf && liveProf.avatar_url) || '',
    })
  );
  const heroMain = h('div', 'recon-hero-main');
  const heroTitle = h('div', 'recon-hero-title');
  heroTitle.appendChild(h('span', 'recon-hero-name', name));
  if (liveProf && liveProf.username) heroTitle.appendChild(h('span', 'recon-handle', `@${liveProf.username}`));
  if (liveProf && liveProf.global_name && liveProf.global_name !== name) {
    heroTitle.appendChild(h('span', 'recon-hero-global', liveProf.global_name));
  }
  heroMain.appendChild(heroTitle);
  if (t && Array.isArray(t.names) && t.names.length > 1) {
    const aka = h('div', 'recon-hero-aka', 'also known as: ' + t.names.slice(1).join(' · '));
    heroMain.appendChild(aka);
  }
  const heroChips = h('div', 'recon-chips');
  if (uid) {
    heroChips.appendChild(h('span', 'recon-chip strong', `ID ${uid}`));
    if (uid) heroChips.appendChild(makeCopyButton(uid, 'COPY ID'));
  }
  if (liveProf) {
    if (liveProf.bot) heroChips.appendChild(h('span', 'recon-chip warn', 'BOT'));
    if (liveProf.system) heroChips.appendChild(h('span', 'recon-chip warn', 'SYSTEM'));
    if (liveProf.public_flags) heroChips.appendChild(h('span', 'recon-chip', `flags ${liveProf.public_flags}`));
    if (liveProf.created) heroChips.appendChild(h('span', 'recon-chip', `account created ${liveProf.created}`));
    if (liveProf.age) heroChips.appendChild(h('span', 'recon-chip', `age ${liveProf.age}`));
  }
  const profileUrl = uid ? `https://discord.com/users/${uid}` : '';
  if (profileUrl) {
    const a = document.createElement('a');
    a.className = 'recon-link-btn';
    a.href = profileUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = 'OPEN DISCORD PROFILE';
    a.addEventListener('click', (ev) => ev.stopPropagation());
    heroChips.appendChild(a);
  }
  heroMain.appendChild(heroChips);
  hero.appendChild(heroMain);
  wrap.appendChild(hero);

  // ── memory / activity ──
  if (t) {
    if (t.activity) {
      const grid = h('div', 'recon-stat-grid');
      const stats = [
        ['MESSAGES', t.activity.msg_count],
        ['CHARS', t.activity.char_count],
        ['FIRST SEEN', t.activity.first_seen || '—'],
        ['LAST SEEN', t.activity.last_seen || '—'],
      ];
      if (t.memory) {
        stats.push(['FACTS', t.memory.facts]);
        stats.push(['EPISODES', t.memory.episodes]);
        stats.push(['RELATIONSHIPS', t.memory.relationships]);
        stats.push(['INDEXED MSGS', t.memory.messages]);
      }
      for (const [label, value] of stats) {
        const tile = h('div', 'recon-stat');
        tile.appendChild(h('div', 'recon-stat-label', label));
        tile.appendChild(h('div', 'recon-stat-value', value == null ? '—' : value));
        grid.appendChild(tile);
      }
      wrap.appendChild(grid);
    }
    if (t.activity && t.activity.summary) {
      const block = h('div', 'recon-text-block');
      block.appendChild(h('div', 'recon-block-title', 'SUMMARY'));
      block.appendChild(h('div', 'recon-block-text', t.activity.summary));
      wrap.appendChild(block);
    }
    if (t.activity && t.activity.profile) {
      const block = h('div', 'recon-text-block');
      block.appendChild(h('div', 'recon-block-title', 'PROFILE JSON'));
      block.appendChild(h('pre', 'recon-pre small', t.activity.profile));
      wrap.appendChild(block);
    }
    if (Array.isArray(t.top_facts) && t.top_facts.length) {
      wrap.appendChild(h('div', 'recon-block-title spaced', 'TOP FACTS'));
      const list = h('div', 'recon-items');
      for (const f of t.top_facts) {
        list.appendChild(
          renderItem({
            type: 'fact',
            title: `[${f.category || 'other'}] ${f.fact || ''}`,
            subtitle: `importance ${Number(f.importance || 0).toFixed(2)}`,
            copy: f.fact || '',
          })
        );
      }
      wrap.appendChild(list);
    }
  }

  // ── indexed servers ──
  if (t) {
    wrap.appendChild(h('div', 'recon-block-title spaced', `INDEXED SERVERS (${(t.servers || []).length})`));
    wrap.appendChild(renderServerRows(t.servers || [], 'indexed'));
  }

  // ── live shared servers ──
  if (live) {
    if (liveProf) {
      wrap.appendChild(
        h(
          'div',
          'recon-note',
          `LIVE DISCORD profile fetched — shared with bot: ${(live.servers || []).length} server(s).`
        )
      );
    } else if (live.profile_status) {
      wrap.appendChild(h('div', 'recon-note', `Live Discord profile lookup unavailable (HTTP ${live.profile_status}).`));
    }
    if (Array.isArray(live.servers) && live.servers.length) {
      wrap.appendChild(h('div', 'recon-block-title spaced', `SHARED SERVERS (live) (${live.servers.length})`));
      wrap.appendChild(renderServerRows(live.servers, 'live'));
    }
  }

  // ── extras: perks / character / rp / api ──
  if (t) {
    const extras = h('div', 'recon-extras');
    if (Array.isArray(t.perks) && t.perks.length) {
      const card = h('div', 'recon-extra-card');
      card.appendChild(h('div', 'recon-block-title', 'PERKS'));
      const chips = h('div', 'recon-chips');
      for (const p of t.perks) chips.appendChild(h('span', 'recon-chip', p));
      card.appendChild(chips);
      extras.appendChild(card);
    }
    if (t.character) {
      const c = t.character;
      const card = h('div', 'recon-extra-card');
      card.appendChild(h('div', 'recon-block-title', 'CHARACTER'));
      card.appendChild(h('div', 'recon-extra-title', `${c.name || '?'} — ${c.title || ''}`));
      const chips = h('div', 'recon-chips');
      if (c.archetype) chips.appendChild(h('span', 'recon-chip', c.archetype));
      if (c.style) chips.appendChild(h('span', 'recon-chip', c.style));
      card.appendChild(chips);
      if (c.bio) card.appendChild(h('div', 'recon-item-body', c.bio));
      extras.appendChild(card);
    }
    if (t.rp) {
      const r = t.rp;
      const card = h('div', 'recon-extra-card');
      card.appendChild(h('div', 'recon-block-title', 'RP CONFIG'));
      const chips = h('div', 'recon-chips');
      for (const [k, v] of Object.entries(r)) {
        if (v !== null && v !== undefined && v !== '') chips.appendChild(h('span', 'recon-chip', `${k}=${v}`));
      }
      card.appendChild(chips);
      extras.appendChild(card);
    } else if (redacted) {
      const card = h('div', 'recon-extra-card locked');
      card.appendChild(h('div', 'recon-block-title', 'RP CONFIG'));
      card.appendChild(h('div', 'recon-note locked', '🔒 restricted to the GrokBawt owner'));
      extras.appendChild(card);
    }
    if (t.api) {
      const a = t.api;
      const card = h('div', 'recon-extra-card');
      card.appendChild(h('div', 'recon-block-title', 'GROKAPI'));
      const chips = h('div', 'recon-chips');
      chips.appendChild(h('span', 'recon-chip', `${a.audit_actions || 0} audit actions`));
      if (a.key) {
        chips.appendChild(h('span', 'recon-chip', `key ${a.key.key_prefix || '?'}`));
        chips.appendChild(h('span', 'recon-chip', `balance ${a.key.balance}`));
        chips.appendChild(h('span', 'recon-chip', `spent ${a.key.total_spent}`));
        chips.appendChild(h('span', 'recon-chip', `active ${a.key.is_active}`));
      }
      card.appendChild(chips);
      extras.appendChild(card);
    } else if (redacted) {
      const card = h('div', 'recon-extra-card locked');
      card.appendChild(h('div', 'recon-block-title', 'GROKAPI / API KEYS'));
      card.appendChild(h('div', 'recon-note locked', '🔒 restricted to the GrokBawt owner'));
      extras.appendChild(card);
    }
    if (extras.childElementCount) wrap.appendChild(extras);
  }
  return wrap;
}

function timelineItems(data) {
  const secMap = new Map((data.sections || []).map((s) => [s.id, s]));
  const out = [];
  for (const id of ['messages', 'episodes', 'facts']) {
    const sec = secMap.get(id);
    if (!sec || sec.redacted) continue;
    for (const item of sec.items || []) out.push(item);
  }
  out.sort((a, b) => {
    const ta = a.ts || '';
    const tb = b.ts || '';
    if (!ta && !tb) return 0;
    if (!ta) return 1;
    if (!tb) return -1;
    return tb.localeCompare(ta);
  });
  return out;
}

function tabHasContent(tabId, data) {
  const secMap = new Map((data.sections || []).map((s) => [s.id, s]));
  if (tabId === 'target') {
    return Boolean(data.target || (data.live && (data.live.profile || data.live.profile_status)));
  }
  if (tabId === 'overview') return true;
  const def = TAB_BY_ID[tabId];
  if (!def) return false;
  if (def.ids.some((id) => secMap.has(id))) return true;
  if (tabId === 'discord' && (data.live_members || []).length) return true;
  if (tabId === 'social' && (data.live_members || []).length) return true;
  return false;
}

function tabCount(tabId, data) {
  const secMap = new Map((data.sections || []).map((s) => [s.id, s]));
  if (tabId === 'target') {
    if (!data.target && !(data.live && data.live.profile)) return 0;
    const liveServers = data.live && Array.isArray(data.live.servers) ? data.live.servers.length : 0;
    return 1 + liveServers;
  }
  if (tabId === 'overview') return 0;
  const def = TAB_BY_ID[tabId];
  if (!def) return 0;
  let total = 0;
  for (const id of def.ids) {
    const sec = secMap.get(id);
    if (sec && !sec.redacted) total += Number(sec.total || 0);
  }
  if (tabId === 'discord' || tabId === 'social') total += (data.live_members || []).length;
  return total;
}

function hasRedactedSections(data) {
  if (data.redacted) return true;
  return (data.sections || []).some((s) => s.redacted);
}

function renderOverview(data, jumpTo) {
  const wrap = h('div', 'recon-overview');
  const summary = data.summary || {};
  const tiles = h('div', 'recon-stat-grid');
  const statDefs = [
    ['TOTAL HITS', summary.total_hits != null ? summary.total_hits : 0],
    ['SOURCES WITH HITS', `${summary.with_hits != null ? summary.with_hits : 0}/${summary.source_count != null ? summary.source_count : 0}`],
    ['LIVE DISCORD', summary.live_summary || 'n/a'],
  ];
  if (data.target_uid) statDefs.push(['TARGET UID', data.target_uid]);
  for (const [label, value] of statDefs) {
    const tile = h('div', 'recon-stat');
    tile.appendChild(h('div', 'recon-stat-label', label));
    if (label === 'TARGET UID') {
      const val = h('div', 'recon-stat-value');
      val.appendChild(h('span', '', value));
      val.appendChild(makeCopyButton(value, 'COPY'));
      tile.appendChild(val);
    } else {
      tile.appendChild(h('div', 'recon-stat-value', value));
    }
    tiles.appendChild(tile);
  }
  wrap.appendChild(tiles);

  if (data.redacted) {
    wrap.appendChild(
      h(
        'div',
        'recon-note locked',
        '🔒 Spectator view: API keys/balances, topups, audit log, and RP metadata are redacted.'
      )
    );
  }

  const counts = Array.isArray(summary.counts) ? summary.counts : [];
  if (counts.length) {
    wrap.appendChild(h('div', 'recon-block-title spaced', 'HIT COUNTS BY SOURCE'));
    const grid = h('div', 'recon-count-grid');
    for (const c of counts) {
      const redacted = Boolean(c.redacted) || (data.redacted && SENSITIVE_IDS.has(c.key));
      const tile = h('button', `recon-count-tile${c.total ? ' has-hits' : ''}${redacted ? ' locked' : ''}`);
      tile.type = 'button';
      tile.appendChild(h('span', 'recon-count-key', c.key));
      tile.appendChild(h('span', 'recon-count-val', redacted ? '🔒' : String(c.total || 0)));
      tile.addEventListener('click', (ev) => {
        ev.stopPropagation();
        jumpTo(c.key);
      });
      grid.appendChild(tile);
    }
    wrap.appendChild(grid);
  }

  const sections = data.sections || [];
  if (sections.length) {
    wrap.appendChild(h('div', 'recon-block-title spaced', 'SECTIONS'));
    const list = h('div', 'recon-jump-list');
    for (const sec of sections) {
      const btn = h('button', 'recon-jump-btn');
      btn.type = 'button';
      btn.appendChild(h('span', 'recon-jump-title', sec.title || sec.id));
      btn.appendChild(
        h('span', 'recon-jump-count', sec.redacted ? '🔒 restricted' : `${sec.total} match${sec.total === 1 ? '' : 'es'}`)
      );
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        jumpTo(sec.id);
      });
      list.appendChild(btn);
    }
    wrap.appendChild(list);
  }

  if (!counts.length && !sections.length && !data.target_uid) {
    wrap.appendChild(h('div', 'recon-empty', 'No matches found in any indexed source.'));
  }
  return wrap;
}

function toMarkdown(data, line) {
  const lines = [];
  lines.push(`# OSINT Recon — \`${data.query || ''}\``);
  lines.push('');
  if (Array.isArray(data.meta) && data.meta.length) lines.push(`- **meta:** ${data.meta.join(' | ')}`);
  if (Array.isArray(data.filters) && data.filters.length) lines.push(`- **filters:** ${data.filters.join(' | ')}`);
  if (data.redacted) lines.push('- **note:** spectator view — sensitive sections redacted');
  lines.push('');
  if (data.target) {
    const t = data.target;
    lines.push('## Target');
    if (Array.isArray(t.names) && t.names.length) lines.push(`- **names:** ${t.names.join(', ')}`);
    if (t.uid) lines.push(`- **user id:** ${t.uid}`);
    if (t.activity) {
      lines.push(
        `- **activity:** ${t.activity.msg_count || 0} msgs / ${t.activity.char_count || 0} chars` +
          `${t.activity.first_seen ? ` · first ${t.activity.first_seen}` : ''}` +
          `${t.activity.last_seen ? ` · last ${t.activity.last_seen}` : ''}`
      );
      if (t.activity.summary) lines.push(`- **summary:** ${t.activity.summary}`);
    }
    if (t.memory) {
      lines.push(
        `- **memory:** ${t.memory.facts} facts · ${t.memory.episodes} episodes · ` +
          `${t.memory.messages} messages · ${t.memory.relationships} relationships`
      );
    }
    if (Array.isArray(t.top_facts)) {
      for (const f of t.top_facts) {
        lines.push(`  - [${f.category || 'other'}] (${Number(f.importance || 0).toFixed(2)}) ${f.fact}`);
      }
    }
    if (Array.isArray(t.servers) && t.servers.length) {
      lines.push('- **indexed servers:**');
      for (const s of t.servers) {
        lines.push(`  - ${s.guild_name || s.guild_id} (${s.guild_id}) @${s.username || ''}${s.nick ? ` nick ${s.nick}` : ''}`);
      }
    }
    if (t.perks && t.perks.length) lines.push(`- **perks:** ${t.perks.join(', ')}`);
    if (t.character) lines.push(`- **character:** ${t.character.name || ''} — ${t.character.title || ''}`);
    if (t.rp) lines.push(`- **rp:** ${JSON.stringify(t.rp)}`);
    if (t.api) lines.push(`- **grokapi:** ${JSON.stringify(t.api)}`);
    lines.push('');
  }
  if (data.live && data.live.profile) {
    const p = data.live.profile;
    lines.push('## Live Discord');
    lines.push(`- **profile:** @${p.username}${p.global_name ? ` (${p.global_name})` : ''} — id ${p.id}`);
    if (p.avatar_url) lines.push(`- **avatar:** ${p.avatar_url}`);
    if (p.created) lines.push(`- **created:** ${p.created} (${p.age || ''})`);
    const servers = data.live.servers || [];
    if (servers.length) {
      lines.push('- **shared servers:**');
      for (const s of servers) lines.push(`  - ${s.guild_name} (${s.guild_id}) joined ${s.joined_at || '?'}`);
    }
    lines.push('');
  }
  const liveMembers = data.live_members || [];
  if (liveMembers.length) {
    lines.push('## Live Discord Member Matches');
    for (const m of liveMembers) lines.push(`- **${m.title}** — ${m.subtitle || ''} (${(m.chips || []).join(', ')})`);
    lines.push('');
  }
  const summary = data.summary || {};
  lines.push('## Hit Summary');
  lines.push(
    `- ${summary.with_hits || 0}/${summary.source_count || 0} sources · ${summary.total_hits || 0} total matches` +
      `${summary.live_summary ? ` · live: ${summary.live_summary}` : ''}`
  );
  lines.push('');
  for (const sec of data.sections || []) {
    lines.push(`## ${sec.title || sec.id} (${sec.total || 0})`);
    if (sec.redacted) {
      lines.push('_🔒 redacted in spectator view (restricted to the GrokBawt owner)._');
    } else if (Array.isArray(sec.items) && sec.items.length) {
      for (const item of sec.items) {
        let bullet = `- **${item.title || ''}**${item.subtitle ? ` — ${item.subtitle}` : ''}`;
        if (item.ts) bullet += ` (${item.ts})`;
        lines.push(bullet);
        if (item.body) lines.push(`  - ${String(item.body).replace(/\n/g, ' ')}`);
        if (item.chips && item.chips.length) lines.push(`  - _${item.chips.join(' · ')}_`);
        for (const link of item.links || []) {
          if (link && link.url) lines.push(`  - [${link.label || 'link'}](${link.url})`);
        }
      }
    } else if (Array.isArray(sec.lines) && sec.lines.length) {
      lines.push('```');
      lines.push(...sec.lines);
      lines.push('```');
    } else {
      lines.push('_no items_');
    }
    lines.push('');
  }
  if (line && line.text) {
    lines.push('---');
    lines.push('');
    lines.push('```');
    lines.push(line.text);
    lines.push('```');
  }
  return lines.join('\n');
}

function toJson(data, line) {
  return JSON.stringify(
    {
      exported_at: new Date().toISOString(),
      ...data,
      text: line && line.text ? line.text : undefined,
    },
    null,
    2
  );
}

function showToast(card, msg) {
  let toast = card.querySelector('.recon-toast');
  if (!toast) {
    toast = h('div', 'recon-toast');
    card.appendChild(toast);
  }
  toast.textContent = msg;
  toast.classList.add('show');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => toast.classList.remove('show'), 2200);
}

export function buildReconCard(line, opts = {}) {
  const data = (line && line.data) || {};
  const card = h('div', 'recon-card');
  card.dataset.query = data.query || '';

  // ── header ──
  const head = h('div', 'recon-head');
  const titleWrap = h('div', 'recon-title-wrap');
  const titleRow = h('div', 'recon-title-row');
  titleRow.appendChild(h('span', 'recon-badge', 'OSINT'));
  titleRow.appendChild(h('span', 'recon-title', 'RECON DASHBOARD'));
  titleWrap.appendChild(titleRow);
  const queryRow = h('div', 'recon-query-row');
  queryRow.appendChild(h('span', 'recon-query-label', 'query'));
  queryRow.appendChild(h('code', 'recon-query', data.query || ''));
  titleWrap.appendChild(queryRow);
  head.appendChild(titleWrap);

  const actions = h('div', 'recon-actions');
  const btnJson = h('button', 'recon-btn', 'EXPORT JSON');
  btnJson.type = 'button';
  const btnMd = h('button', 'recon-btn', 'EXPORT MD');
  btnMd.type = 'button';
  const btnRaw = h('button', 'recon-btn', 'RAW');
  btnRaw.type = 'button';
  const btnCollapse = h('button', 'recon-btn', 'COLLAPSE');
  btnCollapse.type = 'button';
  for (const b of [btnJson, btnMd, btnRaw, btnCollapse]) {
    b.addEventListener('click', (ev) => ev.stopPropagation());
    actions.appendChild(b);
  }
  head.appendChild(actions);
  card.appendChild(head);

  // ── meta row + spectator banner ──
  const metaRow = h('div', 'recon-meta');
  for (const m of data.meta || []) metaRow.appendChild(h('span', 'recon-chip dim', m));
  for (const f of data.filters || []) metaRow.appendChild(h('span', 'recon-chip filter', f));
  const summary = data.summary || {};
  metaRow.appendChild(
    h(
      'span',
      'recon-chip strong',
      `${summary.with_hits || 0}/${summary.source_count || 0} sources · ${summary.total_hits || 0} hits`
    )
  );
  if (summary.live_summary) metaRow.appendChild(h('span', 'recon-chip live', `live: ${summary.live_summary}`));
  if (data.redacted || hasRedactedSections(data)) {
    metaRow.appendChild(h('span', 'recon-chip locked', '🔒 sensitive sections redacted for spectators'));
  }
  card.appendChild(metaRow);

  // ── tabs ──
  const tabsBar = h('div', 'recon-tabs');
  const tabBody = h('div', 'recon-tab-body');
  const secMap = new Map((data.sections || []).map((s) => [s.id, s]));
  const renderedTabs = {};

  function switchTab(tabId, sectionId) {
    for (const b of tabsBar.querySelectorAll('.recon-tab')) {
      b.classList.toggle('active', b.dataset.tab === tabId);
    }
    tabBody.replaceChildren();
    if (!renderedTabs[tabId]) {
      renderedTabs[tabId] = renderTab(tabId);
    }
    tabBody.appendChild(renderedTabs[tabId]);
    if (sectionId) {
      const el = tabBody.querySelector(`[data-section="${sectionId}"]`);
      if (el) {
        el.classList.remove('collapsed');
        const chev = el.querySelector('.recon-chev');
        if (chev) chev.textContent = '▾';
        el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        el.classList.add('recon-flash');
        setTimeout(() => el.classList.remove('recon-flash'), 1000);
      }
    }
  }

  function jumpToSection(secId) {
    const tabId = SECTION_TAB[secId] || 'api';
    if (secId === 'live_members') {
      switchTab('discord', null);
      return;
    }
    switchTab(tabId, secId);
  }

  function renderIds(ids, opts2 = {}) {
    const box = h('div', 'recon-tab-stack');
    let any = false;
    for (const id of ids) {
      const sec = secMap.get(id);
      if (!sec) continue;
      any = true;
      box.appendChild(renderSection(sec));
    }
    if (opts2.liveMembers) {
      const members = data.live_members || [];
      if (members.length) {
        any = true;
        box.appendChild(
          renderSection({
            id: 'live_members',
            title: 'LIVE DISCORD MEMBER MATCHES',
            total: members.length,
            shown: members.length,
            items: members,
          })
        );
      }
    }
    if (!any) box.appendChild(h('div', 'recon-empty', opts2.empty || 'No data in this view.'));
    return box;
  }

  function renderTab(tabId) {
    if (tabId === 'target') return renderTarget(data, line);
    if (tabId === 'overview') return renderOverview(data, jumpToSection);
    if (tabId === 'timeline') {
      const items = timelineItems(data);
      if (!items.length) return renderIds(['messages', 'episodes', 'facts'], { empty: 'No timeline items.' });
      const wrap = h('div', 'recon-tab-stack');
      const headRow = h('div', 'recon-block-title spaced', `TIMELINE — ${items.length} item(s), newest first`);
      wrap.appendChild(headRow);
      wrap.appendChild(renderItemList(items));
      return wrap;
    }
    if (tabId === 'social') return renderIds(['users', 'members', 'relationships', 'activity'], { liveMembers: true, empty: 'No social graph hits.' });
    if (tabId === 'discord') {
      return renderIds(['guilds', 'channels', 'members'], { liveMembers: true, empty: 'No Discord guild/channel hits.' });
    }
    if (tabId === 'api') {
      const box = renderIds(
        ['audit', 'api_keys', 'topups', 'perks', 'rp_partners', 'rp_sessions', 'cases', 'evidence', 'characters'],
        { empty: 'No API, court, or RP metadata hits.' }
      );
      if (data.redacted) {
        const note = h(
          'div',
          'recon-note locked',
          '🔒 Spectator view — sensitive API/RP sections are restricted to the GrokBawt owner.'
        );
        box.prepend(note);
      }
      return box;
    }
    return h('div', 'recon-empty', 'unknown tab');
  }

  for (const def of TAB_DEFS) {
    const btn = h('button', 'recon-tab');
    btn.type = 'button';
    btn.dataset.tab = def.id;
    btn.appendChild(h('span', 'recon-tab-label', def.label));
    const cnt = tabCount(def.id, data);
    if (def.id === 'api' && hasRedactedSections(data)) {
      btn.appendChild(h('span', 'recon-tab-count locked', '🔒'));
    } else if (cnt > 0 && def.id !== 'overview') {
      btn.appendChild(h('span', 'recon-tab-count', String(cnt)));
    }
    if (!tabHasContent(def.id, data)) btn.classList.add('empty');
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      switchTab(def.id, null);
    });
    tabsBar.appendChild(btn);
  }
  card.appendChild(tabsBar);
  card.appendChild(tabBody);

  // ── raw fallback view ──
  const rawPre = h('pre', 'recon-raw', line && line.text ? line.text : '');
  card.appendChild(rawPre);

  // ── default tab ──
  const defaultOrder = ['target', 'timeline', 'discord', 'social', 'api', 'overview'];
  let defaultTab = 'overview';
  for (const id of defaultOrder) {
    if (id === 'overview') {
      defaultTab = 'overview';
      break;
    }
    if (tabHasContent(id, data) && tabCount(id, data) > 0) {
      defaultTab = id;
      break;
    }
  }
  if (defaultTab === 'target' && !data.target && !(data.live && data.live.profile)) defaultTab = 'overview';
  switchTab(defaultTab, null);

  // ── header actions ──
  btnJson.addEventListener('click', async (ev) => {
    ev.stopPropagation();
    const text = toJson(data, line);
    const copied = await copyText(text);
    const dl = downloadText(`recon-${sanitizeFile(data.query)}.json`, text, 'application/json');
    showToast(card, copied ? 'JSON copied to clipboard' : dl ? 'JSON download requested' : 'JSON export failed');
  });
  btnMd.addEventListener('click', async (ev) => {
    ev.stopPropagation();
    const text = toMarkdown(data, line);
    const copied = await copyText(text);
    const dl = downloadText(`recon-${sanitizeFile(data.query)}.md`, text, 'text/markdown');
    showToast(card, copied ? 'Markdown copied to clipboard' : dl ? 'Markdown download requested' : 'Markdown export failed');
  });
  btnRaw.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const showing = card.classList.toggle('show-raw');
    btnRaw.classList.toggle('active', showing);
    btnRaw.textContent = showing ? 'DASHBOARD' : 'RAW';
  });
  btnCollapse.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const collapsed = card.classList.toggle('collapsed');
    btnCollapse.textContent = collapsed ? 'EXPAND' : 'COLLAPSE';
  });

  const lineWrap = h('div', 'recon-line-wrap');
  lineWrap.appendChild(card);
  return lineWrap;
}

function sanitizeFile(s) {
  return String(s || 'result')
    .replace(/[^a-z0-9_-]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'result';
}
