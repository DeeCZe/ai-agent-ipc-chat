// ============================================================
//  THEME (#2 slice 1) — apply before any first paint
// ============================================================
(function applyInitialTheme() {
  try {
    const t = localStorage.getItem('dashboard_theme');
    if (t === 'light' || t === 'dark') {
      document.documentElement.dataset.theme = t;
    }
  } catch (e) { /* localStorage may be unavailable */ }
})();

function _setThemeGlyph() {
  const btn = document.getElementById('theme-btn');
  if (!btn) return;
  const isLight = document.documentElement.dataset.theme === 'light';
  // ☾ = "you're in dark, click for light"; ☼ = "you're in light, click for dark".
  btn.textContent = isLight ? '☼' : '☾';
  btn.title = isLight
    ? 'Theme: light — click for dark'
    : 'Theme: dark — click for light';
}

function toggleTheme() {
  const cur = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
  const next = cur === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('dashboard_theme', next); } catch (e) {}
  _setThemeGlyph();
  if (typeof toast === 'function') toast('Theme: ' + next, 'success');
}

// ============================================================
//  STATE
// ============================================================
let pools = [];
let selectedPool = null;
let poolDetail = null;
let allMessages = [];
let pinBottom = true;
let messagesPaused = false;
let pausedBufferedCount = 0;
let activeLane = 'all';
let replyContext = null;
let soundEnabled = localStorage.getItem('dashboard_sound_enabled') === '1';
let notifEnabled = (
  localStorage.getItem('dashboard_notif_enabled') === '1' &&
  typeof Notification !== 'undefined' &&
  Notification.permission === 'granted'
);
let authToken = (new URLSearchParams(location.search).get('token')) || localStorage.getItem('dashboard_token') || '';
if (authToken && (new URLSearchParams(location.search).get('token'))) {
  localStorage.setItem('dashboard_token', authToken);
  // Strip token from address bar so it does not stay visible / leak via screenshots
  history.replaceState(null, '', location.pathname);
}
let currentLayout = localStorage.getItem('dashboard_layout') || 'overview';
let currentDensity = localStorage.getItem('dashboard_density') || 'comfort';
let sseConnected = false;
let eventSource = null;
let lastSseEventAt = 0;
let sseReconnectCount = 0;

// Terminal state
const terminals = {};  // key: termId -> { term, fitAddon, ws, readOnly, session, pane }

// Confirm promise
let confirmResolveFn = null;

// ============================================================
//  AUTH
// ============================================================
function getAuthParam() {
  return authToken ? '?token=' + encodeURIComponent(authToken) : '';
}
function getAuthHeader() {
  return authToken ? { 'Authorization': 'Bearer ' + authToken } : {};
}
function submitAuthToken() {
  authToken = document.getElementById('auth-token-input').value.trim();
  if (authToken) {
    localStorage.setItem('dashboard_token', authToken);
    document.getElementById('auth-overlay').classList.remove('active');
    connectSSE();
  }
}
function handle401() {
  // Cookie session expired or never established → bounce to login.
  try { localStorage.removeItem('dashboard_token'); } catch (e) {}
  const next = encodeURIComponent(location.pathname + location.search);
  window.location.replace('/login?next=' + next);
}

async function logout() {
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeader() },
      credentials: 'same-origin'
    });
  } catch (e) {}
  try { localStorage.removeItem('dashboard_token'); } catch (e) {}
  window.location.replace('/login');
}

// On boot: if we still have a legacy ?token= in URL or localStorage but no
// cookie session yet, exchange it for a cookie so refreshes work without it.
(async function upgradeLegacyTokenToCookie() {
  const hasCookieSession = document.cookie.split(';').some(c => c.trim().startsWith('dash_session='));
  if (hasCookieSession) return;
  const tok = authToken;
  if (!tok) return;
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ token: tok, next: location.pathname || '/' })
    });
    if (!res.ok) return;
  } catch (e) {}
})();

// ============================================================
//  API HELPERS
// ============================================================
async function apiFetch(url, opts = {}) {
  const headers = { ...getAuthHeader(), ...(opts.headers || {}) };
  const res = await fetch(url + (url.includes('?') ? '&' : '?') + (authToken ? 'token=' + encodeURIComponent(authToken) : ''), { ...opts, headers });
  if (res.status === 401) { handle401(); throw new Error('Unauthorized'); }
  return res;
}
async function apiJSON(url, opts = {}) {
  const res = await apiFetch(url, opts);
  return res.json();
}
async function apiPost(url, body) {
  return apiFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
}

// ============================================================
//  SSE CONNECTION
// ============================================================
function connectSSE() {
  if (eventSource) { eventSource.close(); eventSource = null; }
  const url = '/stream' + getAuthParam();
  eventSource = new EventSource(url);

  eventSource.addEventListener('pools', (e) => {
    try {
      pools = JSON.parse(e.data);
      renderCards();
      renderUnreadDigest();
      updateHeader();
      updateTerminalSelectors();
      updateMsgFilterPools();
      updateControlButtons();
      autoRestoreWorkspace();
      if (selectedPool) {
        const still = pools.find(p => p.pool === selectedPool || p.session === selectedPool);
        if (!still) {
          selectedPool = null;
          poolDetail = null;
          renderDetail();
          const ctx = document.getElementById('msg-context');
          if (ctx) ctx.textContent = '';
          const name = document.getElementById('msg-pool-name');
          if (name) name.textContent = '';
          updateComposer();
        }
      }
      sseConnected = true;
      lastSseEventAt = Date.now();
      document.getElementById('sse-dot').classList.remove('dot-red');
    } catch(err) {
      console.error('SSE pools parse error:', err);
    }
  });

  eventSource.addEventListener('message', (e) => {
    try {
      const msg = JSON.parse(e.data);
      lastSseEventAt = Date.now();
      // Add to allMessages, keep last 500
      allMessages.push(msg);
      if (allMessages.length > 500) allMessages = allMessages.slice(-500);
      if (messagesPaused) {
        pausedBufferedCount++;
        updatePauseButton();
      } else {
        renderMessages();
        notifyNewMessage(msg);
      }
    } catch(err) {
      console.error('SSE message parse error:', err);
    }
  });

  eventSource.addEventListener('unread', (e) => {
    try {
      const data = JSON.parse(e.data);
      lastSseEventAt = Date.now();
      // Update unread counts on pool cards
      pools.forEach(p => {
        if (data[p.pool]) {
          p.agents.forEach(a => {
            if (data[p.pool][a.id] !== undefined) a.unread = data[p.pool][a.id];
          });
          p.total_unread = Object.values(data[p.pool]).reduce((s, v) => s + v, 0);
        }
      });
      renderCards();
      renderUnreadDigest();
      updateHeader();
    } catch(err) {}
  });

  eventSource.onopen = () => {
    sseConnected = true;
    lastSseEventAt = Date.now();
    document.getElementById('sse-dot').classList.remove('dot-red');
  };

  eventSource.onerror = () => {
    sseConnected = false;
    sseReconnectCount++;
    document.getElementById('sse-dot').classList.add('dot-red');
    eventSource.close();
    eventSource = null;
    setTimeout(connectSSE, 3000);
  };
}

// ============================================================
//  LAYOUT SYSTEM
// ============================================================
function setLayout(layout) {
  currentLayout = layout;
  localStorage.setItem('dashboard_layout', layout);
  document.getElementById('layout-select').value = layout;
  applyLayout();
}

function setDensity(density) {
  if (!['compact','comfort','airy'].includes(density)) density = 'comfort';
  currentDensity = density;
  localStorage.setItem('dashboard_density', density);
  applyDensity();
}

function applyDensity() {
  document.body.dataset.density = currentDensity;
  const sel = document.getElementById('density-select');
  if (sel) sel.value = currentDensity;
}

let workspaceRestored = false;

function saveWorkspace() {
  const ws = {
    layout: currentLayout,
    density: currentDensity,
    selectedPool,
    filterPool: document.getElementById('msg-filter-pool')?.value || '',
    filterAgent: document.getElementById('msg-filter-agent')?.value || '',
    search: document.getElementById('msg-filter-search')?.value || '',
    composerTarget: document.getElementById('composer-target')?.value || 'ALL'
  };
  try {
    localStorage.setItem('dashboard_workspace', JSON.stringify(ws));
    toast('Workspace saved', 'success');
  } catch (e) {
    toast('Workspace save failed: ' + e.message, 'error');
  }
}

function loadWorkspace(showToast) {
  let ws = null;
  try { ws = JSON.parse(localStorage.getItem('dashboard_workspace') || 'null'); } catch (e) {}
  if (!ws) {
    if (showToast) toast('No saved workspace', 'error');
    return false;
  }
  if (ws.layout) setLayout(ws.layout);
  if (ws.density) setDensity(ws.density);
  const fp = document.getElementById('msg-filter-pool');
  const fa = document.getElementById('msg-filter-agent');
  const fs = document.getElementById('msg-filter-search');
  if (fp && ws.filterPool !== undefined) fp.value = ws.filterPool;
  if (fa && ws.filterAgent !== undefined) fa.value = ws.filterAgent;
  if (fs && ws.search !== undefined) fs.value = ws.search;
  if (ws.selectedPool) {
    const p = pools.find(x => x.pool === ws.selectedPool || x.session === ws.selectedPool);
    if (p) selectPool(p.pool, p.session);
  }
  if (ws.composerTarget) {
    const sel = document.getElementById('composer-target');
    if (sel) {
      // Defer in case targets not yet populated
      setTimeout(() => {
        if ([...sel.options].some(o => o.value === ws.composerTarget)) sel.value = ws.composerTarget;
      }, 50);
    }
  }
  applyMsgFilter();
  if (showToast) toast('Workspace loaded', 'success');
  return true;
}

function autoRestoreWorkspace() {
  if (workspaceRestored) return;
  if (!Array.isArray(pools) || pools.length === 0) return;
  workspaceRestored = true;
  loadWorkspace(false);
}

function applyLayout() {
  const container = document.getElementById('layout-container');
  // Remove all layout classes
  container.className = 'layout-container layout-' + currentLayout;

  // Show/hide panels based on layout
  const panelPools = document.getElementById('panel-pools');
  const panelMessages = document.getElementById('panel-messages');
  const panelDetail = document.getElementById('panel-detail');
  const panelTerminal = document.getElementById('panel-terminal');
  const panelTerminal1 = document.getElementById('panel-terminal1');
  const panelTerminal2 = document.getElementById('panel-terminal2');
  const panelControls = document.getElementById('panel-controls');

  // Hide all optional panels first
  [panelPools, panelMessages, panelDetail, panelTerminal, panelTerminal1, panelTerminal2, panelControls]
    .forEach(p => p.style.display = 'none');

  switch (currentLayout) {
    case 'overview':
      panelPools.style.display = '';
      panelMessages.style.display = '';
      panelDetail.style.display = '';
      break;
    case 'focus':
      panelTerminal.style.display = '';
      panelMessages.style.display = '';
      panelControls.style.display = '';
      break;
    case 'dual':
      panelTerminal1.style.display = '';
      panelTerminal2.style.display = '';
      panelMessages.style.display = '';
      break;
    case 'command':
      panelPools.style.display = '';
      panelMessages.style.display = '';
      panelControls.style.display = '';
      break;
  }

  applyLayoutOrder();
  bindLayoutDragDrop();

  // Fit terminals after layout change
  requestAnimationFrame(() => {
    Object.values(terminals).forEach(t => {
      if (t.fitAddon && t.term) {
        try { t.fitAddon.fit(); } catch(e) {}
      }
    });
  });
}

const PANEL_ORIGINAL_AREA = {
  'panel-pools': 'pools',
  'panel-messages': 'messages',
  'panel-detail': 'detail',
  'panel-terminal': 'terminal',
  'panel-terminal1': 'terminal1',
  'panel-terminal2': 'terminal2',
  'panel-controls': 'controls',
};

function layoutOrderKey() { return 'dashboard_layout_order_' + currentLayout; }

function loadLayoutOrder() {
  try {
    const raw = localStorage.getItem(layoutOrderKey());
    return raw ? (JSON.parse(raw) || {}) : {};
  } catch (e) { return {}; }
}

function saveLayoutOrder(map) {
  try { localStorage.setItem(layoutOrderKey(), JSON.stringify(map)); } catch (e) {}
}

function applyLayoutOrder() {
  const map = loadLayoutOrder();
  Object.keys(PANEL_ORIGINAL_AREA).forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.style.gridArea = map[id] || '';
  });
}

let dragSourceId = null;
function bindLayoutDragDrop() {
  Object.keys(PANEL_ORIGINAL_AREA).forEach(id => {
    const panel = document.getElementById(id);
    if (!panel) return;
    const header = panel.querySelector('.panel-header');
    if (!header) return;
    header.setAttribute('draggable', 'true');
    header.ondragstart = (e) => {
      dragSourceId = id;
      panel.classList.add('drag-source');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', id);
    };
    header.ondragend = () => {
      panel.classList.remove('drag-source');
      document.querySelectorAll('.panel.drag-over').forEach(p => p.classList.remove('drag-over'));
    };
    panel.ondragover = (e) => { e.preventDefault(); panel.classList.add('drag-over'); };
    panel.ondragleave = () => panel.classList.remove('drag-over');
    panel.ondrop = (e) => {
      e.preventDefault();
      panel.classList.remove('drag-over');
      const src = dragSourceId;
      const dst = id;
      if (!src || src === dst) return;
      swapPanelAreas(src, dst);
    };
  });
}

function swapPanelAreas(srcId, dstId) {
  const map = loadLayoutOrder();
  const srcEl = document.getElementById(srcId);
  const dstEl = document.getElementById(dstId);
  if (!srcEl || !dstEl) return;
  const srcArea = srcEl.style.gridArea || PANEL_ORIGINAL_AREA[srcId];
  const dstArea = dstEl.style.gridArea || PANEL_ORIGINAL_AREA[dstId];
  srcEl.style.gridArea = dstArea;
  dstEl.style.gridArea = srcArea;
  map[srcId] = dstArea;
  map[dstId] = srcArea;
  saveLayoutOrder(map);
}

// ============================================================
//  MOBILE TABS
// ============================================================
function showMobileTab(tab) {
  const buttons = document.querySelectorAll('.mobile-tabs button');
  buttons.forEach(b => b.classList.remove('active'));
  event.target.classList.add('active');

  const panels = document.querySelectorAll('.layout-container > .panel');
  panels.forEach(p => {
    p.classList.remove('mobile-visible');
    if (p.dataset.mobileTab === tab) {
      p.classList.add('mobile-visible');
      p.style.display = '';
    }
  });

  // Special: terminal needs to show in terminal tab
  if (tab === 'terminal') {
    document.getElementById('panel-terminal').style.display = '';
    document.getElementById('panel-terminal').classList.add('mobile-visible');
    requestAnimationFrame(() => {
      Object.values(terminals).forEach(t => {
        if (t.fitAddon) try { t.fitAddon.fit(); } catch(e) {}
      });
    });
  }
}

// ============================================================
//  POOL CARDS
// ============================================================
const POOL_PALETTE = [
  '#58a6ff', '#3fb950', '#d29922', '#bc8cff', '#39d2c0',
  '#f85149', '#d18616', '#7ee787', '#ff7b72', '#79c0ff',
  '#a371f7', '#56d364'
];
function poolAccent(name) {
  if (!name) return POOL_PALETTE[0];
  let h = 5381;
  for (let i = 0; i < name.length; i++) {
    h = ((h << 5) + h) + name.charCodeAt(i);
    h = h & 0xffffffff;
  }
  const idx = Math.abs(h) % POOL_PALETTE.length;
  return POOL_PALETTE[idx];
}

// ============================================================
//  AGENT IDENTITY CARDS (#5)
// ============================================================
function computeAgentAccent(id) {
  if (!id) return POOL_PALETTE[0];
  const s = String(id).toLowerCase();
  let h = 5381;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) + h) + s.charCodeAt(i);
    h = h & 0xffffffff;
  }
  return POOL_PALETTE[Math.abs(h) % POOL_PALETTE.length];
}

