'use strict';
/* Quick Access — browse, search, preview, upload and pin files from your phone.
   Files live in Google Drive (synced from the laptop by Drive for desktop).
   Everything runs in the browser; the OAuth token never leaves this device. */

const FOLDER = 'application/vnd.google-apps.folder';
const SCOPE = 'https://www.googleapis.com/auth/drive';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FIELDS = 'id,name,mimeType,modifiedTime,size,webViewLink,parents';
const INLINE_LIMIT = 80 * 1024 * 1024; // don't pull bigger files into memory for preview

/* ------------------------------------------------------------------ helpers */
const store = {
  get(k, d) { try { const v = localStorage.getItem('qa.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { localStorage.setItem('qa.' + k, JSON.stringify(v)); },
  del(k) { localStorage.removeItem('qa.' + k); },
};

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
}

const PATHS = {
  home: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  folder: '<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  sliders: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>',
  download: '<path d="M12 4v12M7 11l5 5 5-5M4 20h16"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  newfolder: '<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10v6M9 13h6"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>',
};
function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', 'i');
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = PATHS[name]; // constant, trusted strings only
  return s;
}

function kindOf(f) {
  const m = f.mimeType || '', n = (f.name || '').toLowerCase();
  if (m === FOLDER) return 'folder';
  if (m.startsWith('image/')) return 'image';
  if (m === 'application/pdf') return 'pdf';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  if (m.startsWith('application/vnd.google-apps.')) return 'gdoc';
  if (m.startsWith('text/') || m === 'application/json' || /\.(txt|md|json|csv|log|js|ts|py|html|css|xml|ya?ml|ini|sh)$/.test(n)) return 'text';
  return 'file';
}
function badge(f) {
  const k = kindOf(f);
  if (k === 'folder') return h('div', { class: 'badge k-folder' }, icon('folder'));
  const ext = (f.name.split('.').pop() || '').slice(0, 4).toUpperCase();
  const label = k === 'gdoc' ? 'GDOC' : f.name.includes('.') ? ext : k.toUpperCase().slice(0, 4);
  return h('div', { class: 'badge k-' + k }, label);
}
function fmtSize(n) {
  n = Number(n);
  if (!n && n !== 0) return '';
  const u = ['B', 'KB', 'MB', 'GB']; let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i ? n.toFixed(n < 10 ? 1 : 0) : n) + ' ' + u[i];
}
function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso), now = new Date();
  const days = Math.floor((now - d) / 864e5);
  const t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return 'Today ' + t;
  if (days === 1) return 'Yesterday ' + t;
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}
const subText = (f) => [fmtDate(f.modifiedTime), kindOf(f) === 'folder' ? '' : fmtSize(f.size)].filter(Boolean).join(' · ');
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

let toastTimer;
function toast(msg, ms = 2600) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

/* ------------------------------------------------------------------ settings */
const settings = {
  get demo() { return store.get('demo', false); },
  get clientId() { return store.get('clientId', ''); },
  get rootId() { return store.get('rootId', '') || 'root'; },
  get pins() { return store.get('pins', []); },
};