function hexToRgba(hex, alpha) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return `rgba(120,120,120,${alpha})`;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 0xff}, ${(n >> 8) & 0xff}, ${n & 0xff}, ${alpha})`;
}

function agentInitials(id) {
  if (!id) return '?';
  const parts = String(id).split(/[\s\-_]+/).filter(Boolean);
  let out;
  if (parts.length === 1) {
    out = parts[0].slice(0, 2);
  } else {
    out = (parts[0][0] || '') + (parts[1][0] || '');
  }
  return out.toUpperCase();
}

function humanizeAge(ms) {
  if (ms == null || !isFinite(ms) || ms < 0) return '—';
  const s = Math.floor(ms / 1000);
  if (s < 60) return s + 's ago';
  const m = Math.floor(s / 60);
  if (m < 60) return m + 'm ago';
  const h = Math.floor(m / 60);
  if (h < 24) return h + 'h ago';
  return Math.floor(h / 24) + 'd ago';
}

function agentLastActionTs(pool, agent) {
  // Newest IPC message involving the agent in this pool.
  for (let i = allMessages.length - 1; i >= 0; i--) {
    const m = allMessages[i];
    if (m.pool && m.pool !== pool) continue;
    if (m.from !== agent && m.to !== agent) continue;
    const t = Date.parse(m.time);
    if (!isNaN(t)) return t;
  }
  return 0;
}

function agentIsVocal(pool, agent) {
  const cache = (_agentStaleCache && _agentStaleCache[pool] && _agentStaleCache[pool][agent]) || null;
  if (cache && cache.state === 'active') return true;
  const ts = agentLastActionTs(pool, agent);
  return ts > 0 && (Date.now() - ts) < 60000;
}

async function attachTerminalForAgent(pool, agent) {
  const p = pools.find(x => x.pool === pool);
  if (!p) { toast('Pool not found', 'error'); return; }
  const a = (p.agents || []).find(x => x.id === agent);
  if (!a) { toast('Agent not found in pool', 'error'); return; }
  let paneIdx = a.pane_index;
  if (paneIdx == null && a.pane) {
    const m = String(a.pane).match(/(\d+)$/);
    if (m) paneIdx = parseInt(m[1], 10);
  }
  if (paneIdx == null) {
    paneIdx = agent === 'CC' ? 1 : agent === 'CX' ? 2 : null;
  }
  if (paneIdx == null) {
    toast('Cannot resolve pane index for ' + agent, 'error');
    return;
  }
  const sel = document.getElementById('term1-select');
  if (!sel) return;
  sel.value = `${p.session}|${paneIdx}`;
  connectTerminal(1);
  const panel = document.getElementById('term1-container') ||
                document.querySelector('.terminal-panel');
  if (panel && panel.scrollIntoView) {
    panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function renderUnreadDigest() {
  const digest = document.getElementById('unread-digest');
  if (!digest) return;
  const chips = [];
  (pools || []).forEach(p => {
    (p.agents || []).forEach(a => {
      if (a.unread && a.unread > 0) {
        chips.push({ pool: p.pool, agent: a.id, unread: a.unread, accent: poolAccent(p.pool) });
      }
    });
  });
  if (chips.length === 0) {
    digest.style.display = 'none';
    digest.innerHTML = '';
    return;
  }
  digest.style.display = '';
  digest.innerHTML = chips.map(c => `
    <span class="unread-chip" style="--pool-accent:${c.accent}" role="button" tabindex="0"
      onclick="jumpToUnread('${escAttr(c.pool)}','${escAttr(c.agent)}')"
      onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();jumpToUnread('${escAttr(c.pool)}','${escAttr(c.agent)}');}"
      title="Show unread for ${esc(c.pool)}/${esc(c.agent)}">
      <span class="chip-pool"></span>${esc(c.pool)}/${esc(c.agent)}
      <span class="chip-count">${c.unread}</span>
    </span>
  `).join('');
}

function renderCards() {
  const container = document.getElementById('cards-container');
  if (pools.length === 0) {
    container.innerHTML = `
      <div class="no-pools">
        No active pools found.
        <code>pool-auto-start /path/to/project --name mypool</code>
      </div>
      <div class="new-pool-card" onclick="openNewPoolModal()">
        <span class="plus">+</span> New Pool
      </div>`;
    return;
  }

  const cards = pools.map(p => {
    const isActive = (selectedPool === p.pool || selectedPool === p.session);
    const accent = poolAccent(p.pool);
    return `
      <div class="pool-card ${isActive ? 'active' : ''}" style="--pool-accent:${accent}" onclick="selectPool('${esc(p.pool)}', '${esc(p.session)}')">
        <div class="card-hover-actions">
          <button class="card-action-btn" onclick="event.stopPropagation(); doRestartPool('${esc(p.session)}', '${esc(p.pool)}')">Restart</button>
          <button class="card-action-btn danger" onclick="event.stopPropagation(); doStopPool('${esc(p.session)}', '${esc(p.pool)}')">Stop</button>
        </div>
        <div class="card-top">
          <span class="card-name"><span class="pool-accent-dot"></span>${esc(p.pool)}<span class="health-dot health-unknown" data-health-pool="${escAttr(p.pool)}" title="Pool health (loading…)"></span></span>
          <span class="card-session">${esc(p.session)}</span>
        </div>
        <div class="card-agents">
          ${(p.agents || []).map(a => {
            const dotClass = getStatusDotClass(a);
            const badge = a.unread > 0
              ? `<span class="unread-badge clickable" role="button" tabindex="0" title="Show unread for ${esc(a.id)}" onclick="event.stopPropagation(); jumpToUnread('${escAttr(p.pool)}','${escAttr(a.id)}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();jumpToUnread('${escAttr(p.pool)}','${escAttr(a.id)}');}">${a.unread}</span>`
              : '';
            return `<span class="agent-badge">
              <span class="sdot ${dotClass}"></span>
              ${esc(a.id)}
              <span style="color:var(--text-dim); font-size:10px">${esc(a.status || '')}</span>
              ${badge}
            </span>`;
          }).join('')}
        </div>
        <div class="card-meta">
          <span>msgs: ${p.total_msgs || 0}</span>
          <span>last: ${esc(p.last_activity || '-')}</span>
          ${p.total_unread > 0 ? `<span><span class="unread-badge clickable" role="button" tabindex="0" title="Show messages for ${esc(p.pool)}" onclick="event.stopPropagation(); jumpToUnread('${escAttr(p.pool)}',null)" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();jumpToUnread('${escAttr(p.pool)}',null);}">${p.total_unread}</span> unread</span>` : ''}
        </div>
      </div>`;
  }).join('');

  container.innerHTML = cards + `
    <div class="new-pool-card" onclick="openNewPoolModal()">
      <span class="plus">+</span> New Pool
    </div>`;

  // Repaint health from cache only (no fetch — polling timer handles refresh)
  if (typeof paintHealthFromCache === 'function') paintHealthFromCache();
}

function getStatusDotClass(agent) {
  const s = (agent.status || '').toUpperCase();
  const id = (agent.id || '').toUpperCase();
  if (s === 'OFF' || s === 'DEAD') return 'sdot-off';
  if (s === 'IDLE') return 'sdot-idle';
  if (id === 'CC') return 'sdot-cc';
  if (id === 'CX') return 'sdot-cx';
  if (s === 'ACTIVE' || s === 'RUNNING') return 'sdot-active';
  return 'sdot-default';
}

// ============================================================
//  SELECT POOL
// ============================================================
async function selectPool(poolName, session) {
  selectedPool = poolName;
  renderCards();
  updateControlButtons();

  try {
    const data = await apiJSON(`/api/pool/${encodeURIComponent(poolName)}`);
    poolDetail = data;
    renderDetail();
    refreshStuck(poolName);
    refreshPoolAgentStales(poolName);
    wireTimelineRefresh(poolName);

    // Load messages for pool
    try {
      const msgs = await apiJSON(`/api/messages/${encodeURIComponent(poolName)}?limit=100`);
      if (Array.isArray(msgs)) {
        // Merge into allMessages, avoiding duplicates by time+from
        msgs.forEach(m => {
          const exists = allMessages.some(existing =>
            existing.time === m.time && existing.from === m.from && existing.text === m.text
          );
          if (!exists) allMessages.push(m);
        });
        // Sort and trim
        allMessages.sort((a, b) => (a.time || '').localeCompare(b.time || ''));
        if (allMessages.length > 500) allMessages = allMessages.slice(-500);
      }
    } catch(e) {}
    renderMessages();

    document.getElementById('msg-pool-name').textContent = poolName;
    updateComposer();
  } catch(err) {
    if (err.message !== 'Unauthorized') {
      console.error('Detail fetch error:', err);
      toast('Failed to load pool details', 'error');
    }
  }
}

// ============================================================
//  POOL DETAIL
// ============================================================
function renderDetail() {
  const container = document.getElementById('detail-container');
  if (!poolDetail) {
    container.innerHTML = '<div class="empty-state">Select a pool to view details</div>';
    return;
  }

  const p = poolDetail;
  const reg = p.registry || {};

  container.innerHTML = `
    <div class="detail-info">
      <div class="detail-row">
        <span class="detail-label">Pool</span>
        <span class="detail-value">${esc(p.pool)}</span>
      </div>
      <div class="detail-row">
        <span class="detail-label">Session</span>
        <span class="detail-value">${esc(p.session)}</span>
      </div>
      <div class="detail-row">
        <span class="detail-label">IPC Dir</span>
        <span class="detail-value" style="word-break:break-all">${esc(p.ipc_dir || '-')}</span>
      </div>
      ${reg.project_dir ? `
      <div class="detail-row">
        <span class="detail-label">Project</span>
        <span class="detail-value" style="word-break:break-all">${esc(reg.project_dir)}</span>
      </div>` : ''}
      ${reg.created ? `
      <div class="detail-row">
        <span class="detail-label">Created</span>
        <span class="detail-value">${esc(reg.created)}</span>
      </div>` : ''}
      <div class="detail-row">
        <span class="detail-label">Last activity</span>
        <span class="detail-value" id="detail-last-activity" data-ts="${escAttr(p.last_activity || '')}">${esc(p.last_activity || '-')}</span>
      </div>

      <div style="margin-top:6px">
        <div class="detail-label" style="margin-bottom:6px">Agents</div>
        <div class="detail-agents-list">
          ${(p.agents || []).map(a => {
            const _acc = computeAgentAccent(a.id);
            const _soft = hexToRgba(_acc, 0.18);
            const _ini = agentInitials(a.id);
            const _lastTs = agentLastActionTs(p.pool, a.id);
            const _age = _lastTs ? humanizeAge(Date.now() - _lastTs) : '—';
            const _iso = _lastTs ? new Date(_lastTs).toISOString() : 'no recent IPC';
            const _vocal = agentIsVocal(p.pool, a.id);
            return `
            <div class="detail-agent">
              <div class="agent-identity-card">
                <span class="sdot ${getStatusDotClass(a)}" style="width:8px; height:8px; border-radius:50%; display:inline-block"></span>
                <span class="agent-badge" style="background:${_soft}; color:${_acc}; border:1px solid ${_acc}">${esc(_ini)}</span>
                <span class="detail-agent-name">${esc(a.id)}</span>
                <span class="agent-last-action" title="${escAttr(_iso)}">${esc(_age)}</span>
                <span class="agent-voice-dot" data-voice="${_vocal ? 'active' : 'idle'}" title="${_vocal ? 'Active: IPC <60 s or Work Lens active' : 'Idle (no recent voice)'}"></span>
                ${a.status ? `<span style="font-size:11px; color:var(--text-dim)">${esc(a.status)}</span>` : ''}
              </div>
              <div class="detail-agent-meta">
                ${a.unread > 0
                  ? `<span class="unread-badge clickable" role="button" tabindex="0" title="Show unread for ${esc(a.id)}" onclick="event.stopPropagation(); jumpToUnread('${escAttr(p.pool)}','${escAttr(a.id)}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();jumpToUnread('${escAttr(p.pool)}','${escAttr(a.id)}');}">${a.unread}</span>`
                  : '<span>0 unread</span>'}
                <span style="font-family:var(--mono); font-size:10px" title="${escAttr(String(a.pane || ''))}">pane ${esc(String(a.pane || '').split(':').pop() || '—')}</span>
                <select class="autonomy-select" data-pool="${escAttr(p.pool)}" data-agent="${escAttr(a.id)}" title="Autonomy: 0=ask all, 1=ack only, 2=auto safe ops, 3=full auto. Sends AUTONOMY <n> to agent." onchange="onAutonomyChange(this)">
                  <option value="0">0 · ask</option>
                  <option value="1">1 · ack</option>
                  <option value="2">2 · auto</option>
                  <option value="3">3 · full</option>
                </select>
                <span class="agent-stale-dot stale-unknown" id="agent-stale-${escAttr(p.pool)}-${escAttr(a.id)}" title="Activity state (probed via Work Lens)">●</span>
                <button class="card-action-btn agent-lens-btn" data-pool="${escAttr(p.pool)}" data-agent="${escAttr(a.id)}" title="Open Work Lens drawer for this agent" onclick="event.stopPropagation(); openWorkLens('${escAttr(p.pool)}','${escAttr(a.id)}')">Lens</button>
                <button class="agent-attach-btn" title="Attach terminal to this agent" onclick="event.stopPropagation(); attachTerminalForAgent('${escAttr(p.pool)}','${escAttr(a.id)}')">≣</button>
                <button class="card-action-btn" title="Restart this agent's pane" onclick="event.stopPropagation(); doRestartAgent('${escAttr(p.session)}','${escAttr(p.pool)}','${escAttr(a.id)}')">Restart</button>
              </div>
            </div>
          `;}).join('')}
        </div>
      </div>

      <div id="stuck-panel" class="stuck-panel" style="display:none; margin-top:10px"></div>

      <div class="controls-groups" style="margin-top:10px" id="detail-controls">
        <div class="ctrl-group">
          <div class="ctrl-group-label">Primary</div>
          <div class="ctrl-group-buttons">
            <button class="btn btn-primary btn-sm" onclick="openSendModal('${escAttr(p.pool)}')">Send Message</button>
            <button class="btn btn-success btn-sm" onclick="doRestartPool('${escAttr(p.session)}', '${escAttr(p.pool)}')">Restart</button>
            <button class="btn btn-sm" onclick="toggleMemoryInspector('${escAttr(p.pool)}')">Memory</button>
          </div>
        </div>
        <div class="ctrl-group ctrl-group-danger">
          <div class="ctrl-group-label">Danger</div>
          <div class="ctrl-group-buttons">
            <button class="btn btn-warn btn-sm" onclick="sendCtrlCToSelectedPool()" title="Send Ctrl+C to all open terminals in this pool">Interrupt (Ctrl+C)</button>
            <button class="btn btn-danger btn-sm" onclick="doStopPool('${escAttr(p.session)}', '${escAttr(p.pool)}')">Stop Pool</button>
          </div>
        </div>
        <div class="ctrl-group">
          <div class="ctrl-group-label">Utility</div>
          <div class="ctrl-group-buttons">
            <button class="btn btn-sm" onclick="copyAttach('${escAttr(p.session)}')">Copy Attach Cmd</button>
            <a class="btn btn-sm" href="/api/pool/${escAttr(p.pool)}/bundle?messages=200" target="_blank" rel="noopener" title="Download pool bundle JSON (registry + last 200 messages + file inventory)" style="text-decoration:none;text-align:center">Bundle</a>
          </div>
        </div>
      </div>
      <div class="memory-inspector" id="memory-inspector" style="display:none">
        <div class="memory-toolbar">
          <select id="memory-file" onchange="loadMemoryFile()"></select>
          <span id="memory-meta" class="memory-meta"></span>
        </div>
        <pre id="memory-content" class="memory-content"></pre>
      </div>
    </div>`;
  refreshLastActivity();
  applyAutonomySelectors();
  loadBacklog(p.pool);
  schedulePollBacklog(p.pool);
}

let backlogPollTimer = null;
let backlogPollFor = null;

function escBacklog(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function renderBacklogMd(md) {
  if (!md) return '';
  const lines = md.split(/\r?\n/);
  const out = [];
  let inList = false;
  for (const raw of lines) {
    const line = raw;
    let m;
    if ((m = line.match(/^(#{1,5})\s+(.*)$/))) {
      if (inList) { out.push('</ul>'); inList = false; }
      const lvl = Math.min(5, m[1].length + 2);
      out.push(`<h${lvl}>${inlineMd(m[2])}</h${lvl}>`);
      continue;
    }
    if ((m = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.*)$/))) {
      if (!inList) { out.push('<ul>'); inList = true; }
      const done = m[1].toLowerCase() === 'x';
      const cls = done ? 'cb cb-done' : 'cb';
      const mark = done ? '☑' : '☐';
      out.push(`<li><span class="${cls}">${mark}</span><span class="item-text">${inlineMd(m[2])}</span></li>`);
      continue;
    }
    if ((m = line.match(/^\s*[-*]\s+(.*)$/))) {
      if (!inList) { out.push('<ul>'); inList = true; }
      out.push(`<li><span class="item-text">${inlineMd(m[1])}</span></li>`);
      continue;
    }
    if (line.trim() === '') {
      if (inList) { out.push('</ul>'); inList = false; }
      out.push('');
      continue;
    }
    if (inList) { out.push('</ul>'); inList = false; }
    out.push(`<p>${inlineMd(line)}</p>`);
  }
  if (inList) out.push('</ul>');
  return out.join('\n');
}

function inlineMd(s) {
  let out = escBacklog(s);
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  return out;
}

async function loadBacklog(poolName) {
  if (!poolName) return;
  const panel = document.getElementById('backlog-panel');
  if (!panel) return;
  try {
    const resp = await fetch(`/api/pool/${encodeURIComponent(poolName)}/backlog`);
    if (!resp.ok) { panel.style.display = 'none'; return; }
    const json = await resp.json();
    if (!json.exists) { panel.style.display = 'none'; return; }
    panel.style.display = '';
    document.getElementById('backlog-body').innerHTML = renderBacklogMd(json.markdown || '');
    const cb = json.checkboxes || { total: 0, done: 0 };
    document.getElementById('backlog-counts').textContent = `${cb.done} / ${cb.total}`;
    const pct = cb.total ? Math.round((cb.done / cb.total) * 100) : 0;
    const fill = document.getElementById('backlog-bar-fill');
    if (fill) fill.style.width = pct + '%';
  } catch (e) {
    panel.style.display = 'none';
  }
}

function refreshBacklog() {
  if (poolDetail && poolDetail.pool) loadBacklog(poolDetail.pool);
}

function schedulePollBacklog(poolName) {
  if (backlogPollTimer && backlogPollFor === poolName) return;
  if (backlogPollTimer) clearInterval(backlogPollTimer);
  backlogPollFor = poolName;
  backlogPollTimer = setInterval(() => {
    if (poolDetail && poolDetail.pool === poolName) {
      loadBacklog(poolName);
    } else {
      clearInterval(backlogPollTimer);
      backlogPollTimer = null;
      backlogPollFor = null;
    }
  }, 30000);
}

function parseActivityTs(raw) {
  if (!raw || raw === '-') return null;
  const tryDate = new Date(raw);
  if (!isNaN(tryDate.getTime())) return tryDate.getTime();
  // HH:MM:SS today fallback
  const m = raw.match(/^(\d{2}):(\d{2}):(\d{2})$/);
  if (m) {
    const d = new Date();
    d.setHours(parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10), 0);
    return d.getTime();
  }
  return null;
}

function formatAge(ms) {
  if (ms < 0) ms = 0;
  const s = Math.floor(ms / 1000);
  if (s < 60) return s + 's ago';
  const m = Math.floor(s / 60);
  if (m < 60) return m + 'm ago';
  const h = Math.floor(m / 60);
  if (h < 24) return h + 'h ' + (m % 60) + 'm ago';
  const d = Math.floor(h / 24);
  return d + 'd ago';
}

function refreshLastActivity() {
  const el = document.getElementById('detail-last-activity');
  if (!el) return;
  const ts = parseActivityTs(el.dataset.ts || '');
  if (ts === null) {
    el.classList.remove('age-fresh', 'age-stale', 'age-cold');
    return;
  }
  const ageMs = Date.now() - ts;
  el.textContent = formatAge(ageMs) + ' (' + (el.dataset.ts || '') + ')';
  el.classList.remove('age-fresh', 'age-stale', 'age-cold');
  if (ageMs < 5 * 60 * 1000) el.classList.add('age-fresh');
  else if (ageMs < 30 * 60 * 1000) el.classList.add('age-stale');
  else el.classList.add('age-cold');
}

setInterval(refreshLastActivity, 30000);

function refreshSseQuality() {
  const el = document.getElementById('sse-quality');
  if (!el) return;
  el.classList.remove('q-green', 'q-yellow', 'q-red');
  if (!sseConnected) {
    el.textContent = '✗ SSE off · reconnects:' + sseReconnectCount;
    el.classList.add('q-red');
    return;
  }
  const ageMs = lastSseEventAt ? Date.now() - lastSseEventAt : 0;
  const ageS = Math.floor(ageMs / 1000);
  let label;
  if (ageMs < 8000) {
    label = '● live · ' + ageS + 's';
    el.classList.add('q-green');
  } else if (ageMs < 30000) {
    label = '● slow · ' + ageS + 's';
    el.classList.add('q-yellow');
  } else {
    label = '● stale · ' + ageS + 's';
    el.classList.add('q-red');
  }
  if (sseReconnectCount > 0) label += ' · rc:' + sseReconnectCount;
  el.textContent = label;
}

setInterval(refreshSseQuality, 1000);

// ============================================================
//  MESSAGES
// ============================================================
function renderMessages() {
  const container = document.getElementById('msg-container');

  // Filter messages
  const filterPool = document.getElementById('msg-filter-pool').value;
  const filterAgent = document.getElementById('msg-filter-agent').value;

  let msgs = allMessages;
  if (selectedPool && !filterPool) {
    msgs = msgs.filter(m => !m.pool || m.pool === selectedPool);
  }
  if (filterPool) {
    msgs = msgs.filter(m => m.pool === filterPool);
  }
  if (filterAgent) {
    msgs = msgs.filter(m => m.from === filterAgent || m.to === filterAgent);
  }

  const searchEl = document.getElementById('msg-filter-search');
  const searchRaw = searchEl ? searchEl.value.trim() : '';
  if (searchRaw) {
    const matcher = buildSearchMatcher(searchRaw, searchEl);
    if (matcher) msgs = msgs.filter(m => matcher(getMessageSearchBlob(m)));
  } else if (searchEl) {
    searchEl.classList.remove('invalid-regex');
  }

  updateLaneCounts(msgs);
  if (activeLane && activeLane !== 'all') {
    msgs = msgs.filter(m => classifyMessage(m).includes(activeLane));
  }

  if (msgs.length === 0) {
    container.innerHTML = selectedPool
      ? '<div class="empty-state">No messages yet</div>'
      : '<div class="empty-state">Select a pool to view messages</div>';
    return;
  }

  // Show last 200 messages
  const display = msgs.slice(-200);

  container.innerHTML = display.map(m => {
    const timeStr = m.time ? formatTime(m.time) : '';
    const fromClass = getFromClass(m.from);
    const rawText = m.text || m.message || '';
    const msgPool = m.pool || selectedPool || '';
    const idx = allMessages.indexOf(m);
    const actions = msgPool ? `
      <span class="msg-actions">
        <button class="msg-act" data-pool="${escAttr(msgPool)}" data-agent="CC" data-text="${escAttr(rawText)}" title="Send to CC pane">&rarr;CC</button>
        <button class="msg-act" data-pool="${escAttr(msgPool)}" data-agent="CX" data-text="${escAttr(rawText)}" title="Send to CX pane">&rarr;CX</button>
        <button class="msg-act msg-act-copy" data-copy="${escAttr(rawText)}" title="Copy text">&#x2398;</button>
        <button class="msg-act" onclick="setReplyContext(${idx})" title="Reply with quote">&#8617;</button>
      </span>` : '';
    return `<div class="msg-item" data-idx="${idx}" data-time="${escAttr(m.time || '')}">
      <span class="msg-time">${esc(timeStr)}</span>
      ${m.from ? `<span class="msg-from ${fromClass}">${esc(m.from)}</span>` : ''}
      ${m.to ? `<span class="msg-to"> &rarr; ${esc(m.to)}</span>` : ''}
      <span class="msg-text"> ${esc(rawText)}</span>
      ${m.pool ? `<span class="msg-pool-tag">[${esc(m.pool)}]</span>` : ''}
      ${actions}
    </div>`;
  }).join('');

  // Auto-scroll
  if (pinBottom) {
    const scroll = document.getElementById('msg-scroll');
    scroll.scrollTop = scroll.scrollHeight;
  }

  updateMsgContext(msgs.length);
}

function updateMsgContext(visibleCount) {
  const ctx = document.getElementById('msg-context');
  if (!ctx) return;
  if (!selectedPool && !document.getElementById('msg-filter-pool').value) {
    ctx.textContent = '';
    return;
  }
  const parts = [];
  if (poolDetail && poolDetail.session) {
    parts.push('session:' + poolDetail.session);
  }
  const fp = document.getElementById('msg-filter-pool').value;
  const fa = document.getElementById('msg-filter-agent').value;
  if (fp) parts.push('pool:' + fp);
  if (fa) parts.push('agent:' + fa);
  const fs = document.getElementById('msg-filter-search');
  if (fs && fs.value.trim()) parts.push('grep:' + fs.value.trim());
  const total = (allMessages || []).length;
  parts.push((typeof visibleCount === 'number' ? visibleCount : total) + '/' + total + ' msgs');
  if (poolDetail && Array.isArray(poolDetail.agents)) {
    const unread = poolDetail.agents.reduce((s, a) => s + (a.unread || 0), 0);
    if (unread > 0) parts.push(unread + ' unread');
  }
  ctx.textContent = parts.join(' · ');
}

function getFromClass(from) {
  if (!from) return '';
  const f = from.toUpperCase();
  if (f === 'CC') return 'from-cc';
  if (f === 'CX') return 'from-cx';
  if (f === 'HUMAN' || f === 'ADMIN') return 'from-human';
  return '';
}

function formatTime(ts) {
  const match = ts.match(/(\d{2}:\d{2}:\d{2})/);
  return match ? match[1] : ts;
}

function applyMsgFilter() {
  renderMessages();
}

function classifyMessage(m) {
  const text = (m.text || m.message || '').toString();
  const blob = (text + ' ' + (m.from || '') + ' ' + (m.to || '')).toLowerCase();
  const tags = [];
  if (/\b(error|failed|failure|exception|traceback|fatal|panic)\b/.test(blob)) tags.push('error');
  if (/\bblocked\b/.test(blob)) tags.push('blocked');
  if (/\bdone\b|\bcomplete[d]?\b|\bok\b\s*[:\-]/.test(blob)) tags.push('done');
  if (/\?\s*$/.test(text.trim()) || /\b(why|how|when|what|where|who|jak|proc|kdy|co|kde)\b\s.*\?/.test(blob)) tags.push('question');
  if (/(^|\s)@\w+/.test(text)) tags.push('mention');
  return tags;
}

function setLane(lane) {
  activeLane = lane;
  document.querySelectorAll('.lane-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.lane === lane);
  });
  renderMessages();
}

function updateLaneCounts(allFilteredMsgs) {
  const counts = { all: allFilteredMsgs.length, error: 0, blocked: 0, done: 0, question: 0, mention: 0 };
  allFilteredMsgs.forEach(m => {
    const tags = classifyMessage(m);
    tags.forEach(t => { if (counts[t] !== undefined) counts[t]++; });
  });
  document.querySelectorAll('.lane-count').forEach(el => {
    const k = el.dataset.count;
    el.textContent = counts[k] != null ? counts[k] : 0;
  });
}

let memoryInspectorPool = null;

function autonomyKey(pool, agent) { return 'dashboard_autonomy_' + pool + '_' + agent; }
function loadAutonomyLevel(pool, agent) {
  return localStorage.getItem(autonomyKey(pool, agent)) || '2';
}

async function onAutonomyChange(sel) {
  const pool = sel.dataset.pool;
  const agent = sel.dataset.agent;
  const level = sel.value;
  const ok = await confirmDialog('Set ' + agent + '@' + pool + ' autonomy to ' + level + '?\nDashboard expands "AUTONOMY ' + level + '" into a full behavior directive before sending.');
  if (!ok) {
    sel.value = loadAutonomyLevel(pool, agent);
    return;
  }
  localStorage.setItem(autonomyKey(pool, agent), level);
  const result = await sendDashboardMessage(pool, agent, 'AUTONOMY ' + level);
  if (result.ok) toast('Autonomy → ' + level, 'success');
  else if (result.error !== 'Unauthorized') toast('Autonomy send failed: ' + result.error, 'error');
}

function applyAutonomySelectors() {
  document.querySelectorAll('.autonomy-select').forEach(sel => {
    sel.value = loadAutonomyLevel(sel.dataset.pool, sel.dataset.agent);
  });
}

async function toggleMemoryInspector(pool) {
  const wrap = document.getElementById('memory-inspector');
  if (!wrap) return;
  if (wrap.style.display !== 'none' && memoryInspectorPool === pool) {
    wrap.style.display = 'none';
    return;
  }
  memoryInspectorPool = pool;
  wrap.style.display = '';
  await populateMemoryFiles(pool);
}

async function populateMemoryFiles(pool) {
  const sel = document.getElementById('memory-file');
  const meta = document.getElementById('memory-meta');
  const content = document.getElementById('memory-content');
  sel.innerHTML = '<option value="">loading…</option>';
  content.textContent = '';
  meta.textContent = '';
  try {
    const res = await apiFetch('/api/pool/' + encodeURIComponent(pool) + '/memory');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const files = data.files || [];
    if (files.length === 0) {
      sel.innerHTML = '<option value="">(no memory files)</option>';
      return;
    }
    sel.innerHTML = files.map(f => `<option value="${esc(f.file)}">${esc(f.file)} (${formatBytes(f.size)})</option>`).join('');
    sel.value = files[0].file;
    await loadMemoryFile();
  } catch (e) {
    if (e.message !== 'Unauthorized') toast('Memory list failed: ' + e.message, 'error');
  }
}

async function loadMemoryFile() {
  if (!memoryInspectorPool) return;
  const sel = document.getElementById('memory-file');
  const meta = document.getElementById('memory-meta');
  const content = document.getElementById('memory-content');
  const file = sel.value;
  if (!file) { content.textContent = ''; return; }
  content.textContent = 'loading…';
  try {
    const res = await apiFetch('/api/pool/' + encodeURIComponent(memoryInspectorPool) + '/memory?file=' + encodeURIComponent(file) + '&lines=400');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    content.textContent = (data.lines || []).join('\n') || '(empty)';
    meta.textContent = formatBytes(data.size) + (data.truncated ? ' · tail-only' : '') + ' · ' + (data.lines || []).length + ' lines';
  } catch (e) {
    content.textContent = '';
    if (e.message !== 'Unauthorized') toast('Memory load failed: ' + e.message, 'error');
  }
}

function formatBytes(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}

async function doRestartAgent(session, pool, agent) {
  const ok = await confirmDialog('Restart agent ' + agent + ' in pool ' + pool + '?\n\nThis sends Ctrl+C twice and exit, then relaunches its CLI.');
  if (!ok) return;
  try {
    const res = await apiPost('/api/agent/restart', { session, pool, agent });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok) {
      toast('Agent ' + agent + ' restarting', 'success');
    } else {
      toast('Restart failed: ' + (data.error || 'unknown'), 'error');
    }
  } catch (e) {
    if (e.message !== 'Unauthorized') toast('Restart error: ' + e.message, 'error');
  }
}

async function sendCtrlCToSelectedPool() {
  if (!selectedPool || !poolDetail) { toast('Select a pool first', 'error'); return; }
  const matching = Object.values(terminals).filter(t => t.session === poolDetail.session && t.ws && t.ws.readyState === 1);
  if (matching.length === 0) {
    toast('No open terminals for this pool. Open a terminal first.', 'error');
    return;
  }
  const ok = await confirmDialog('Send Ctrl+C to ' + matching.length + ' terminal(s) in ' + selectedPool + '?');
  if (!ok) return;
  let sent = 0;
  matching.forEach(st => {
    try { st.ws.send(JSON.stringify({ type: 'key', key: 'C-c' })); sent++; } catch (e) {}
  });
  toast('Sent Ctrl+C to ' + sent + ' pane(s)', 'success');
}

function moveSelectedMessage(delta) {
  const items = document.querySelectorAll('#msg-container .msg-item');
  if (!items.length) return;
  let cur = -1;
  items.forEach((el, i) => { if (el.classList.contains('kb-selected')) cur = i; });
  let next = cur + delta;
  if (next < 0) next = 0;
  if (next >= items.length) next = items.length - 1;
  if (cur >= 0) items[cur].classList.remove('kb-selected');
  items[next].classList.add('kb-selected');
  items[next].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function getCurrentlyVisibleMessages(limit) {
  let msgs = (allMessages || []).slice();
  const filterPool = document.getElementById('msg-filter-pool')?.value || '';
  const filterAgent = document.getElementById('msg-filter-agent')?.value || '';
  if (selectedPool && !filterPool) {
    msgs = msgs.filter(m => !m.pool || m.pool === selectedPool);
  }
  if (filterPool) msgs = msgs.filter(m => m.pool === filterPool);
  if (filterAgent) msgs = msgs.filter(m => m.from === filterAgent || m.to === filterAgent);
  const sr = (document.getElementById('msg-filter-search')?.value || '').trim();
  if (sr) {
    const matcher = buildSearchMatcher(sr, null);
    if (matcher) msgs = msgs.filter(m => matcher(getMessageSearchBlob(m)));
  }
  if (activeLane && activeLane !== 'all') {
    msgs = msgs.filter(m => classifyMessage(m).includes(activeLane));
  }
  if (typeof limit === 'number' && limit > 0) msgs = msgs.slice(-limit);
  return msgs;
}

async function copyContextBundle() {
  const msgs = getCurrentlyVisibleMessages(50);
  if (msgs.length === 0) { toast('No messages to copy', 'error'); return; }
  const header = '# Messages bundle — ' + (selectedPool || 'all pools') + ' (' + msgs.length + ' items)';
  const lines = msgs.map(m => {
    const t = m.time ? formatTime(m.time) : '';
    const tag = m.pool ? '[' + m.pool + '] ' : '';
    const route = (m.from || '?') + (m.to ? ' → ' + m.to : '');
    const text = (m.text || m.message || '').replace(/\n/g, ' ');
    return '- ' + t + ' ' + tag + '**' + route + '**: ' + text;
  });
  const out = header + '\n\n' + lines.join('\n') + '\n';
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(out);
    } else {
      const ta = document.createElement('textarea');
      ta.value = out;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    toast('Copied ' + msgs.length + ' messages', 'success');
  } catch (e) {
    toast('Copy failed: ' + e.message, 'error');
  }
}

function getMessageSearchBlob(m) {
  return [m.time, m.from, m.to, m.pool, m.text || m.message || '']
    .filter(Boolean)
    .join(' ');
}

function buildSearchMatcher(raw, el) {
  if (!raw) {
    if (el) el.classList.remove('invalid-regex');
    return null;
  }
  const regexMatch = raw.match(/^\/(.+)\/([igmsu]*)$/);
  if (regexMatch) {
    try {
      const re = new RegExp(regexMatch[1], regexMatch[2] || 'i');
      if (el) el.classList.remove('invalid-regex');
      return (s) => re.test(s);
    } catch (e) {
      if (el) el.classList.add('invalid-regex');
      return null;
    }
  }
  if (el) el.classList.remove('invalid-regex');
  const needle = raw.toLowerCase();
  return (s) => s.toLowerCase().includes(needle);
}

function jumpToUnread(poolName, agentId) {
  if (!poolName) return;
  const poolSel = document.getElementById('msg-filter-pool');
  const agentSel = document.getElementById('msg-filter-agent');

  // Ensure pool option exists, then select it
  if (poolSel) {
    if (![...poolSel.options].some(o => o.value === poolName)) {
      const opt = document.createElement('option');
      opt.value = poolName; opt.textContent = poolName;
      poolSel.appendChild(opt);
    }
    poolSel.value = poolName;
  }

  // Agent filter: add option dynamically if missing, then select
  if (agentSel) {
    if (agentId) {
      if (![...agentSel.options].some(o => o.value === agentId)) {
        const opt = document.createElement('option');
        opt.value = agentId; opt.textContent = agentId;
        agentSel.appendChild(opt);
      }
      agentSel.value = agentId;
    } else {
      agentSel.value = '';
    }
  }

  renderMessages();

  // Make sure messages panel is visible (mobile/narrow layouts)
  const scroll = document.getElementById('msg-scroll');
  if (scroll) scroll.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function togglePinBottom() {
  pinBottom = !pinBottom;
  const btn = document.getElementById('pin-bottom-btn');
  btn.classList.toggle('active', pinBottom);
  if (pinBottom) {
    const scroll = document.getElementById('msg-scroll');
    scroll.scrollTop = scroll.scrollHeight;
  }
}

function togglePauseMessages() {
  messagesPaused = !messagesPaused;
  if (!messagesPaused) {
    pausedBufferedCount = 0;
    renderMessages();
  }
  updatePauseButton();
}

function updatePauseButton() {
  const btn = document.getElementById('pause-btn');
  if (!btn) return;
  btn.classList.toggle('active', messagesPaused);
  if (messagesPaused) {
    btn.textContent = pausedBufferedCount > 0
      ? '▶ ' + pausedBufferedCount
      : '▶';
    btn.title = 'Resume live messages' + (pausedBufferedCount > 0 ? ' (' + pausedBufferedCount + ' buffered)' : '');
  } else {
    btn.innerHTML = '&#10074;&#10074;';
    btn.title = 'Pause live message rendering';
  }
}

function updateMsgFilterPools() {
  const sel = document.getElementById('msg-filter-pool');
  const current = sel.value;
  const opts = '<option value="">All Pools</option>' +
    pools.map(p => `<option value="${esc(p.pool)}">${esc(p.pool)}</option>`).join('');
  sel.innerHTML = opts;
  sel.value = current;
}

// ============================================================
//  NOTIFICATIONS
// ============================================================
function toggleNotifications() {
  if (typeof Notification === 'undefined') {
    // Some webviews / restricted browsers don't expose the Notification API.
    // Reading Notification.permission or calling requestPermission() would
    // throw ReferenceError, so bail out with a visible signal instead.
    toast('Notifications unavailable in this browser', 'error');
    notifEnabled = false;
    localStorage.setItem('dashboard_notif_enabled', '0');
    const btn = document.getElementById('notif-toggle');
    if (btn) btn.classList.remove('active');
    return;
  }
  if (!notifEnabled && Notification.permission !== 'granted') {
    Notification.requestPermission().then(p => {
      if (p === 'granted') {
        notifEnabled = true;
        document.getElementById('notif-toggle').classList.add('active');
        localStorage.setItem('dashboard_notif_enabled', '1');
      } else {
        // Permission denied or dismissed — record as off so we don't
        // flip silently on next reload.
        notifEnabled = false;
        localStorage.setItem('dashboard_notif_enabled', '0');
      }
    });
  } else {
    notifEnabled = !notifEnabled;
    document.getElementById('notif-toggle').classList.toggle('active', notifEnabled);
    localStorage.setItem('dashboard_notif_enabled', notifEnabled ? '1' : '0');
  }
}

function toggleSound() {
  soundEnabled = !soundEnabled;
  document.getElementById('sound-toggle').classList.toggle('active', soundEnabled);
  localStorage.setItem('dashboard_sound_enabled', soundEnabled ? '1' : '0');
}

function notifyNewMessage(msg) {
  if (notifEnabled && document.hidden) {
    try {
      new Notification('Pool Dashboard', {
        body: `${msg.from || '?'}: ${(msg.text || msg.message || '').substring(0, 100)}`,
        icon: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="8" fill="%2358a6ff"/></svg>'
      });
    } catch(e) {}
  }
  if (soundEnabled) {
    playNotifSound();
  }
}

function playNotifSound() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = 800;
    osc.type = 'sine';
    gain.gain.value = 0.1;
    osc.start();
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
    osc.stop(ctx.currentTime + 0.15);
  } catch(e) {}
}

// ============================================================
//  TERMINAL PANEL
// ============================================================
function initTerminal(termId) {
  if (terminals[termId]) return terminals[termId];

  const containerId = termId === 1 ? 'term1-container' :
                      termId === 'd1' ? 'term-d1-container' : 'term-d2-container';
  const container = document.getElementById(containerId);
  if (!container) return null;

  const term = new Terminal({
    fontFamily: "'JetBrains Mono', 'Fira Code', 'Cascadia Code', Consolas, monospace",
    fontSize: 13,
    theme: {
      background: '#0d1117',
      foreground: '#e6edf3',
      cursor: '#e6edf3',
      selectionBackground: 'rgba(88, 166, 255, 0.3)',
      black: '#484f58',
      red: '#f85149',
      green: '#3fb950',
      yellow: '#d29922',
      blue: '#58a6ff',
      magenta: '#bc8cff',
      cyan: '#39d2c0',
      white: '#e6edf3',
      brightBlack: '#6e7681',
      brightRed: '#ffa198',
      brightGreen: '#56d364',
      brightYellow: '#e3b341',
      brightBlue: '#79c0ff',
      brightMagenta: '#d2a8ff',
      brightCyan: '#56d4dd',
      brightWhite: '#ffffff'
    },
    cursorBlink: true,
    scrollback: 1000,
    convertEol: true,
    allowProposedApi: true
  });

  const fitAddon = new FitAddon.FitAddon();
  term.loadAddon(fitAddon);

  try {
    const webLinksAddon = new WebLinksAddon.WebLinksAddon();
    term.loadAddon(webLinksAddon);
  } catch(e) {}

  term.open(container);

  // Defer fit to ensure container has dimensions
  requestAnimationFrame(() => {
    try { fitAddon.fit(); } catch(e) {}
  });

  const state = {
    term,
    fitAddon,
    ws: null,
    readOnly: false,
    session: null,
    pane: null
  };

  // Input handling
  term.onData((data) => {
    if (state.readOnly) return;
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify({ type: 'input', data: data }));
    }
  });

  term.onKey(({ key, domEvent }) => {
    if (state.readOnly) return;
    // Special keys
    if (domEvent.key === 'Enter' && state.ws && state.ws.readyState === WebSocket.OPEN) {
      // Let onData handle it — Enter is already in data stream
    }
  });

  terminals[termId] = state;
  return state;
}

function connectTerminal(termId) {
  const selectId = termId === 1 ? 'term1-select' :
                   termId === 'd1' ? 'term-d1-select' : 'term-d2-select';
  const sel = document.getElementById(selectId);
  const val = sel.value;
  if (!val) return;

  const [session, paneIdx] = val.split('|');
  if (!session || !paneIdx) return;

  const state = initTerminal(termId) || terminals[termId];
  if (!state) return;

  // Close existing connection
  if (state.ws) {
    state.ws.close();
    state.ws = null;
  }

  state.session = session;
  state.pane = paneIdx;

  // Sticky pool context: derive pool from session and select it so the
  // messages panel, composer and detail track the focused terminal.
  const ownerPool = pools.find(p => p.session === session);
  if (ownerPool && ownerPool.pool && selectedPool !== ownerPool.pool) {
    selectPool(ownerPool.pool, ownerPool.session);
  }

  // Clear terminal
  state.term.clear();
  state.term.write('\r\n  Connecting to ' + session + ' pane ' + paneIdx + '...\r\n\r\n');

  // Set status
  setTermStatus(termId, 'connecting');
  hideTermOverlay(termId);

  // Connect WebSocket. Build the query via URLSearchParams so the separator
  // is correct whether or not authToken is present (cookie auth sets no token).
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const params = new URLSearchParams();
  if (authToken) params.set('token', authToken);
  if (state.readOnly) params.set('readonly', '1');
  const qs = params.toString();
  const wsUrl = `${proto}//${location.host}/ws/term/${encodeURIComponent(session)}/${paneIdx}${qs ? '?' + qs : ''}`;

  try {
    const ws = new WebSocket(wsUrl);
    state.ws = ws;

    ws.onopen = () => {
      setTermStatus(termId, 'connected');
      state.term.clear();
      // Send resize
      ws.send(JSON.stringify({
        type: 'resize',
        cols: state.term.cols,
        rows: state.term.rows
      }));
    };

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.type === 'output' && msg.content) {
          state.term.write(msg.content);
        } else if (msg.type === 'output' && msg.lines) {
          msg.lines.forEach(line => state.term.write(line + '\r\n'));
        } else if (msg.type === 'error') {
          // Server-side WS errors (Unauthorized / Pane not found /
          // Max terminal connections / …) were previously silent — the
          // user only saw a disconnected dot. Surface them in the
          // terminal pane and as a toast so the cause is visible.
          const errMsg = msg.msg || 'WebSocket error';
          setTermStatus(termId, 'disconnected');
          state.term.write('\r\n\x1b[31m  Error: ' + errMsg + '\x1b[0m\r\n');
          toast('Terminal: ' + errMsg, 'error');
        }
      } catch(e) {
        // Raw text fallback
        state.term.write(evt.data);
      }
    };

    ws.onclose = () => {
      setTermStatus(termId, 'disconnected');
      state.term.write('\r\n\x1b[31m  Connection closed.\x1b[0m\r\n');
    };

    ws.onerror = () => {
      setTermStatus(termId, 'disconnected');
    };
  } catch(e) {
    setTermStatus(termId, 'disconnected');
    state.term.write('\r\n\x1b[31m  Connection failed: ' + e.message + '\x1b[0m\r\n');
  }
}