/* ------------------------------------------------------------------ Google Drive backend */
const drive = {
  token: null, exp: 0, tc: null, gis: null,

  restore() {
    try {
      const s = JSON.parse(sessionStorage.getItem('qa.token') || 'null');
      if (s && s.exp > Date.now() + 30000) { this.token = s.token; this.exp = s.exp; }
    } catch { /* ignore */ }
  },
  get ready() { return !!this.token && Date.now() < this.exp - 30000; },

  loadGis() {
    return (this.gis ??= new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.onload = res; s.onerror = () => { this.gis = null; rej(new Error('Could not load Google sign-in (offline?)')); };
      document.head.append(s);
    }));
  },

  /** interactive=true must be called from a tap (it may open a popup). */
  async auth(interactive) {
    if (this.ready) return this.token;
    if (!settings.clientId) throw new Error('Add your Google client ID in Settings first.');
    await this.loadGis();
    return new Promise((resolve, reject) => {
      this.tc ??= google.accounts.oauth2.initTokenClient({ client_id: settings.clientId, scope: SCOPE, callback: () => {} });
      this.tc.callback = (r) => {
        if (r.error) return reject(new Error(r.error_description || r.error));
        this.token = r.access_token; this.exp = Date.now() + r.expires_in * 1000;
        sessionStorage.setItem('qa.token', JSON.stringify({ token: this.token, exp: this.exp }));
        store.set('connected', true);
        resolve(this.token);
      };
      this.tc.error_callback = (e) => reject(new Error(e.type || 'sign-in cancelled'));
      this.tc.requestAccessToken({ prompt: interactive ? '' : 'none' });
    });
  },

  signOut() {
    if (this.token && window.google) google.accounts.oauth2.revoke(this.token, () => {});
    this.token = null; this.exp = 0; sessionStorage.removeItem('qa.token'); store.del('connected');
  },

  async fetch(url, opts = {}, retry = true) {
    const tok = await this.auth(false);
    const r = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: 'Bearer ' + tok } });
    if (r.status === 401 && retry) { this.token = null; return this.fetch(url, opts, false); }
    if (!r.ok) {
      let msg = 'Drive error ' + r.status;
      try { msg = (await r.json()).error.message || msg; } catch { /* ignore */ }
      throw new Error(msg);
    }
    return r;
  },
  async json(url, opts) { return (await this.fetch(url, opts)).json(); },

  async list({ parent, q, orderBy, pageToken, pageSize = 60 }) {
    const query = parent ? `'${parent}' in parents and trashed=false` : q;
    const p = new URLSearchParams({
      q: query, pageSize, orderBy: orderBy || 'folder,name',
      fields: `nextPageToken,files(${FIELDS})`, supportsAllDrives: 'true', includeItemsFromAllDrives: 'true',
    });
    if (pageToken) p.set('pageToken', pageToken);
    const r = await this.json(`${API}/files?${p}`);
    return { files: r.files || [], next: r.nextPageToken || null };
  },
  recent() {
    return this.list({ q: `trashed=false and mimeType!='${FOLDER}'`, orderBy: 'modifiedTime desc', pageSize: 15 });
  },
  search(text, pageToken) {
    const safe = text.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    return this.list({ q: `name contains '${safe}' and trashed=false`, orderBy: 'modifiedTime desc', pageToken });
  },
  meta(id) {
    return this.json(`${API}/files/${encodeURIComponent(id)}?fields=${FIELDS}&supportsAllDrives=true`);
  },
  async blob(f) {
    const url = kindOf(f) === 'gdoc'
      ? `${API}/files/${encodeURIComponent(f.id)}/export?mimeType=application%2Fpdf`
      : `${API}/files/${encodeURIComponent(f.id)}?alt=media&supportsAllDrives=true`;
    return (await this.fetch(url)).blob();
  },
  async mkdir(name, parent) {
    return this.json(`${API}/files?fields=${FIELDS}&supportsAllDrives=true`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: FOLDER, parents: [parent] }),
    });
  },
  async upload(file, parent, onProgress) {
    const init = await this.fetch(`${UPLOAD}/files?uploadType=resumable&supportsAllDrives=true&fields=${FIELDS}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': file.type || 'application/octet-stream',
        'X-Upload-Content-Length': String(file.size),
      },
      body: JSON.stringify({ name: file.name, parents: [parent] }),
    });
    const loc = init.headers.get('Location');
    if (!loc) throw new Error('Drive did not return an upload URL');
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('PUT', loc);
      x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
      x.onload = () => (x.status < 300 ? resolve(JSON.parse(x.responseText)) : reject(new Error('Upload failed (' + x.status + ')')));
      x.onerror = () => reject(new Error('Network error during upload'));
      x.send(file);
    });
  },
};

/* ------------------------------------------------------------------ demo backend (no Google account needed) */
const demo = (() => {
  const now = Date.now(), day = 864e5;
  const iso = (d) => new Date(now - d * day).toISOString();
  const svg = (c1, c2, label) => new Blob([
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 400"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs><rect width="640" height="400" fill="url(#g)"/><text x="320" y="210" font-family="sans-serif" font-size="44" fill="#fff" text-anchor="middle">${label}</text></svg>`,
  ], { type: 'image/svg+xml' });
  const text = (s, type = 'text/plain') => new Blob([s], { type });
  const pdf = () => text('%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length 56>>stream\nBT /F1 20 Tf 40 100 Td (Demo PDF - it works) Tj ET\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R/Size 6>>\n%%EOF', 'application/pdf');

  const items = [];
  let n = 0;
  const add = (name, parent, blob, daysAgo, mimeType) => {
    const f = { id: 'demo' + ++n, name, parents: [parent], mimeType: mimeType || (blob && blob.type) || FOLDER, modifiedTime: iso(daysAgo), size: blob ? blob.size : undefined, blob };
    items.push(f); return f.id;
  };
  const docs = add('Documents', 'root', null, 2, FOLDER);
  const photos = add('Photos', 'root', null, 1, FOLDER);
  const proj = add('Projects', 'root', null, 5, FOLDER);
  const tax = add('Tax 2025', docs, null, 40, FOLDER);
  add('Resume.pdf', docs, pdf(), 3);
  add('Passport scan.jpg', docs, svg('#334155', '#0f172a', 'Passport scan'), 30, 'image/jpeg');
  add('Meeting notes.txt', docs, text('Weekly sync\n- Ship the quick-access prototype\n- Decide on hosting\n- Follow up on invoices'), 1);
  add('Invoice March.pdf', tax, pdf(), 60);
  add('Beach.jpg', photos, svg('#0ea5e9', '#14b8a6', 'Beach day'), 12, 'image/jpeg');
  add('Mountains.jpg', photos, svg('#6366f1', '#a855f7', 'Mountains'), 20, 'image/jpeg');
  add('todo.md', proj, text('# Todo\n\n- [x] Pick architecture\n- [ ] Host the PWA\n- [ ] Connect Google Drive', 'text/markdown'), 0.2);
  add('config.json', proj, text('{\n  "name": "quick-access",\n  "version": "0.1.0"\n}', 'application/json'), 6);
  add('budget.xlsx', 'root', text('not a real spreadsheet'), 9, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  add('Readme first.txt', 'root', text('This is demo data. Nothing here is on Google Drive.'), 0.5);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const pub = ({ blob, ...f }) => f;
  const byName = (a, b) => (b.mimeType === FOLDER) - (a.mimeType === FOLDER) || a.name.localeCompare(b.name);
  const byDate = (a, b) => new Date(b.modifiedTime) - new Date(a.modifiedTime);
  const sorter = (o) => (o && o.includes('modifiedTime') ? (a, b) => (b.mimeType === FOLDER) - (a.mimeType === FOLDER) || byDate(a, b) : byName);

  return {
    ready: true,
    async list({ parent, orderBy }) { await sleep(150); return { files: items.filter((f) => f.parents[0] === parent).sort(sorter(orderBy)).map(pub), next: null }; },
    async recent() { await sleep(150); return { files: items.filter((f) => f.mimeType !== FOLDER).sort(byDate).slice(0, 8).map(pub), next: null }; },
    async search(t) { await sleep(150); const q = t.toLowerCase(); return { files: items.filter((f) => f.name.toLowerCase().includes(q)).sort(byDate).map(pub), next: null }; },
    async meta(id) {
      if (id === 'root') return { id: 'root', name: 'My Drive', mimeType: FOLDER };
      return pub(items.find((f) => f.id === id));
    },
    async blob(f) { await sleep(150); return items.find((x) => x.id === f.id).blob; },
    async mkdir(name, parent) { const id = add(name, parent, null, 0, FOLDER); return pub(items.find((f) => f.id === id)); },
    async upload(file, parent, onProgress) {
      for (const p of [0.3, 0.7, 1]) { await sleep(150); onProgress(p); }
      const id = add(file.name, parent, file, 0, file.type || 'application/octet-stream');
      return pub(items.find((f) => f.id === id));
    },
    signOut() {},
  };
})();