function setTermStatus(termId, status) {
  const id = termId === 1 ? 'term1-status' :
             termId === 'd1' ? 'term-d1-status' : 'term-d2-status';
  const el = document.getElementById(id);
  if (!el) return;
  el.className = 'conn-dot conn-' + status;
}

function hideTermOverlay(termId) {
  const id = termId === 1 ? 'term1-overlay' :
             termId === 'd1' ? 'term-d1-overlay' : 'term-d2-overlay';
  const el = document.getElementById(id);
  if (el) el.style.display = 'none';
}

function toggleReadOnly(termId) {
  const state = terminals[termId];
  if (!state) return;
  state.readOnly = !state.readOnly;

  const btnId = termId === 1 ? 'term1-ro-toggle' :
                termId === 'd1' ? 'term-d1-ro-toggle' : 'term-d2-ro-toggle';
  document.getElementById(btnId).classList.toggle('active', state.readOnly);

  const roId = termId === 1 ? 'term1-readonly' : null;
  if (roId) {
    document.getElementById(roId).style.display = state.readOnly ? '' : 'none';
  }

  // Server-side RO is decided per WebSocket connection, so an open terminal
  // has to reconnect for the new mode to actually take effect.
  if (state.session && state.ws) {
    connectTerminal(termId);
  }
}