const api = () => (settings.demo ? demo : drive);
const connected = () => api().ready;

/* ------------------------------------------------------------------ state & routing */
const view = document.getElementById('view');
const titleEl = document.getElementById('title');
const upBtn = document.getElementById('up');
const state = { tab: 'home', path: [], sort: 'name', preview: null, token: 0 };

const TABS = [
  ['home', 'Home', 'home'], ['files', 'Files', 'folder'], ['search', 'Search', 'search'], ['settings', 'Settings', 'sliders'],
];

function snap() { return { tab: state.tab, path: state.path, preview: state.preview ? state.preview.id : null }; }
function navigate(tab, path) {
  if (state.preview) closePreview(true);
  state.tab = tab;
  if (path) state.path = path;
  history.pushState(snap(), '');
  render();
}
window.addEventListener('popstate', (e) => {
  const s = e.state;
  if (!s) return;
  if (state.preview && !s.preview) { closePreview(true); return; }
  state.tab = s.tab; state.path = s.path;
  render();
});

function buildChrome() {
  const tabs = document.getElementById('tabs');
  tabs.replaceChildren(...TABS.map(([id, label, ic]) => h('button', { 'data-tab': id, onclick: () => navigate(id) }, icon(ic), label)));
  upBtn.replaceChildren(icon('back'));
  upBtn.onclick = () => { if (state.path.length > 1) navigate('files', state.path.slice(0, -1)); };
  const rf = document.getElementById('refresh');
  rf.replaceChildren(icon('refresh'));
  rf.onclick = () => render();
}

async function render() {
  const myToken = ++state.token;
  document.querySelectorAll('.tabs button').forEach((b) => {
    if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  upBtn.hidden = !(state.tab === 'files' && state.path.length > 1);
  titleEl.textContent = { home: 'Quick Access', files: state.path.length ? state.path[state.path.length - 1].name : 'Files', search: 'Search', settings: 'Settings' }[state.tab];
  view.replaceChildren(h('div', { class: 'spinner' }));
  try {
    const node = await ({ home: renderHome, files: renderFiles, search: renderSearch, settings: renderSettings }[state.tab])();
    if (myToken === state.token) view.replaceChildren(node);
  } catch (e) {
    if (myToken !== state.token) return;
    view.replaceChildren(h('div', { class: 'panel' }, h('h3', { class: 'err' }, 'Something went wrong'), h('p', {}, e.message), h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: render }, 'Try again'))));
  }
}

/* ------------------------------------------------------------------ shared pieces */
function connectCard() {
  const hasId = !!settings.clientId;
  return h('div', { class: 'panel' },
    h('h3', {}, hasId ? 'Connect Google Drive' : 'Set up Quick Access'),
    h('p', {}, hasId
      ? 'Sign in once to see the files your laptop syncs to Drive. Your token stays on this device.'
      : 'Add your Google client ID in Settings to see your real files, or look around with demo data first.'),
    h('div', { class: 'actions' },
      hasId
        ? h('button', { class: 'btn primary', onclick: async () => { try { await drive.auth(true); render(); } catch (e) { toast(e.message); } } }, 'Connect Google Drive')
        : h('button', { class: 'btn primary', onclick: () => navigate('settings') }, 'Open Settings'),
      h('button', { class: 'btn', onclick: () => { store.set('demo', true); render(); toast('Demo mode on'); } }, 'Try demo data')));
}

function pinButton(f) {
  const isPinned = () => settings.pins.some((p) => p.id === f.id);
  const b = h('button', { class: 'pin', 'aria-label': 'Pin', 'aria-pressed': String(isPinned()) }, icon('star'));
  b.onclick = (e) => { e.stopPropagation(); togglePin(f); b.setAttribute('aria-pressed', String(isPinned())); };
  return b;
}
function togglePin(f) {
  const pins = settings.pins;
  const i = pins.findIndex((p) => p.id === f.id);
  if (i >= 0) { pins.splice(i, 1); toast('Unpinned'); }
  else { pins.push({ id: f.id, name: f.name, mimeType: f.mimeType, size: f.size, modifiedTime: f.modifiedTime }); toast('Pinned to Home'); }
  store.set('pins', pins);
}