function updateTerminalSelectors() {
  const selectors = ['term1-select', 'term-d1-select', 'term-d2-select'];
  selectors.forEach(selId => {
    const sel = document.getElementById(selId);
    if (!sel) return;
    const current = sel.value;
    let opts = '<option value="">Select agent...</option>';
    pools.forEach(p => {
      (p.agents || []).forEach(a => {
        // Prefer the explicit pane_index from the backend. Fall back to
        // extracting it from a full tmux pane string ("pool-x:1.3" -> 3),
        // then to the legacy CC=>1 / CX=>2 mapping for old two-agent pools.
        let paneIdx = a.pane_index;
        if (paneIdx == null && a.pane) {
          const m = String(a.pane).match(/(\d+)$/);
          if (m) paneIdx = parseInt(m[1], 10);
        }
        if (paneIdx == null) {
          paneIdx = a.id === 'CC' ? 1 : a.id === 'CX' ? 2 : null;
        }
        if (paneIdx == null) return;
        const val = `${p.session}|${paneIdx}`;
        const label = `${p.pool} / ${a.id}`;
        opts += `<option value="${esc(val)}">${esc(label)}</option>`;
      });
    });
    sel.innerHTML = opts;
    // Restore selection if still valid
    if (current) {
      const exists = Array.from(sel.options).some(o => o.value === current);
      if (exists) sel.value = current;
    }
  });
}

// Resize terminals on window resize
window.addEventListener('resize', () => {
  Object.values(terminals).forEach(t => {
    if (t.fitAddon && t.term) {
      try { t.fitAddon.fit(); } catch(e) {}
      // Notify server of resize
      if (t.ws && t.ws.readyState === WebSocket.OPEN) {
        t.ws.send(JSON.stringify({
          type: 'resize',
          cols: t.term.cols,
          rows: t.term.rows
        }));
      }
    }
  });
});

// ============================================================
//  HEADER
// ============================================================
function updateHeader() {
  document.getElementById('pool-count').textContent = `${pools.length} pool${pools.length !== 1 ? 's' : ''}`;
  document.getElementById('last-update').textContent = new Date().toLocaleTimeString();

  const totalUnread = pools.reduce((s, p) => s + (p.total_unread || 0), 0);
  const badge = document.getElementById('total-unread');
  if (totalUnread > 0) {
    badge.textContent = totalUnread;
    badge.style.display = '';
  } else {
    badge.style.display = 'none';
  }
}

function updateControlButtons() {
  const hasPool = !!selectedPool;
  document.getElementById('btn-send-msg').disabled = !hasPool;
  document.getElementById('btn-restart').disabled = !hasPool;
  document.getElementById('btn-stop').disabled = !hasPool;
  document.getElementById('btn-add-agent').disabled = !hasPool;
  document.getElementById('btn-remove-agent').disabled = !hasPool;
}

// ============================================================
//  SEND MESSAGE
// ============================================================
function openSendModal(poolName) {
  const pn = poolName || selectedPool;
  if (!pn) { toast('Select a pool first', 'error'); return; }

  document.getElementById('modal-pool').value = pn;
  const sel = document.getElementById('modal-target');
  sel.innerHTML = '<option value="ALL">ALL (broadcast)</option>';

  // Add agent targets
  if (poolDetail && poolDetail.agents) {
    poolDetail.agents.forEach(a => {
      sel.innerHTML += `<option value="${esc(a.id)}">${esc(a.id)}</option>`;
    });
  }

  document.getElementById('modal-message').value = '';
  document.getElementById('send-modal').classList.add('active');
  document.getElementById('modal-message').focus();
}

async function sendDashboardMessage(pool, target, message) {
  if (!pool || !message) return { ok: false, error: 'pool and message required' };
  try {
    const res = await apiPost('/api/send', { pool, target: target || 'ALL', message });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok) return { ok: true };
    return { ok: false, error: data.error || ('HTTP ' + res.status) };
  } catch (err) {
    if (err.message === 'Unauthorized') return { ok: false, error: 'Unauthorized' };
    return { ok: false, error: err.message };
  }
}

async function doSend() {
  const pool = document.getElementById('modal-pool').value;
  const target = document.getElementById('modal-target').value;
  const message = document.getElementById('modal-message').value.trim();
  if (!message) return;

  const btn = document.getElementById('send-btn');
  btn.textContent = 'Sending...';
  btn.disabled = true;

  const result = await sendDashboardMessage(pool, target, message);
  if (result.ok) {
    recordRecentMessage(message);
    closeAllModals();
    toast('Message sent', 'success');
  } else if (result.error !== 'Unauthorized') {
    toast('Failed: ' + result.error, 'error');
  }
  btn.textContent = 'Send';
  btn.disabled = false;
}

function setReplyContext(idx) {
  const m = allMessages[idx];
  if (!m) return;
  const text = (m.text || m.message || '').replace(/\n/g, ' ');
  const snippet = text.length > 120 ? text.slice(0, 120) + '…' : text;
  replyContext = { from: m.from || '?', time: m.time || '', text: snippet };
  renderReplyQuote();
  const input = document.getElementById('composer-input');
  if (input) input.focus();
}

function clearReplyContext() {
  replyContext = null;
  renderReplyQuote();
}

function renderReplyQuote() {
  const bar = document.getElementById('composer-quote');
  if (!bar) return;
  if (!replyContext) {
    bar.style.display = 'none';
    bar.innerHTML = '';
    return;
  }
  const t = replyContext.time ? formatTime(replyContext.time) : '';
  bar.style.display = '';
  bar.innerHTML = `
    <span class="quote-text">↩ <strong>${esc(replyContext.from)}</strong> ${esc(t)}: ${esc(replyContext.text)}</span>
    <button class="quote-clear" onclick="clearReplyContext()" title="Clear reply">&times;</button>
  `;
}

function composerAutosize(el) {
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 160) + 'px';
}

let composerTemplates = [];
async function loadTemplateChips() {
  const wrap = document.getElementById('composer-templates');
  if (!wrap) return;
  try {
    const r = await apiFetch('/api/templates');
    if (!r.ok) return;
    const list = await r.json();
    composerTemplates = Array.isArray(list) ? list : [];
    wrap.innerHTML = composerTemplates.map((t, i) =>
      `<button type="button" class="tpl-chip" data-tpl-idx="${i}" title="${escAttr(t.body || '')}" onclick="applyTemplate(${i})">${esc(t.label || t.key || '?')}</button>`
    ).join('');
  } catch (e) {
    // silent — chips just stay empty
  }
}

let _healthTimer = null;
let _healthCache = null;

function paintHealthFromCache() {
  if (!_healthCache) return;
  (_healthCache.pools || []).forEach(p => {
    const el = document.querySelector(`.health-dot[data-health-pool="${(p.pool || '').replace(/"/g, '\\"')}"]`);
    if (!el) return;
    let cls = 'health-ok';
    const title = `${p.pool}: tmux=${p.tmux_alive ? 'up' : 'DOWN'}, ipc=${p.ipc_writable ? 'ok' : 'BAD'}, registry=${p.registry_ok ? 'ok' : 'MISSING'}, stuck=${p.stuck_warnings}, last=${p.last_activity}`;
    if (!p.tmux_alive || !p.ipc_writable || !p.registry_ok) cls = 'health-err';
    else if (p.stuck_warnings > 0) cls = 'health-warn';
    el.classList.remove('health-ok','health-warn','health-err','health-unknown');
    el.classList.add(cls);
    el.title = title;
  });
}

function openAuditModal() {
  document.getElementById('audit-modal').classList.add('active');
  refreshAuditModal();
}
function closeAuditModal() {
  document.getElementById('audit-modal').classList.remove('active');
}

// ============================================================
//  WORK LENS DRAWER (docs/plans/2026-05-11-work-lens-intervention.md)
// ============================================================
let _workLensState = { pool: null, agent: null, timer: null, lastData: null };

function openWorkLens(pool, agent) {
  if (!pool || !agent) return;
  _workLensState.pool = pool;
  _workLensState.agent = agent;
  document.getElementById('lens-agent-label').textContent = `${pool} / ${agent}`;
  document.getElementById('lens-pane').textContent = '—';
  document.getElementById('lens-cwd').textContent = '—';
  document.getElementById('lens-pane-tail').textContent = '(loading…)';
  document.getElementById('lens-git').textContent = 'cwd unavailable';
  document.getElementById('lens-test').textContent = 'none';
  document.getElementById('lens-ipc').innerHTML = '<li class="empty-state">(loading…)</li>';
  document.getElementById('lens-stale').textContent = 'unknown';
  document.getElementById('lens-stale').className = 'lens-stale-badge stale-unknown';
  document.getElementById('lens-fetched').textContent = '';
  document.getElementById('work-lens-drawer').classList.add('active');
  refreshWorkLens();
  if (_workLensState.timer) clearInterval(_workLensState.timer);
  _workLensState.timer = setInterval(refreshWorkLens, 10000);
}

function closeWorkLens() {
  document.getElementById('work-lens-drawer').classList.remove('active');
  if (_workLensState.timer) {
    clearInterval(_workLensState.timer);
    _workLensState.timer = null;
  }
  _workLensState.pool = null;
  _workLensState.agent = null;
  _workLensState.lastData = null;
}

async function refreshWorkLens() {
  const { pool, agent } = _workLensState;
  if (!pool || !agent) return;
  const url = `/api/pool/${encodeURIComponent(pool)}/agent/${encodeURIComponent(agent)}/work-context`;
  try {
    const r = await apiFetch(url);
    if (!r.ok) {
      const errBody = await r.json().catch(() => ({}));
      const msg = errBody.error || `HTTP ${r.status}`;
      document.getElementById('lens-pane-tail').textContent = 'Error: ' + msg;
      toast('Work Lens fetch failed: ' + msg, 'error');
      return;
    }
    const data = await r.json();
    document.getElementById('lens-pane').textContent = data.pane || '—';
    document.getElementById('lens-cwd').textContent = data.cwd || 'cwd unknown';
    const paneEl = document.getElementById('lens-pane-tail');
    if (data.pane_tail && data.pane_tail.trim()) {
      paneEl.textContent = data.pane_tail;
      paneEl.classList.remove('lens-banner');
    } else {
      paneEl.textContent = 'no pane output available';
      paneEl.classList.add('lens-banner');
    }
    const gitEl = document.getElementById('lens-git');
    if (data.git_status || data.git_diff_stat) {
      gitEl.textContent =
        [data.git_status || '', data.git_diff_stat || ''].filter(Boolean).join('\n');
      gitEl.classList.remove('lens-banner');
    } else {
      gitEl.textContent = data.cwd
        ? 'no git changes'
        : 'cwd unknown — git delta unavailable';
      gitEl.classList.add('lens-banner');
    }
    document.getElementById('lens-test').textContent =
      data.last_test_command || 'none';
    const ipcList = document.getElementById('lens-ipc');
    const items = data.recent_ipc || [];
    if (!items.length) {
      ipcList.innerHTML = '<li class="empty-state">(no recent IPC)</li>';
    } else {
      ipcList.innerHTML = items
        .map(it => {
          const ts = (it.ts || '').replace('T', ' ').slice(0, 19);
          const body = (it.body || '');
          const trimmed = body.length > 200 ? body.slice(0, 197) + '…' : body;
          return `<li>${esc(ts)} | ${esc(it.from || '?')} → ${esc(it.type || '?')}: ${esc(trimmed)}</li>`;
        })
        .join('');
    }
    const stale = data.stale || 'unknown';
    const badge = document.getElementById('lens-stale');
    badge.textContent = stale;
    badge.className = 'lens-stale-badge stale-' + stale;
    document.getElementById('lens-fetched').textContent =
      'fetched ' + (data.fetched_at || '');
    _workLensState.lastData = data;
  } catch (e) {
    if (e.message !== 'Unauthorized') {
      document.getElementById('lens-pane-tail').textContent =
        'Error: ' + (e.message || e);
      toast('Work Lens fetch error: ' + (e.message || e), 'error');
    }
  }
}

// Per-agent stale probes for pool detail rows. Cache TTL 30 s; cap 5
// agents per pool to keep the request burst small.
const _agentStaleCache = {};

function paintAgentStaleDot(pool, agent, state) {
  const el = document.getElementById(`agent-stale-${pool}-${agent}`);
  if (!el) return;
  el.classList.remove('stale-active', 'stale-stale', 'stale-frozen', 'stale-unknown');
  el.classList.add('stale-' + (state || 'unknown'));
  el.setAttribute('title', `Activity: ${state || 'unknown'} (active <5m, stale <15m, frozen older)`);
}

async function probeAgentStale(pool, agent) {
  try {
    const r = await apiFetch(
      `/api/pool/${encodeURIComponent(pool)}/agent/${encodeURIComponent(agent)}/work-context`
    );
    if (!r.ok) {
      paintAgentStaleDot(pool, agent, 'unknown');
      return;
    }
    const data = await r.json();
    const state = data.stale || 'unknown';
    if (!_agentStaleCache[pool]) _agentStaleCache[pool] = {};
    _agentStaleCache[pool][agent] = { state, ts: Date.now() };
    paintAgentStaleDot(pool, agent, state);
  } catch (e) {
    // silent — keep the dot at its previous color
  }
}

function refreshPoolAgentStales(poolName) {
  const p = pools.find(x => x.pool === poolName);
  if (!p) return;
  const agents = (p.agents || []).slice(0, 5);
  const cache = _agentStaleCache[poolName] || {};
  const now = Date.now();
  agents.forEach(a => {
    const aid = a.id;
    if (!aid) return;
    const cached = cache[aid];
    if (cached) paintAgentStaleDot(poolName, aid, cached.state);
    if (!cached || now - cached.ts > 30000) {
      probeAgentStale(poolName, aid);
    }
  });
}

// ============================================================
//  INTERVENTION MODAL (Work Lens step 4)
// ============================================================
let _interventionState = { action: null };

function openInterventionModal(action) {
  const { pool, agent, lastData } = _workLensState;
  if (!pool || !agent) {
    toast('Open Work Lens first', 'error');
    return;
  }
  _interventionState.action = action;
  document.getElementById('iv-action-label').textContent = action;
  document.getElementById('iv-target').textContent = `${pool} / ${agent}`;
  document.getElementById('iv-reason').value = '';
  document.getElementById('iv-reason-count').textContent = '0';
  document.getElementById('iv-error').style.display = 'none';
  document.getElementById('iv-error').textContent = '';

  const promptWrap = document.getElementById('iv-prompt-wrap');
  const promptEl = document.getElementById('iv-prompt');
  if (action === 'reprompt') {
    promptWrap.style.display = '';
    // Pre-fill with newest task body from recent_ipc if available.
    let prefill = '';
    const items = (lastData && lastData.recent_ipc) || [];
    for (let i = items.length - 1; i >= 0; i--) {
      if (items[i] && items[i].type === 'task' && items[i].body) {
        prefill = items[i].body;
        break;
      }
    }
    promptEl.value = prefill;
  } else {
    promptWrap.style.display = 'none';
    promptEl.value = '';
  }

  const abortWrap = document.getElementById('iv-abort-preview');
  const abortConfirmWrap = document.getElementById('iv-abort-confirm-wrap');
  const abortConfirm = document.getElementById('iv-abort-confirm');
  if (action === 'abort') {
    abortWrap.style.display = '';
    abortConfirmWrap.style.display = '';
    abortConfirm.checked = false;
    const tail = (lastData && lastData.pane_tail) || '';
    const last30 = tail.split('\n').slice(-30).join('\n') || '(no pane tail)';
    document.getElementById('iv-abort-pane-tail').textContent = last30;
  } else {
    abortWrap.style.display = 'none';
    abortConfirmWrap.style.display = 'none';
    abortConfirm.checked = false;
  }

  document.getElementById('intervention-modal').classList.add('active');
  updateInterventionState();
}

function closeInterventionModal() {
  document.getElementById('intervention-modal').classList.remove('active');
  _interventionState.action = null;
}

function updateInterventionState() {
  const action = _interventionState.action;
  const reason = document.getElementById('iv-reason').value;
  document.getElementById('iv-reason-count').textContent = String(reason.length);
  let ok = reason.trim().length > 0 && reason.length <= 500;
  if (action === 'reprompt') {
    const prompt = document.getElementById('iv-prompt').value;
    ok = ok && prompt.trim().length > 0;
  }
  if (action === 'abort') {
    ok = ok && document.getElementById('iv-abort-confirm').checked;
  }
  document.getElementById('iv-submit').disabled = !ok;
}

async function submitIntervention() {
  const action = _interventionState.action;
  const { pool, agent } = _workLensState;
  if (!action || !pool || !agent) return;
  const reason = document.getElementById('iv-reason').value.trim();
  const body = { action, reason };
  if (action === 'reprompt') {
    body.prompt = document.getElementById('iv-prompt').value.trim();
  }
  let url = `/api/pool/${encodeURIComponent(pool)}/agent/${encodeURIComponent(agent)}/intervene`;
  if (action === 'abort') url += '?confirm=true';
  const errEl = document.getElementById('iv-error');
  errEl.style.display = 'none';
  errEl.textContent = '';
  const submitBtn = document.getElementById('iv-submit');
  submitBtn.disabled = true;
  try {
    const r = await apiPost(url, body);
    const data = await r.json().catch(() => ({}));
    if (r.ok && data.ok) {
      toast(`Intervention ${action} sent`, 'success');
      closeInterventionModal();
      closeWorkLens();
      return;
    }
    errEl.textContent = data.error || `HTTP ${r.status}`;
    errEl.style.display = '';
  } catch (e) {
    if (e.message !== 'Unauthorized') {
      errEl.textContent = e.message || String(e);
      errEl.style.display = '';
    }
  } finally {
    updateInterventionState();
  }
}