async function resolvePath(id) {
  const chain = [];
  let cur = id;
  for (let i = 0; i < 12; i++) {
    const m = await api().meta(cur);
    chain.unshift({ id: m.id, name: m.name });
    if (!m.parents || !m.parents.length || m.id === settings.rootId) break;
    cur = m.parents[0];
  }
  return chain;
}
async function openItem(f) {
  if (kindOf(f) !== 'folder') return openPreview(f);
  try { navigate('files', await resolvePath(f.id)); } catch (e) { toast(e.message); }
}

function row(f) {
  const el = h('div', { class: 'row', role: 'button', tabindex: '0', onclick: () => openItem(f) },
    badge(f), h('div', { class: 'meta' }, h('div', { class: 'name' }, f.name), h('div', { class: 'sub' }, subText(f))), pinButton(f));
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter') openItem(f); });
  return el;
}

/** Renders a paged list into a container; `fetchPage(token)` -> {files,next}. */
async function pagedList(fetchPage, emptyText) {
  const box = h('div');
  const list = h('div', { class: 'list' });
  const more = h('button', { class: 'btn more', hidden: true }, 'Load more');
  box.append(list, more);
  let next = null;
  const load = async (token) => {
    const r = await fetchPage(token);
    next = r.next;
    r.files.forEach((f) => list.append(row(f)));
    more.hidden = !next;
    if (!list.children.length) box.replaceChildren(h('div', { class: 'empty' }, emptyText));
  };
  more.onclick = async () => { more.disabled = true; try { await load(next); } catch (e) { toast(e.message); } more.disabled = false; };
  await load(null);
  return box;
}

/* ------------------------------------------------------------------ views */
async function renderHome() {
  if (!connected()) return connectCard();
  const frag = h('div');
  const pins = settings.pins;
  frag.append(h('h2', { class: 'sec' }, 'Pinned'));
  if (pins.length) {
    frag.append(h('div', { class: 'grid' }, pins.map((p) => h('button', { class: 'card', onclick: () => openItem(p) }, badge(p), h('div', { class: 'name' }, p.name)))));
  } else {
    frag.append(h('div', { class: 'panel' }, h('p', { style: 'margin:0' }, 'Tap the star on any file or folder to keep it one tap away.')));
  }
  frag.append(h('h2', { class: 'sec' }, 'Recently changed'));
  frag.append(await pagedList(() => api().recent(), 'Nothing here yet.'));
  return frag;
}

async function renderFiles() {
  if (!connected()) return connectCard();
  if (!state.path.length) {
    const root = await api().meta(settings.rootId);
    state.path = [{ id: root.id, name: settings.rootId === 'root' ? 'My Drive' : root.name }];
  }
  const cur = state.path[state.path.length - 1];
  const box = h('div');

  box.append(h('div', { class: 'crumbs' }, state.path.map((c, i) =>
    h('button', { class: 'crumb', onclick: () => navigate('files', state.path.slice(0, i + 1)) }, c.name))));

  const sortBtn = h('button', { class: 'btn', onclick: () => { state.sort = state.sort === 'name' ? 'date' : 'name'; render(); } }, state.sort === 'name' ? 'A–Z' : 'Newest');
  box.append(h('div', { class: 'toolbar' },
    h('button', { class: 'btn primary grow', onclick: () => pickFiles(cur.id) }, icon('upload'), 'Upload here'),
    h('button', { class: 'btn', 'aria-label': 'New folder', onclick: () => newFolder(cur.id) }, icon('newfolder')),
    sortBtn));

  const orderBy = state.sort === 'name' ? 'folder,name' : 'folder,modifiedTime desc';
  box.append(await pagedList((t) => api().list({ parent: cur.id, orderBy, pageToken: t }), 'This folder is empty.'));
  return box;
}

async function renderSearch() {
  if (!connected()) return connectCard();
  const box = h('div');
  const results = h('div');
  const input = h('input', { class: 'field', type: 'search', placeholder: 'Search file names…', autocomplete: 'off', enterkeyhint: 'search', 'aria-label': 'Search file names' });
  let seq = 0;
  const run = debounce(async () => {
    const q = input.value.trim(); const mine = ++seq;
    if (q.length < 2) { results.replaceChildren(h('div', { class: 'empty' }, 'Type at least 2 characters.')); return; }
    results.replaceChildren(h('div', { class: 'spinner' }));
    try {
      const r = await pagedList((t) => api().search(q, t), 'No files match “' + q + '”.');
      if (mine === seq) results.replaceChildren(r);
    } catch (e) { if (mine === seq) results.replaceChildren(h('div', { class: 'empty err' }, e.message)); }
  }, 350);
  input.addEventListener('input', run);
  results.append(h('div', { class: 'empty' }, 'Search every file name in your Drive.'));
  box.append(input, h('div', { style: 'height:14px' }), results);
  setTimeout(() => input.focus({ preventScroll: true }), 80); // after render() attaches the node
  return box;
}

function renderSettings() {
  const box = h('div');
  const demoOn = settings.demo;

  const idInput = h('input', { class: 'field', value: settings.clientId, placeholder: '1234-abc.apps.googleusercontent.com', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const rootInput = h('input', { class: 'field', value: store.get('rootId', ''), placeholder: 'Leave empty for all of My Drive', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });

  box.append(
    h('h2', { class: 'sec' }, 'Status'),
    h('div', { class: 'panel' },
      h('p', { style: 'margin:0 0 10px' },
        demoOn ? h('span', { class: 'tag' }, 'DEMO DATA') : drive.ready ? h('span', { class: 'tag' }, 'CONNECTED TO GOOGLE DRIVE') : 'Not connected.'),
      h('div', { class: 'actions' },
        demoOn
          ? h('button', { class: 'btn', onclick: () => { store.del('demo'); toast('Demo mode off'); render(); } }, 'Leave demo mode')
          : drive.ready
            ? h('button', { class: 'btn danger', onclick: () => { drive.signOut(); toast('Signed out'); render(); } }, 'Sign out')
            : h('button', { class: 'btn primary', onclick: async () => { try { await drive.auth(true); toast('Connected'); render(); } catch (e) { toast(e.message); } } }, 'Connect Google Drive'),
        !demoOn && h('button', { class: 'btn', onclick: () => { store.set('demo', true); render(); } }, 'Try demo data'))),

    h('h2', { class: 'sec' }, 'Google connection'),
    h('div', { class: 'panel' },
      h('label', { class: 'lbl', for: 'cid' }, 'OAuth client ID'),
      Object.assign(idInput, { id: 'cid' }),
      h('p', { class: 'hint' }, 'A free “Web application” client ID from Google Cloud. See README.md for the 5-minute setup.'),
      h('label', { class: 'lbl', for: 'rid' }, 'Start folder ID (optional)'),
      Object.assign(rootInput, { id: 'rid' }),
      h('p', { class: 'hint' }, 'Limit Files to one Drive folder, e.g. the one your laptop syncs into. It is the long ID at the end of the folder’s Drive URL.'),
      h('div', { class: 'actions', style: 'margin-top:14px' },
        h('button', { class: 'btn primary', onclick: () => {
          const changed = idInput.value.trim() !== settings.clientId;
          store.set('clientId', idInput.value.trim()); store.set('rootId', rootInput.value.trim());
          if (changed) { drive.signOut(); drive.tc = null; }
          state.path = []; toast('Saved'); render();
        } }, 'Save'))),

    h('h2', { class: 'sec' }, 'This device'),
    h('div', { class: 'panel' },
      h('p', {}, 'Pins are stored on this device only. To use Quick Access like an app, choose “Add to Home screen” in your browser menu.'),
      h('div', { class: 'actions' },
        h('button', { class: 'btn danger', onclick: () => { store.del('pins'); toast('Pins cleared'); } }, 'Clear pins'))));
  return box;
}

/* ------------------------------------------------------------------ actions: upload / new folder */
const picker = document.getElementById('picker');
let uploadParent = null;
function pickFiles(parentId) { uploadParent = parentId; picker.value = ''; picker.click(); }
picker.addEventListener('change', async () => {
  const files = [...picker.files];
  if (!files.length || !uploadParent) return;
  let ok = 0;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    try {
      await api().upload(f, uploadParent, (p) => toast(`Uploading ${i + 1}/${files.length} · ${Math.round(p * 100)}% · ${f.name}`, 60000));
      ok++;
    } catch (e) { toast(`${f.name}: ${e.message}`, 5000); await new Promise((r) => setTimeout(r, 1500)); }
  }
  if (ok) toast(`Uploaded ${ok} file${ok > 1 ? 's' : ''}. Your laptop gets them when it next syncs.`, 4000);
  if (state.tab === 'files') render();
});

async function newFolder(parentId) {
  const name = (prompt('New folder name') || '').trim();
  if (!name) return;
  try { await api().mkdir(name, parentId); toast('Folder created'); render(); } catch (e) { toast(e.message); }
}

/* ------------------------------------------------------------------ preview */
const sheet = document.getElementById('preview');
let objectUrl = null;

function closePreview(fromHistory) {
  if (!state.preview) return;
  state.preview = null;
  sheet.hidden = true; sheet.replaceChildren();
  if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = null; }
  document.body.style.overflow = '';
  if (!fromHistory && history.state && history.state.preview) history.back();
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePreview(); });