async function refreshAuditModal() {
  await _refreshAuditInto('audit-modal-body', 'audit-modal-pool', 'audit-modal-action');
}
async function refreshAudit() {
  await _refreshAuditInto('audit-body', 'audit-filter-pool', 'audit-filter-action');
}
async function _refreshAuditInto(bodyId, poolInputId, actionInputId) {
  const body = document.getElementById(bodyId);
  if (!body) return;
  const pool = (document.getElementById(poolInputId)?.value || '').trim();
  const action = (document.getElementById(actionInputId)?.value || '').trim();
  const params = new URLSearchParams();
  if (pool) params.set('pool', pool);
  if (action) params.set('action', action);
  params.set('limit', '300');
  try {
    const r = await apiFetch('/api/audit?' + params.toString());
    if (!r.ok) { body.innerHTML = '<div class="empty-state">Audit unavailable</div>'; return; }
    const data = await r.json();
    const entries = data.entries || [];
    if (!entries.length) {
      body.innerHTML = `<div class="empty-state">No audit entries${pool || action ? ' (filtered)' : ''}</div>`;
      return;
    }
    body.innerHTML = `
      <div style="font-size:10px;color:var(--text-dim);margin-bottom:6px">
        Showing ${entries.length} of ${data.total} (newest first)
      </div>
      <div style="overflow:auto;max-height:calc(100vh - 220px)">
        <table class="audit-table">
          <thead><tr>
            <th style="width:140px">Time (UTC)</th>
            <th>Action</th>
            <th style="width:90px">Pool</th>
            <th style="width:50px">Status</th>
            <th>Detail</th>
          </tr></thead>
          <tbody>
            ${entries.map(e => {
              const t = (e.ts || '').replace('T', ' ').replace('Z', '');
              const ok = e.success !== false;
              const extra = e.extra && Object.keys(e.extra).length ? JSON.stringify(e.extra) : '';
              const err = e.error || '';
              return `<tr class="${ok ? '' : 'audit-fail'}">
                <td>${esc(t)}</td>
                <td><span class="audit-action">${esc(e.action || '')}</span></td>
                <td>${esc(e.target_pool || '')}</td>
                <td class="${ok ? 'audit-status-ok' : 'audit-status-fail'}">${ok ? 'OK' : 'FAIL'}</td>
                <td class="audit-extra">${err ? `<span style="color:#ef4444">${esc(err)}</span> ` : ''}${esc(extra)}</td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>`;
  } catch (e) {
    body.innerHTML = '<div class="empty-state">Audit fetch error</div>';
  }
}

async function refreshStuck(poolName) {
  const el = document.getElementById('stuck-panel');
  if (!el) return;
  try {
    const r = await apiFetch(`/api/pool/${encodeURIComponent(poolName)}/stuck`);
    if (!r.ok) { el.style.display = 'none'; return; }
    const data = await r.json();
    const warnings = data.warnings || [];
    if (!warnings.length) { el.style.display = 'none'; el.innerHTML = ''; return; }
    const hasErr = warnings.some(w => w.severity === 'error');
    const hasWarn = warnings.some(w => w.severity === 'warning');
    el.className = 'stuck-panel' + (hasErr ? ' has-error' : hasWarn ? ' has-warning' : '');
    el.style.display = 'block';
    el.innerHTML = `
      <div class="stuck-panel-header">
        <span>Stuck detector — ${warnings.length} issue${warnings.length > 1 ? 's' : ''}</span>
        <button class="btn btn-sm" onclick="refreshStuck('${escAttr(poolName)}')" title="Refresh">↻</button>
      </div>
      <div class="stuck-panel-list">
        ${warnings.map(w => `
          <div class="stuck-row">
            <span class="stuck-sev stuck-sev-${esc(w.severity || 'info')}">${esc(w.severity || 'info')}</span>
            <span class="stuck-agent">${esc(w.agent || '*')}</span>
            <span class="stuck-detail">${esc(w.reason || '')}: ${esc(w.detail || '')}</span>
          </div>
        `).join('')}
      </div>`;
  } catch(e) {
    el.style.display = 'none';
  }
}

async function refreshHealth() {
  try {
    const r = await apiFetch('/api/health');
    if (!r.ok) return;
    _healthCache = await r.json();
    paintHealthFromCache();
  } catch (e) { /* silent */ }
}

function startHealthPolling() {
  if (_healthTimer) return;
  refreshHealth();
  _healthTimer = setInterval(refreshHealth, 30000);
}

function applyTemplate(idx) {
  const t = composerTemplates[idx];
  if (!t) return;
  const ta = document.getElementById('composer-input');
  if (!ta || ta.disabled) {
    toast('Select a pool before applying a template', 'warning');
    return;
  }
  ta.value = t.body || '';
  ta.focus();
  composerAutosize(ta);
  composerInputChange(ta);
}

let composerMentionState = { active: false, anchor: -1, query: '', items: [], selected: 0 };

function composerInputChange(el) {
  composerAutosize(el);
  composerUpdateMention(el);
}

function composerUpdateMention(el) {
  const cursor = el.selectionStart;
  const text = el.value.slice(0, cursor);
  const at = text.lastIndexOf('@');
  if (at < 0 || /\s/.test(text.slice(at + 1))) {
    composerCloseMention();
    return;
  }
  if (at > 0 && !/\s/.test(text[at - 1])) {
    composerCloseMention();
    return;
  }
  const query = text.slice(at + 1).toLowerCase();
  const agents = (poolDetail && Array.isArray(poolDetail.agents)) ? poolDetail.agents : [];
  const items = agents
    .map(a => a.id)
    .filter(id => id && id.toLowerCase().includes(query))
    .slice(0, 8);
  if (items.length === 0) { composerCloseMention(); return; }
  composerMentionState = { active: true, anchor: at, query, items, selected: 0 };
  composerRenderMention();
}

function composerRenderMention() {
  const list = document.getElementById('composer-autocomplete');
  if (!list) return;
  list.innerHTML = composerMentionState.items.map((id, i) => `
    <div class="autocomplete-item${i === composerMentionState.selected ? ' selected' : ''}"
         data-idx="${i}" onmousedown="composerInsertMention(${i})">@${esc(id)}</div>
  `).join('');
  list.style.display = '';
}

function composerCloseMention() {
  composerMentionState = { active: false, anchor: -1, query: '', items: [], selected: 0 };
  const list = document.getElementById('composer-autocomplete');
  if (list) { list.style.display = 'none'; list.innerHTML = ''; }
}

function composerInsertMention(idx) {
  if (!composerMentionState.active) return;
  const id = composerMentionState.items[idx];
  if (!id) return;
  const el = document.getElementById('composer-input');
  const cursor = el.selectionStart;
  const before = el.value.slice(0, composerMentionState.anchor);
  const after = el.value.slice(cursor);
  const insertion = '@' + id + ' ';
  el.value = before + insertion + after;
  const newPos = before.length + insertion.length;
  el.setSelectionRange(newPos, newPos);
  composerCloseMention();
  composerAutosize(el);
  el.focus();
}

function composerKey(e) {
  if (composerMentionState.active) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      composerMentionState.selected = (composerMentionState.selected + 1) % composerMentionState.items.length;
      composerRenderMention();
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      const n = composerMentionState.items.length;
      composerMentionState.selected = (composerMentionState.selected - 1 + n) % n;
      composerRenderMention();
      return;
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      composerInsertMention(composerMentionState.selected);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      composerCloseMention();
      return;
    }
  }
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    composerSend();
  }
}

async function composerSend() {
  const input = document.getElementById('composer-input');
  const targetSel = document.getElementById('composer-target');
  const sendBtn = document.getElementById('composer-send');
  if (!selectedPool) { toast('Select a pool first', 'error'); return; }
  let message = input.value.trim();
  if (!message) return;
  if (replyContext) {
    const t = replyContext.time ? formatTime(replyContext.time) : '';
    message = '> ' + replyContext.from + (t ? ' [' + t + ']' : '') + ': ' + replyContext.text + '\n\n' + message;
  }
  sendBtn.disabled = true;
  sendBtn.textContent = '…';
  const result = await sendDashboardMessage(selectedPool, targetSel.value || 'ALL', message);
  sendBtn.textContent = 'Send';
  sendBtn.disabled = !selectedPool;
  if (result.ok) {
    recordRecentMessage(message);
    input.value = '';
    composerAutosize(input);
    clearReplyContext();
    toast('Sent', 'success');
  } else if (result.error !== 'Unauthorized') {
    toast('Send failed: ' + result.error, 'error');
  }
}

function loadRecentMessages() {
  try {
    const raw = localStorage.getItem('dashboard_recent_msgs');
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter(s => typeof s === 'string') : [];
  } catch (e) { return []; }
}

function recordRecentMessage(msg) {
  const trimmed = (msg || '').trim();
  if (!trimmed) return;
  let list = loadRecentMessages().filter(s => s !== trimmed);
  list.unshift(trimmed);
  list = list.slice(0, 10);
  try { localStorage.setItem('dashboard_recent_msgs', JSON.stringify(list)); } catch (e) {}
}

function composerToggleRecent() {
  const list = document.getElementById('composer-recent');
  const auto = document.getElementById('composer-autocomplete');
  if (!list) return;
  if (list.style.display !== 'none') { list.style.display = 'none'; return; }
  if (auto) auto.style.display = 'none';
  const items = loadRecentMessages();
  if (items.length === 0) {
    list.innerHTML = '<div class="autocomplete-item" style="opacity:0.6">no recent messages</div>';
  } else {
    list.innerHTML = items.map((m, i) => {
      const preview = m.length > 80 ? m.slice(0, 80) + '…' : m;
      return `<div class="autocomplete-item" onmousedown="composerInsertRecent(${i})" title="${escAttr(m)}">${esc(preview)}</div>`;
    }).join('');
  }
  list.style.display = '';
  // Close on outside click
  setTimeout(() => {
    document.addEventListener('mousedown', composerRecentOutside, { once: true });
  }, 0);
}

function composerRecentOutside(e) {
  const list = document.getElementById('composer-recent');
  const btn = document.getElementById('composer-recent-btn');
  if (!list) return;
  if (list.contains(e.target) || (btn && btn.contains(e.target))) {
    document.addEventListener('mousedown', composerRecentOutside, { once: true });
    return;
  }
  list.style.display = 'none';
}

function composerInsertRecent(idx) {
  const items = loadRecentMessages();
  const msg = items[idx];
  if (!msg) return;
  const el = document.getElementById('composer-input');
  el.value = msg;
  composerAutosize(el);
  document.getElementById('composer-recent').style.display = 'none';
  el.focus();
}

function updateComposer() {
  composerCloseMention();
  const input = document.getElementById('composer-input');
  const sendBtn = document.getElementById('composer-send');
  const targetSel = document.getElementById('composer-target');
  if (!input || !sendBtn || !targetSel) return;
  const enabled = !!selectedPool;
  input.disabled = !enabled;
  sendBtn.disabled = !enabled;
  targetSel.disabled = !enabled;
  const recentBtn = document.getElementById('composer-recent-btn');
  if (recentBtn) recentBtn.disabled = !enabled;
  input.placeholder = enabled
    ? 'Message ' + (selectedPool || '') + ' (Enter to send, Shift+Enter newline)'
    : 'Select a pool to send messages…';
  // Populate targets
  const prev = targetSel.value;
  let html = '<option value="ALL">ALL (broadcast)</option>';
  if (poolDetail && Array.isArray(poolDetail.agents)) {
    poolDetail.agents.forEach(a => {
      html += `<option value="${esc(a.id)}">${esc(a.id)}</option>`;
    });
  }
  targetSel.innerHTML = html;
  if ([...targetSel.options].some(o => o.value === prev)) targetSel.value = prev;
}

// ============================================================
//  NEW POOL
// ============================================================
let _poolTemplates = null;
let _selectedTemplate = 'pair';

async function loadPoolTemplates() {
  const wrap = document.getElementById('np-templates');
  if (!wrap) return;
  wrap.innerHTML = '<div style="font-size:11px;color:var(--text-muted)">Loading...</div>';
  try {
    const res = await apiFetch('/api/pool/templates');
    const data = await res.json();
    _poolTemplates = data.templates || [];
  } catch(err) {
    wrap.innerHTML = '<div style="font-size:11px;color:#e55">Failed to load templates</div>';
    return;
  }
  renderPoolTemplates();
}

function renderPoolTemplates() {
  const wrap = document.getElementById('np-templates');
  if (!wrap || !_poolTemplates) return;
  wrap.innerHTML = '';
  _poolTemplates.forEach(t => {
    const id = `np-tpl-${t.id}`;
    const div = document.createElement('label');
    div.className = 'np-template' + (t.id === _selectedTemplate ? ' active' : '');
    div.innerHTML = `<input type="radio" name="np-template" id="${id}" value="${t.id}"${t.id === _selectedTemplate ? ' checked' : ''}><span>${t.label}</span>`;
    div.addEventListener('click', () => selectPoolTemplate(t.id));
    wrap.appendChild(div);
  });
  applyTemplateUI();
}

function selectPoolTemplate(id) {
  _selectedTemplate = id;
  document.querySelectorAll('#np-templates .np-template').forEach(el => {
    const input = el.querySelector('input');
    const match = input && input.value === id;
    el.classList.toggle('active', match);
    if (input) input.checked = match;
  });
  applyTemplateUI();
}

function applyTemplateUI() {
  if (!_poolTemplates) return;
  const tpl = _poolTemplates.find(t => t.id === _selectedTemplate);
  if (!tpl) return;
  const note = document.getElementById('np-template-note');
  if (note) {
    if (tpl.note) {
      note.textContent = tpl.note;
      note.style.display = '';
    } else {
      note.style.display = 'none';
    }
  }
  const preview = document.getElementById('np-sessions-preview');
  const orchFields = document.getElementById('np-orch-fields');
  const name = document.getElementById('np-name').value.trim() || '<name>';
  if (tpl.multi_session) {
    if (preview) {
      preview.textContent = `Sessions: pool-${name}, pool-${name}-orch`;
      preview.style.display = '';
    }
    if (orchFields) orchFields.style.display = '';
  } else {
    if (preview) preview.style.display = 'none';
    if (orchFields) orchFields.style.display = 'none';
  }
  if (tpl.agents) {
    const agentsBox = document.getElementById('np-agents');
    if (agentsBox && !agentsBox.dataset.userEdited) {
      const rows = tpl.agents.split(',').map(s => s.trim()).filter(Boolean);
      agentsBox.innerHTML = rows.map(spec => {
        const [aid, atype] = spec.split(':');
        const opts = ['claude', 'codex', 'gemini'].map(t =>
          `<option value="${t}"${t === atype ? ' selected' : ''}>${t === 'claude' ? 'Claude Code' : t === 'codex' ? 'Codex CLI' : 'Gemini CLI'}</option>`
        ).join('');
        return `<div class="agent-row"><input type="text" value="${aid}"><select>${opts}</select><button class="remove-agent-row" onclick="removeAgentRow(this)" title="Remove">&times;</button></div>`;
      }).join('');
    }
  }
}

function openNewPoolModal() {
  document.getElementById('np-project-dir').value = '';
  document.getElementById('np-name').value = '';
  document.getElementById('np-autocomplete').style.display = 'none';
  _selectedTemplate = 'pair';
  const agentsBox = document.getElementById('np-agents');
  if (agentsBox) delete agentsBox.dataset.userEdited;
  loadPoolTemplates();
  // Reset agents to default
  document.getElementById('np-agents').innerHTML = `
    <div class="agent-row">
      <input type="text" placeholder="ID (e.g. CC)" value="CC">
      <select>
        <option value="claude">Claude Code</option>
        <option value="codex">Codex CLI</option>
      </select>
      <button class="remove-agent-row" onclick="removeAgentRow(this)" title="Remove">&times;</button>
    </div>
    <div class="agent-row">
      <input type="text" placeholder="ID (e.g. CX)" value="CX">
      <select>
        <option value="codex">Codex CLI</option>
        <option value="claude">Claude Code</option>
      </select>
      <button class="remove-agent-row" onclick="removeAgentRow(this)" title="Remove">&times;</button>
    </div>`;
  document.getElementById('new-pool-modal').classList.add('active');
  document.getElementById('np-project-dir').focus();
}

function markAgentsEdited() {
  const box = document.getElementById('np-agents');
  if (box) box.dataset.userEdited = '1';
}

function addAgentRow() {
  const container = document.getElementById('np-agents');
  if (container) container.dataset.userEdited = '1';
  const row = document.createElement('div');
  row.className = 'agent-row';
  row.innerHTML = `
    <input type="text" placeholder="ID">
    <select>
      <option value="claude">Claude Code</option>
      <option value="codex">Codex CLI</option>
    </select>
    <button class="remove-agent-row" onclick="removeAgentRow(this)" title="Remove">&times;</button>`;
  container.appendChild(row);
}

function removeAgentRow(btn) {
  const row = btn.parentElement;
  const container = row.parentElement;
  if (container.children.length > 1) {
    container.dataset.userEdited = '1';
    row.remove();
  }
}

let projectSuggestTimeout = null;
async function fetchProjectSuggestions(val) {
  clearTimeout(projectSuggestTimeout);
  if (!val || val.length < 2) {
    document.getElementById('np-autocomplete').style.display = 'none';
    return;
  }
  projectSuggestTimeout = setTimeout(async () => {
    try {
      const data = await apiJSON('/api/projects?q=' + encodeURIComponent(val));
      const list = document.getElementById('np-autocomplete');
      if (Array.isArray(data) && data.length > 0) {
        list.innerHTML = data.map(d => {
          const path = (d && typeof d === 'object') ? (d.path || '') : String(d);
          const name = (d && typeof d === 'object') ? (d.name || path) : String(d);
          const ipcMark = (d && d.has_ipc) ? ' <span style="color:var(--green);font-size:11px">[ipc]</span>' : '';
          return `<div class="autocomplete-item" onclick="selectProject('${escAttr(path)}')">${esc(name)} <span style="color:var(--text-dim);font-size:11px">${esc(path)}</span>${ipcMark}</div>`;
        }).join('');
        list.style.display = '';
      } else {
        list.style.display = 'none';
      }
    } catch(e) {
      document.getElementById('np-autocomplete').style.display = 'none';
    }
  }, 300);
}

function selectProject(path) {
  document.getElementById('np-project-dir').value = path;
  document.getElementById('np-autocomplete').style.display = 'none';
  // Auto-fill pool name from directory name
  const parts = path.replace(/\/+$/, '').split('/');
  const name = parts[parts.length - 1] || '';
  if (!document.getElementById('np-name').value) {
    document.getElementById('np-name').value = name;
  }
}

async function doCreatePool() {
  const projectDir = document.getElementById('np-project-dir').value.trim();
  const name = document.getElementById('np-name').value.trim();
  if (!projectDir) { toast('Project directory is required', 'error'); return; }
  if (!name) { toast('Pool name is required', 'error'); return; }

  // Collect agents
  const rows = document.querySelectorAll('#np-agents .agent-row');
  const agents = [];
  rows.forEach(row => {
    const id = row.querySelector('input').value.trim();
    const type = row.querySelector('select').value;
    if (id) agents.push(id + ':' + type);
  });

  if (agents.length === 0) { toast('At least one agent is required', 'error'); return; }

  const btn = document.getElementById('np-create-btn');
  btn.textContent = 'Creating...';
  btn.disabled = true;

  try {
    const template = _selectedTemplate || 'pair';
    const payload = {
      template: template,
      project_dir: projectDir,
      name: name,
      agents_override: agents.join(','),
    };
    const tpl = (_poolTemplates || []).find(t => t.id === template);
    if (tpl && tpl.multi_session) {
      const orchId = (document.getElementById('np-orch-id').value || 'ORCH').trim();
      const orchType = (document.getElementById('np-orch-type').value || 'claude').trim();
      payload.orch_id = orchId;
      payload.orch_type = orchType;
    }
    const res = await apiPost('/api/pool/start-template', payload);
    const data = await res.json();
    if (res.ok && data.ok) {
      closeAllModals();
      toast('Pool "' + name + '" created', 'success');
    } else {
      const parts = ['Failed: ' + (data.error || 'unknown error')];
      if (data.hint) parts.push(data.hint);
      else if (data.regex) parts.push('expected ' + data.regex);
      toast(parts.join(' — '), 'error');
    }
  } catch(err) {
    if (err.message !== 'Unauthorized') toast('Error: ' + err.message, 'error');
  } finally {
    btn.textContent = 'Create Pool';
    btn.disabled = false;
  }
}

// ============================================================
//  POOL LIFECYCLE
// ============================================================
async function doStop() {
  if (!selectedPool || !poolDetail) return;
  doStopPool(poolDetail.session, poolDetail.pool);
}

async function doRestart() {
  if (!selectedPool || !poolDetail) return;
  doRestartPool(poolDetail.session, poolDetail.pool);
}

async function doStopPool(session, poolName) {
  const confirmed = await confirmDialog(`Stop pool "${poolName}"? This will kill the tmux session and all agents.`);
  if (!confirmed) return;

  try {
    const res = await apiPost('/api/pool/stop', { session });
    const data = await res.json();
    if (res.ok && data.ok) {
      toast('Pool "' + poolName + '" stopped', 'success');
      if (selectedPool === poolName) {
        selectedPool = null;
        poolDetail = null;
        renderDetail();
      }
    } else {
      toast('Failed: ' + (data.error || 'unknown'), 'error');
    }
  } catch(err) {
    if (err.message !== 'Unauthorized') toast('Error: ' + err.message, 'error');
  }
}

async function doRestartPool(session, poolName) {
  const confirmed = await confirmDialog(`Restart pool "${poolName}"? This will stop and re-create the pool.`);
  if (!confirmed) return;

  try {
    const res = await apiPost('/api/pool/restart', { session, pool: poolName });
    const data = await res.json();
    if (res.ok && data.ok) {
      toast('Pool "' + poolName + '" restarting...', 'info');
    } else {
      toast('Failed: ' + (data.error || 'unknown'), 'error');
    }
  } catch(err) {
    if (err.message !== 'Unauthorized') toast('Error: ' + err.message, 'error');
  }
}

// ============================================================
//  ADD / REMOVE AGENT
// ============================================================
function openAddAgentModal() {
  if (!selectedPool || !poolDetail) { toast('Select a pool first', 'error'); return; }
  document.getElementById('aa-id').value = '';
  document.getElementById('add-agent-modal').classList.add('active');
  document.getElementById('aa-id').focus();
}

async function doAddAgent() {
  const id = document.getElementById('aa-id').value.trim();
  const type = document.getElementById('aa-type').value;
  if (!id) { toast('Agent ID is required', 'error'); return; }

  try {
    const res = await apiPost('/api/pool/add-agent', {
      session: poolDetail.session,
      id: id,
      type: type
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      closeAllModals();
      toast('Agent "' + id + '" added', 'success');
      selectPool(selectedPool, poolDetail.session);
    } else {
      toast('Failed: ' + (data.error || 'unknown'), 'error');
    }
  } catch(err) {
    if (err.message !== 'Unauthorized') toast('Error: ' + err.message, 'error');
  }
}

function openRemoveAgentModal() {
  if (!selectedPool || !poolDetail) { toast('Select a pool first', 'error'); return; }
  const sel = document.getElementById('ra-agent');
  sel.innerHTML = '';
  (poolDetail.agents || []).forEach(a => {
    sel.innerHTML += `<option value="${esc(a.id)}">${esc(a.id)} (${esc(a.status || 'unknown')})</option>`;
  });
  document.getElementById('remove-agent-modal').classList.add('active');
}

async function doRemoveAgent() {
  const agentId = document.getElementById('ra-agent').value;
  if (!agentId) return;

  const confirmed = await confirmDialog(`Remove agent "${agentId}" from pool "${poolDetail.pool}"?`);
  if (!confirmed) return;

  try {
    const res = await apiPost('/api/pool/remove-agent', {
      session: poolDetail.session,
      agent_id: agentId
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      closeAllModals();
      toast('Agent "' + agentId + '" removed', 'success');
      selectPool(selectedPool, poolDetail.session);
    } else {
      toast('Failed: ' + (data.error || 'unknown'), 'error');
    }
  } catch(err) {
    if (err.message !== 'Unauthorized') toast('Error: ' + err.message, 'error');
  }
}

// ============================================================
//  COPY ATTACH
// ============================================================
function copyAttach(session) {
  const cmd = `tmux attach -t ${session}`;
  navigator.clipboard.writeText(cmd).then(() => {
    toast('Copied: ' + cmd, 'success');
  }).catch(() => {
    prompt('Copy this command:', cmd);
  });
}

// ============================================================
//  CONFIRM DIALOG
// ============================================================
function confirmDialog(text) {
  return new Promise((resolve) => {
    document.getElementById('confirm-text').textContent = text;
    document.getElementById('confirm-dialog').classList.add('active');
    confirmResolveFn = resolve;
  });
}

function confirmResolve(value) {
  document.getElementById('confirm-dialog').classList.remove('active');
  if (confirmResolveFn) {
    confirmResolveFn(value);
    confirmResolveFn = null;
  }
}

// ============================================================
//  MODALS
// ============================================================
function closeAllModals() {
  document.querySelectorAll('.modal-overlay').forEach(m => m.classList.remove('active'));
  if (document.getElementById('work-lens-drawer')?.classList.contains('active')) {
    closeWorkLens();
  }
}

// ============================================================
//  TOAST
// ============================================================
function toast(msg, type = 'info') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.3s';
    setTimeout(() => el.remove(), 300);
  }, 3500);
}

// ============================================================
//  UTILITIES
// ============================================================
function esc(s) {
  if (s === null || s === undefined) return '';
  const d = document.createElement('div');
  d.textContent = String(s);
  return d.innerHTML;
}

function escAttr(s) {
  return esc(s).replace(/'/g, '&#39;').replace(/"/g, '&quot;');
}

// ============================================================
//  AUTO-REFRESH MESSAGES (fallback if SSE message events not coming)
// ============================================================
setInterval(async () => {
  if (!selectedPool) return;
  try {
    const res = await apiFetch(`/api/messages/${encodeURIComponent(selectedPool)}?limit=50`);
    if (res.ok) {
      const msgs = await res.json();
      if (Array.isArray(msgs) && msgs.length > 0) {
        let added = false;
        msgs.forEach(m => {
          const exists = allMessages.some(existing =>
            existing.time === m.time && existing.from === m.from && existing.text === m.text
          );
          if (!exists) {
            allMessages.push(m);
            added = true;
          }
        });
        if (added) {
          allMessages.sort((a, b) => (a.time || '').localeCompare(b.time || ''));
          if (allMessages.length > 500) allMessages = allMessages.slice(-500);
          if (messagesPaused) {
            updatePauseButton();
          } else {
            renderMessages();
          }
        }
      }
    }
  } catch(e) {}
}, 10000);

// ============================================================
//  SEND TO PANE / CAPTURE
// ============================================================
async function sendToPane(pool, agent, text, opts) {
  if (!pool || !agent || text == null) return;
  const enter = !opts || opts.enter !== false;
  try {
    const res = await apiPost('/api/pane/send', { pool, agent, text, enter });
    const data = await res.json().catch(() => ({}));
    if (data.ok) {
      toast(`Sent to ${agent} pane`, 'success');
    } else {
      toast(`Send failed: ${data.error || 'unknown'}`, 'error');
    }
  } catch (e) {
    toast(`Send error: ${e.message || e}`, 'error');
  }
}

async function captureAndShare(termId) {
  const state = terminals[termId];
  if (!state || !state.session) {
    toast('Connect a terminal first', 'error');
    return;
  }
  const ownerPool = pools.find(p => p.session === state.session);
  if (!ownerPool) { toast('Pool not found for terminal', 'error'); return; }
  // Resolve agent id from pane index. state.pane is the integer index used
  // in the WebSocket URL; agent.pane may be either a bare index or a full
  // tmux target ("pool-foo:1.3"), so prefer agent.pane_index when present.
  const paneStr = String(state.pane);
  const agent = (ownerPool.agents || []).find(a => {
    if (a.pane_index != null && String(a.pane_index) === paneStr) return true;
    const tail = a.pane ? String(a.pane).match(/(\d+)$/) : null;
    return tail ? tail[1] === paneStr : false;
  });
  const agentId = agent
    ? agent.id
    : (paneStr === '1' ? 'CC' : paneStr === '2' ? 'CX' : '');
  if (!agentId) { toast('Cannot resolve agent for pane', 'error'); return; }
  try {
    const res = await apiPost('/api/pane/capture', { pool: ownerPool.pool, agent: agentId, share: true });
    const data = await res.json().catch(() => ({}));
    if (data.ok) toast(`Screen shared from ${agentId}`, 'success');
    else toast(`Capture failed: ${data.error || 'unknown'}`, 'error');
  } catch (e) {
    toast(`Capture error: ${e.message || e}`, 'error');
  }
}

function bindMsgActions() {
  const container = document.getElementById('msg-container');
  if (!container || container._actionsBound) return;
  container._actionsBound = true;
  container.addEventListener('click', (e) => {
    const btn = e.target.closest('.msg-act');
    if (!btn) return;
    e.stopPropagation();
    const copyText = btn.dataset.copy;
    if (copyText != null) {
      navigator.clipboard.writeText(copyText).then(
        () => toast('Copied', 'success'),
        () => toast('Copy failed', 'error')
      );
      return;
    }
    const pool = btn.dataset.pool;
    const agent = btn.dataset.agent;
    const text = btn.dataset.text;
    if (pool && agent && text != null) sendToPane(pool, agent, text);
  });
}

function setActiveTerm(termId) {
  state_lastActiveTerm = termId;
  document.querySelectorAll('.panel-terminal, .panel-terminal1, .panel-terminal2, #panel-terminal')
    .forEach(p => p.classList.remove('term-focused'));
  const panelId = termId === 1 ? 'panel-terminal' :
                  termId === 'd1' ? 'panel-terminal1' :
                  termId === 'd2' ? 'panel-terminal2' : null;
  if (panelId) {
    const el = document.getElementById(panelId);
    if (el) el.classList.add('term-focused');
  }
}
let state_lastActiveTerm = null;

// ============================================================
//  INIT
// ============================================================
function init() {
  // Restore layout
  if (currentLayout) {
    document.getElementById('layout-select').value = currentLayout;
  }
  applyLayout();

  // Restore notification/sound toggle UI from persisted state
  const sndBtn = document.getElementById('sound-toggle');
  if (sndBtn) sndBtn.classList.toggle('active', soundEnabled);
  const ntfBtn = document.getElementById('notif-toggle');
  if (ntfBtn) ntfBtn.classList.toggle('active', notifEnabled);
  // Theme glyph matches the restored data-theme on first paint.
  _setThemeGlyph();

  // Mobile observers: narrow flag on <html>, swipe between panels, and
  // header-shrink on scroll-down. All guard themselves so desktop is
  // unaffected.
  wireNarrowObserver();
  wireSwipeNav();
  wireHeaderShrink();

  // Restore density (F02)
  applyDensity();

  // Init composer (F07)
  updateComposer();

  // Load template chips (F24)
  loadTemplateChips();

  // Start health polling (F25)
  startHealthPolling();

  // Connect SSE
  connectSSE();

  // Bind delegated message actions (send-to-pane / copy)
  bindMsgActions();

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeAllModals();
      confirmResolve(false);
    }
    // "/" focuses message search (when not typing in an input)
    const inEditable = e.target && (
      e.target.tagName === 'INPUT' ||
      e.target.tagName === 'TEXTAREA' ||
      e.target.isContentEditable
    );
    if (e.key === '/' && !inEditable && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const s = document.getElementById('msg-filter-search');
      if (s) { e.preventDefault(); s.focus(); s.select(); }
    }
    // F16: 1/2/3/4 switch layouts
    if (!inEditable && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
      const layoutMap = { '1': 'overview', '2': 'focus', '3': 'dual', '4': 'command' };
      if (layoutMap[e.key]) { e.preventDefault(); setLayout(layoutMap[e.key]); return; }
    }
    // F16: j/k cycle highlighted message
    if (!inEditable && (e.key === 'j' || e.key === 'k') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      moveSelectedMessage(e.key === 'j' ? 1 : -1);
    }
    // Work Lens: 'l' opens Lens for focused / first agent of selected pool
    if (!inEditable && e.key === 'l' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
      const focused = document.activeElement;
      if (focused && focused.classList && focused.classList.contains('agent-lens-btn')) {
        e.preventDefault();
        focused.click();
        return;
      }
      if (selectedPool) {
        const btn = document.querySelector(
          `.agent-lens-btn[data-pool="${CSS.escape(selectedPool)}"]`
        );
        if (btn) { e.preventDefault(); btn.click(); return; }
      }
    }
    // Ctrl+1 / Ctrl+2 → focus terminals (dual mode preferred, else single)
    if ((e.ctrlKey || e.metaKey) && (e.key === '1' || e.key === '2') && !e.shiftKey) {
      const map = { '1': ['d1', 1], '2': ['d2', 1] };
      const candidates = map[e.key] || [];
      for (const tid of candidates) {
        const st = terminals[tid];
        if (st && st.term) {
          e.preventDefault();
          st.term.focus();
          setActiveTerm(tid);
          return;
        }
      }
    }
  });

  // Composer Ctrl+Enter / Cmd+Enter sends
  const composer = document.getElementById('composer-input');
  if (composer) {
    composer.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        if (typeof composerSend === 'function') composerSend();
      }
    });
  }

  // Close autocomplete on outside click
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#np-project-dir') && !e.target.closest('#np-autocomplete')) {
      document.getElementById('np-autocomplete').style.display = 'none';
    }
  });
}

// ============================================================
//  MOBILE OBSERVERS (#3 slice 2)
// ============================================================
function wireNarrowObserver() {
  if (!window.matchMedia) return;
  const mq = window.matchMedia('(max-width: 900px)');
  const apply = () => {
    if (mq.matches) {
      document.documentElement.dataset.narrow = '1';
    } else {
      delete document.documentElement.dataset.narrow;
      const h = document.querySelector('.header');
      if (h) h.classList.remove('collapsed');
    }
  };
  apply();
  if (mq.addEventListener) mq.addEventListener('change', apply);
  else if (mq.addListener) mq.addListener(apply);
}

function _layoutPanels() {
  const grid = document.getElementById('layout-container');
  if (!grid) return [];
  return Array.from(grid.querySelectorAll(':scope > .panel'))
    .filter(p => p.offsetParent !== null);
}

function _scrollPanelStep(dir) {
  const grid = document.getElementById('layout-container');
  if (!grid) return;
  const panels = _layoutPanels();
  if (!panels.length) return;
  const containerTop = grid.getBoundingClientRect().top;
  let curIdx = 0;
  for (let i = 0; i < panels.length; i++) {
    const t = panels[i].getBoundingClientRect().top - containerTop;
    if (t <= 4) curIdx = i;
    else break;
  }
  const nextIdx = Math.min(panels.length - 1, Math.max(0, curIdx + dir));
  panels[nextIdx].scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function wireSwipeNav() {
  const grid = document.getElementById('layout-container');
  if (!grid) return;
  let startX = 0, startY = 0, tracking = false;
  grid.addEventListener('pointerdown', (e) => {
    if (!document.documentElement.dataset.narrow) return;
    if (e.pointerType !== 'touch') return;
    // Ignore swipes inside terminal or scrolling lists.
    if (e.target && e.target.closest && e.target.closest(
      '.xterm, .panel-terminal, .panel-terminal1, .panel-terminal2, .msg-list, textarea, input'
    )) return;
    startX = e.clientX; startY = e.clientY; tracking = true;
  });
  grid.addEventListener('pointermove', (e) => {
    if (!tracking) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 20) tracking = false;
  });
  grid.addEventListener('pointerup', (e) => {
    if (!tracking) return;
    tracking = false;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (Math.abs(dx) < 60) return;
    if (Math.abs(dy) > Math.abs(dx)) return;
    _scrollPanelStep(dx < 0 ? 1 : -1);
  });
  grid.addEventListener('pointercancel', () => { tracking = false; });
}

function wireHeaderShrink() {
  const grid = document.getElementById('layout-container');
  const header = document.querySelector('.header');
  if (!grid || !header) return;
  let lastY = 0;
  let accum = 0;
  grid.addEventListener('scroll', () => {
    if (!document.documentElement.dataset.narrow) {
      header.classList.remove('collapsed');
      return;
    }
    const y = grid.scrollTop;
    const dy = y - lastY;
    accum += dy;
    if (accum > 12) {
      header.classList.add('collapsed');
      accum = 0;
    } else if (accum < -12) {
      header.classList.remove('collapsed');
      accum = 0;
    }
    if (y <= 4) header.classList.remove('collapsed');
    lastY = y;
  }, { passive: true });
}

// ============================================================
//  CMD-K COMMAND PALETTE (#1)
// ============================================================
const _cmdk = { open: false, root: null, filtered: [], selectedIdx: 0 };

const CMDK_TYPE_META = {
  pool:    { tag: 'P', cls: 'cmdk-tag-pool',    weight: 1.4 },
  agent:   { tag: 'A', cls: 'cmdk-tag-agent',   weight: 1.3 },
  action:  { tag: '>', cls: 'cmdk-tag-action',  weight: 1.1 },
  message: { tag: 'M', cls: 'cmdk-tag-message', weight: 1.0 },
};

function _cmdkEscape(s) { return esc(String(s == null ? '' : s)); }

function ensureCmdkDOM() {
  if (_cmdk.root) return _cmdk.root;
  const root = document.createElement('div');
  root.className = 'cmdk-overlay';
  root.id = 'cmdk-overlay';
  root.innerHTML = `
    <div class="cmdk-card" id="cmdk-card" onclick="event.stopPropagation()">
      <input class="cmdk-input" id="cmdk-input" type="text" placeholder="Search pools, agents, actions, messages…" autocomplete="off" spellcheck="false">
      <div class="cmdk-list" id="cmdk-list"></div>
      <div class="cmdk-hint">
        <span>Enter run · Esc close · ↑↓ navigate</span>
        <span>Ctrl+K to toggle</span>
      </div>
    </div>
  `;
  root.addEventListener('click', (e) => { if (e.target === root) closeCmdk(); });
  document.body.appendChild(root);
  const input = root.querySelector('#cmdk-input');
  input.addEventListener('input', () => {
    _cmdk.selectedIdx = 0;
    renderCmdkResults();
  });
  input.addEventListener('keydown', onCmdkKey);
  root.querySelector('#cmdk-list').addEventListener('click', (e) => {
    const row = e.target.closest('.cmdk-row');
    if (!row) return;
    const idx = parseInt(row.dataset.idx, 10);
    if (!isNaN(idx)) { _cmdk.selectedIdx = idx; runCmdkSelected(); }
  });
  _cmdk.root = root;
  return root;
}

function openCmdk() {
  const root = ensureCmdkDOM();
  root.classList.add('active');
  _cmdk.open = true;
  _cmdk.selectedIdx = 0;
  const input = root.querySelector('#cmdk-input');
  input.value = '';
  input.focus();
  renderCmdkResults();
}

function closeCmdk() {
  if (!_cmdk.root) return;
  _cmdk.root.classList.remove('active');
  _cmdk.open = false;
}

function buildCmdkEntries() {
  const out = [];
  (pools || []).forEach(p => {
    if (!p || !p.pool) return;
    const agentCount = (p.agents || []).length;
    const unread = (p.agents || []).reduce((s, a) => s + (a.unread || 0), 0);
    out.push({
      type: 'pool',
      label: p.pool,
      subtitle: `${agentCount} agent${agentCount === 1 ? '' : 's'}${unread ? ' · unread ' + unread : ''}`,
      data: { pool: p.pool, session: p.session },
    });
    (p.agents || []).forEach(a => {
      if (!a || !a.id) return;
      out.push({
        type: 'agent',
        label: `${a.id} @ ${p.pool}`,
        subtitle: 'Open Work Lens',
        data: { pool: p.pool, agent: a.id, session: p.session },
      });
    });
  });
  out.push({ type: 'action', label: 'Open audit', subtitle: 'Audit log modal', data: { fn: 'audit' } });
  out.push({ type: 'action', label: 'Send message', subtitle: 'Open send modal for selected pool', data: { fn: 'send' } });
  out.push({ type: 'action', label: 'Toggle sound',         subtitle: 'Notification sound on/off', data: { fn: 'toggleSound' } });
  out.push({ type: 'action', label: 'Toggle notifications', subtitle: 'Browser notifications on/off', data: { fn: 'toggleNotif' } });
  out.push({ type: 'action', label: 'Toggle theme',         subtitle: 'Switch dark / light theme', data: { fn: 'toggleTheme' } });
  out.push({ type: 'action', label: 'Reload',               subtitle: 'Reload dashboard', data: { fn: 'reload' } });
  (pools || []).forEach(p => {
    (p.agents || []).forEach(a => {
      if (!a || !a.id) return;
      out.push({
        type: 'action',
        label: `Restart agent ${a.id}`,
        subtitle: `in ${p.pool}`,
        data: { fn: 'restartAgent', session: p.session, pool: p.pool, agent: a.id },
      });
      out.push({
        type: 'action',
        label: `Lens ${a.id}`,
        subtitle: `Work Lens drawer for ${a.id} @ ${p.pool}`,
        data: { fn: 'lens', pool: p.pool, agent: a.id },
      });
    });
  });
  const msgs = (allMessages || []).slice(-30);
  msgs.forEach((m, i) => {
    const body = (m.text || m.message || m.body || '').replace(/\s+/g, ' ').trim();
    if (!body) return;
    out.push({
      type: 'message',
      label: `${m.from || '?'} → ${m.to || '?'}: ${body.slice(0, 80)}${body.length > 80 ? '…' : ''}`,
      subtitle: `${m.pool || ''} · ${m.time || ''}`,
      data: { msgIdx: (allMessages.length - msgs.length) + i },
    });
  });
  return out;
}

function cmdkScore(needle, hay) {
  if (!needle) return 0.001;
  const tokens = needle.toLowerCase().split(/\s+/).filter(Boolean);
  const lower = (hay || '').toLowerCase();
  if (!lower) return 0;
  let score = 0;
  for (const tok of tokens) {
    const pos = lower.indexOf(tok);
    if (pos < 0) return 0;
    score += (1 / (pos + 1)) + (tok.length / lower.length);
  }
  return score;
}

function highlightMatches(hay, needle) {
  const text = String(hay == null ? '' : hay);
  if (!needle) return _cmdkEscape(text);
  const lower = text.toLowerCase();
  const tokens = needle.toLowerCase().split(/\s+/).filter(Boolean);
  const ranges = [];
  tokens.forEach(t => {
    let from = 0;
    while (true) {
      const idx = lower.indexOf(t, from);
      if (idx < 0) break;
      ranges.push([idx, idx + t.length]);
      from = idx + t.length;
    }
  });
  if (!ranges.length) return _cmdkEscape(text);
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  let html = '';
  let pos = 0;
  for (const [a, b] of merged) {
    html += _cmdkEscape(text.slice(pos, a));
    html += '<span class="cmdk-match">' + _cmdkEscape(text.slice(a, b)) + '</span>';
    pos = b;
  }
  html += _cmdkEscape(text.slice(pos));
  return html;
}

function renderCmdkResults() {
  if (!_cmdk.root) return;
  const input = _cmdk.root.querySelector('#cmdk-input');
  const list = _cmdk.root.querySelector('#cmdk-list');
  const q = (input.value || '').trim();
  const all = buildCmdkEntries();
  let filtered;
  if (!q) {
    filtered = all.slice(0, 20);
  } else {
    const scored = [];
    for (const e of all) {
      const meta = CMDK_TYPE_META[e.type];
      const base = cmdkScore(q, `${e.label} ${e.subtitle || ''}`);
      if (base <= 0) continue;
      scored.push({ e, s: base * (meta ? meta.weight : 1) });
    }
    scored.sort((a, b) => b.s - a.s);
    filtered = scored.slice(0, 50).map(x => x.e);
  }
  _cmdk.filtered = filtered;
  if (_cmdk.selectedIdx >= filtered.length) _cmdk.selectedIdx = 0;
  if (!filtered.length) {
    list.innerHTML = '<div class="cmdk-empty">No matches</div>';
    return;
  }
  list.innerHTML = filtered.map((e, i) => {
    const meta = CMDK_TYPE_META[e.type] || { tag: '?', cls: '' };
    const active = i === _cmdk.selectedIdx ? ' active' : '';
    return `
      <div class="cmdk-row${active}" data-idx="${i}">
        <span class="cmdk-tag ${meta.cls}">${esc(meta.tag)}</span>
        <span class="cmdk-label">
          <div class="cmdk-title">${highlightMatches(e.label, q)}</div>
          <div class="cmdk-subtitle">${highlightMatches(e.subtitle || '', q)}</div>
        </span>
      </div>
    `;
  }).join('');
  const activeEl = list.querySelector('.cmdk-row.active');
  if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
}

function onCmdkKey(e) {
  if (e.key === 'Escape') { e.preventDefault(); closeCmdk(); return; }
  if (e.key === 'Enter')  { e.preventDefault(); runCmdkSelected(); return; }
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    _cmdk.selectedIdx = Math.min(_cmdk.filtered.length - 1, _cmdk.selectedIdx + 1);
    renderCmdkResults();
    return;
  }
  if (e.key === 'ArrowUp') {
    e.preventDefault();
    _cmdk.selectedIdx = Math.max(0, _cmdk.selectedIdx - 1);
    renderCmdkResults();
    return;
  }
  if (e.key === 'Home') {
    e.preventDefault();
    _cmdk.selectedIdx = 0;
    renderCmdkResults();
    return;
  }
  if (e.key === 'End') {
    e.preventDefault();
    _cmdk.selectedIdx = Math.max(0, _cmdk.filtered.length - 1);
    renderCmdkResults();
    return;
  }
  if (e.key === 'Tab') { e.preventDefault(); return; }
}

function flashMessageRow(msgIdx) {
  const items = document.querySelectorAll('#msg-container .msg-item');
  if (!items.length) return;
  // The msg-container shows allMessages-derived list; map absolute index to
  // currently-visible row by matching the data-idx attribute when present,
  // otherwise fall back to count from the end.
  let target = null;
  for (const el of items) {
    const idx = parseInt(el.dataset.idx, 10);
    if (!isNaN(idx) && idx === msgIdx) { target = el; break; }
  }
  if (!target && items[items.length - 1]) {
    target = items[Math.max(0, items.length - 1 - ((allMessages.length - 1) - msgIdx))];
  }
  if (!target) return;
  target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  target.classList.remove('cmdk-flash');
  // Force reflow so the animation restarts even if the class lingers.
  void target.offsetWidth;
  target.classList.add('cmdk-flash');
  setTimeout(() => target.classList.remove('cmdk-flash'), 2200);
}

function runCmdkSelected() {
  const e = _cmdk.filtered[_cmdk.selectedIdx];
  if (!e) return;
  try {
    if (e.type === 'pool') {
      selectPool(e.data.pool, e.data.session);
    } else if (e.type === 'agent') {
      selectPool(e.data.pool, e.data.session);
      openWorkLens(e.data.pool, e.data.agent);
    } else if (e.type === 'action') {
      const d = e.data || {};
      if (d.fn === 'audit') openAuditModal();
      else if (d.fn === 'send') {
        if (selectedPool) openSendModal(selectedPool);
        else toast('Select a pool first', 'error');
      } else if (d.fn === 'toggleSound') toggleSound();
      else if (d.fn === 'toggleNotif') toggleNotifications();
      else if (d.fn === 'toggleTheme') toggleTheme();
      else if (d.fn === 'reload') { location.reload(); return; }
      else if (d.fn === 'restartAgent') doRestartAgent(d.session, d.pool, d.agent);
      else if (d.fn === 'lens') openWorkLens(d.pool, d.agent);
    } else if (e.type === 'message') {
      closeCmdk();
      flashMessageRow(e.data.msgIdx);
      return;
    }
  } catch (err) {
    toast('Action failed: ' + (err.message || err), 'error');
  }
  closeCmdk();
}

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
    const t = e.target;
    const inEditable = t && (
      t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable
    );
    if (inEditable && !_cmdk.open) return;
    e.preventDefault();
    if (_cmdk.open) closeCmdk(); else openCmdk();
  }
});

// ============================================================
//  ACTIVITY HEATMAP (#4 slice B)
// ============================================================
async function fetchTimeline(pool, hours = 6) {
  if (!pool) return null;
  try {
    const r = await apiFetch(
      `/api/pool/${encodeURIComponent(pool)}/timeline?hours=${hours | 0}`
    );
    if (!r.ok) return null;
    return await r.json();
  } catch (e) {
    return null;
  }
}

function _timelineFormatRange(startMs, binMinutes) {
  const a = new Date(startMs);
  const b = new Date(startMs + binMinutes * 60000);
  const pad = (n) => String(n).padStart(2, '0');
  const f = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `${f(a)}–${f(b)}`;
}

function _ensureTimelineTooltip(panel) {
  let tip = panel.querySelector('.timeline-tooltip');
  if (!tip) {
    tip = document.createElement('div');
    tip.className = 'timeline-tooltip';
    panel.appendChild(tip);
  }
  return tip;
}

function renderTimeline(data) {
  const panel = document.getElementById('timeline-panel');
  if (!panel || !data) return;
  const sinceMs = Date.parse(data.since || '');
  const untilMs = Date.parse(data.until || '');
  if (isNaN(sinceMs) || isNaN(untilMs) || untilMs <= sinceMs) {
    panel.innerHTML = '<div class="timeline-empty">No timeline data</div>';
    return;
  }
  const bins = data.bins | 0;
  const binMin = data.bin_minutes || 5;
  const rows = data.rows || [];
  let maxCount = 0;
  for (const r of rows) {
    for (const v of (r.counts || [])) if (v > maxCount) maxCount = v;
  }
  const scale = maxCount || 1;
  const hoursInWin = Math.max(1, Math.round((untilMs - sinceMs) / 3600000));

  let html =
    `<h4>Activity ` +
    `<span class="timeline-window">last ${hoursInWin} h · ${binMin} m bins · ${bins} bars</span>` +
    `</h4>`;
  if (!rows.length) {
    html += '<div class="timeline-empty">No agents</div>';
    panel.innerHTML = html;
    return;
  }

  for (const row of rows) {
    const counts = row.counts || [];
    html += `<div class="timeline-row" data-agent="${esc(row.agent)}">`;
    html += `<span class="timeline-row-label">${esc(row.agent)}</span>`;
    html += `<svg class="timeline-svg" viewBox="0 0 ${bins * 4} 20" preserveAspectRatio="none">`;
    for (let i = 0; i < bins; i++) {
      const c = counts[i] || 0;
      if (!c) continue;
      const h = Math.max(2, Math.round((c / scale) * 18));
      const x = i * 4;
      const y = 20 - h;
      const cold = c < Math.max(2, scale * 0.25) ? ' cold' : '';
      const binStartMs = sinceMs + i * binMin * 60000;
      const rangeStr = _timelineFormatRange(binStartMs, binMin);
      const binIso = new Date(binStartMs).toISOString();
      html +=
        `<rect class="timeline-bar${cold}" x="${x}" y="${y}" width="3" height="${h}" ` +
        `data-idx="${i}" data-count="${c}" data-range="${esc(rangeStr)}" data-bin-start="${esc(binIso)}">` +
        `<title>${c} · ${esc(rangeStr)}</title></rect>`;
    }
    const drawMark = (cls, mark, titleText) => {
      const ts = Date.parse(mark.ts || '');
      if (isNaN(ts) || ts < sinceMs || ts >= untilMs) return;
      const idx = Math.floor((ts - sinceMs) / (binMin * 60000));
      const x = idx * 4 + 1.5;
      html +=
        `<line class="timeline-mark ${cls}" x1="${x}" x2="${x}" y1="0" y2="20">` +
        `<title>${esc(titleText)}</title></line>`;
    };
    (data.commits || []).forEach(c =>
      drawMark('commit', c, `commit ${c.sha || ''}: ${c.subject || ''}`));
    (data.interventions || [])
      .filter(it => !it.agent || it.agent === row.agent)
      .forEach(it =>
        drawMark('intervene', it, `intervene ${it.agent || ''} ${it.action || ''}`));
    html += `</svg></div>`;
  }
  panel.innerHTML = html;
  const tip = _ensureTimelineTooltip(panel);
  panel.appendChild(tip);
  panel.querySelectorAll('.timeline-bar').forEach(rect => {
    rect.addEventListener('pointerenter', () => {
      tip.textContent = `${rect.dataset.count} · ${rect.dataset.range || ''}`;
      tip.classList.add('active');
    });
    rect.addEventListener('pointermove', (ev) => {
      const r = panel.getBoundingClientRect();
      tip.style.left = (ev.clientX - r.left + 10) + 'px';
      tip.style.top = (ev.clientY - r.top + 10) + 'px';
    });
    rect.addEventListener('pointerleave', () => tip.classList.remove('active'));
  });
}

// Slice C — refresh cadence, click-to-jump.
const _timelineState = { pool: null, timer: null };

function _stopTimeline() {
  if (_timelineState.timer) {
    clearInterval(_timelineState.timer);
    _timelineState.timer = null;
  }
  _timelineState.pool = null;
  const panel = document.getElementById('timeline-panel');
  if (panel) {
    panel.innerHTML = '';
    panel.style.display = 'none';
  }
}

async function _runTimelineOnce(pool) {
  if (!pool || pool !== _timelineState.pool) return;
  const data = await fetchTimeline(pool, 6);
  if (!data || pool !== _timelineState.pool) return;
  const panel = document.getElementById('timeline-panel');
  if (panel) panel.style.display = '';
  renderTimeline(data);
}

function wireTimelineRefresh(pool) {
  if (!pool) { _stopTimeline(); return; }
  if (_timelineState.pool === pool && _timelineState.timer) {
    _runTimelineOnce(pool);
    return;
  }
  if (_timelineState.timer) clearInterval(_timelineState.timer);
  _timelineState.pool = pool;
  _runTimelineOnce(pool);
  _timelineState.timer = setInterval(() => _runTimelineOnce(pool), 60000);
}

function jumpToMessagesAt(tsIso) {
  const t = Date.parse(tsIso);
  if (isNaN(t)) return;
  const items = document.querySelectorAll('#msg-container .msg-item');
  let target = null;
  for (const el of items) {
    const ts = Date.parse(el.dataset.time || '');
    if (!isNaN(ts) && ts >= t) { target = el; break; }
  }
  if (!target) return;
  target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  target.classList.remove('cmdk-flash');
  void target.offsetWidth;
  target.classList.add('cmdk-flash');
  setTimeout(() => target.classList.remove('cmdk-flash'), 2200);
}

document.addEventListener('click', (e) => {
  const bar = e.target.closest('.timeline-bar');
  if (!bar) return;
  const ts = bar.dataset.binStart;
  if (ts) jumpToMessagesAt(ts);
});

init();