async function download(f) {
  try {
    toast('Preparing download…', 60000);
    const blob = await api().blob(f);
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: kindOf(f) === 'gdoc' ? f.name + '.pdf' : f.name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    toast('Download started');
  } catch (e) { toast(e.message, 4000); }
}

async function openPreview(f) {
  state.preview = f;
  history.pushState(snap(), '');
  document.body.style.overflow = 'hidden';
  const k = kindOf(f);
  const body = h('div', { class: 'body' }, h('div', { class: 'spinner' }));
  const closeBtn = h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: () => closePreview() }, icon('close'));
  const dl = h('button', { class: 'icon-btn', 'aria-label': 'Download', onclick: () => download(f) }, icon('download'));
  const head = h('header', {}, closeBtn, h('h2', {}, f.name), pinButton(f), dl,
    f.webViewLink && !settings.demo && h('a', { class: 'icon-btn', href: f.webViewLink, target: '_blank', rel: 'noopener', 'aria-label': 'Open in Google Drive' }, icon('external')));
  sheet.replaceChildren(head, body);
  sheet.hidden = false;

  const fallback = (msg) => h('div', { class: 'panel' }, badge(f), h('h3', {}, f.name), h('p', {}, msg || 'No preview for this file type.'), h('p', {}, subText(f)),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: () => download(f) }, icon('download'), 'Download')));

  try {
    const canInline = ['image', 'pdf', 'video', 'audio', 'text', 'gdoc'].includes(k);
    if (!canInline) { body.replaceChildren(fallback()); return; }
    if (Number(f.size) > INLINE_LIMIT) { body.replaceChildren(fallback('Too large to preview on this device. Download it instead.')); return; }
    const blob = await api().blob(f);
    if (state.preview !== f) return; // closed while loading
    if (k === 'text') {
      const t = await blob.text();
      body.replaceChildren(h('pre', {}, t.length > 200000 ? t.slice(0, 200000) + '\n\n… (truncated, download for the full file)' : t));
      return;
    }
    const typed = k === 'pdf' || k === 'gdoc' ? new Blob([blob], { type: 'application/pdf' }) : blob;
    objectUrl = URL.createObjectURL(typed);
    if (k === 'image') body.replaceChildren(h('img', { src: objectUrl, alt: f.name }));
    else if (k === 'video') body.replaceChildren(h('video', { src: objectUrl, controls: true, playsinline: true }));
    else if (k === 'audio') body.replaceChildren(h('audio', { src: objectUrl, controls: true }));
    else body.replaceChildren(h('iframe', { src: objectUrl, title: f.name }));
  } catch (e) {
    body.replaceChildren(fallback(e.message));
  }
}

/* ------------------------------------------------------------------ boot */
// One-tap phone setup: open  <app-url>#cid=<client id>  once. The hash never leaves the device.
{
  const m = /[#&]cid=([\w.-]+\.apps\.googleusercontent\.com)/.exec(location.hash);
  if (m) { store.set('clientId', m[1]); store.del('demo'); history.replaceState(null, '', location.pathname + location.search); }
}
buildChrome();
drive.restore();
history.replaceState(snap(), '');
render();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
