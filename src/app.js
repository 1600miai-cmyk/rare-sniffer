'use strict';
/* global sniff, TreeMap */
const $ = (s) => document.querySelector(s);
const body = document.body;

// ---------- formatting ----------
const nf1 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
function bytes(n) {
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0; while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i === 0 ? nf0 : nf1).format(n) + ' ' + u[i];
}
const count = (n) => nf0.format(n);
function secs(ms) { return ms < 60000 ? nf1.format(ms / 1000) + ' s' : Math.floor(ms / 60000) + ' min ' + Math.round((ms % 60000) / 1000) + ' s'; }
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
if (sniff.platform === 'win32') body.classList.add('win');

const { createSpring, REDUCED } = window.Motion;

// Runs a step function every frame until it returns false.
function runSprings(stepFn) {
  let last = performance.now();
  const tick = (now) => { const dt = Math.min(0.05, (now - last) / 1000); last = now; if (stepFn(dt)) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
}
// "pop" preset bounce (skill recipe: icon / badge pop)
function popIcon(el, amount = 0.12) {
  if (REDUCED.matches) return;
  const sp = createSpring(1, 'pop'); sp.kick(amount * 23);
  runSprings((dt) => { const v = sp.step(dt); el.style.scale = v.toFixed(4); if (sp.settled(0.001)) { el.style.scale = ''; return false; } return true; });
}

// ---------- icons ----------
// Folder (after 1600miai-cmyk's reference video): flat frosted front, cards inside fan out when it opens.
function folderSVG() {
  return `<div class="fold">
    <svg class="f-back" viewBox="0 0 150 112" preserveAspectRatio="none"><path fill="url(#g-back)" d="M0 12a10 10 0 0 1 10-10h34a10 10 0 0 1 7.6 3.5l4.6 5.3a10 10 0 0 0 7.6 3.5H140a10 10 0 0 1 10 10V102a10 10 0 0 1-10 10H10A10 10 0 0 1 0 102z"/></svg>
    <div class="f-card c1"></div>
    <div class="f-card c2"><i></i><i></i><i></i></div>
    <div class="f-card c3"><i></i><i></i><i></i></div>
    <div class="f-front"></div>
  </div>`;
}

// ---------- shared UI helpers (used by treemap.js too) ----------
const UI = window.UI = {
  levels: +(localStorage.getItem('rs-levels') || 1), scanning: false, filterText: '', filterOn: true,
  bytes, count, reveal: (id) => revealItem(id),
  mapShown: () => !['at-home', 'at-apps', 'at-clean'].some((c) => body.classList.contains(c)),
  // Hover info lives in a fixed pill (bottom-right), not next to the cursor.
  hideInfo() { $('#info').classList.remove('on'); },
  showInfo(n, total) {
    const el = $('#info');
    const pct = total ? n.s / total : 0;
    let meta = ` · ${bytes(n.s)} · ${nf1.format(pct * 100)}%`;
    if (n.d) meta += ` · ${count(n.f || 0)} files`;
    else if (n.u) meta += ` · used ${ago(n.u)}`;
    if (n.p) meta += ' · scanning';
    el.innerHTML = '<b></b><span></span>';
    el.firstChild.textContent = n.rest ? `+ ${n.n}` : n.n;
    el.lastChild.textContent = meta;
    // never slide over the status pill: the info pill only uses the free space to its right
    const st = $('#status').getBoundingClientRect();
    const rbW = [$('#rbopen'), $('#rbbtn')].reduce((w, b) => w + (b.offsetParent ? b.getBoundingClientRect().width + 8 : 0), 0);
    el.style.maxWidth = Math.max(120, window.innerWidth - 20 - rbW - st.right - 14) + 'px';
    el.classList.add('on');
  },
  menuOpen: () => $('#menu').classList.contains('on'),
  closeMenu() { $('#menu').classList.remove('on'); },
  placeMenu(e) {
    const menu = $('#menu');
    menu.classList.add('on');
    const w = menu.offsetWidth, h = menu.offsetHeight;
    menu.style.left = Math.max(8, Math.min(e.clientX, innerWidth - w - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(e.clientY, innerHeight - h - 8)) + 'px';
  },
  openMenu(e, n, { zoom, after } = {}) {
    UI.hideInfo();
    const menu = $('#menu'); menu.innerHTML = '';
    const head = document.createElement('div'); head.className = 'h'; head.textContent = `${n.n} · ${bytes(n.s)}`; menu.appendChild(head);
    const add = (label, fn, cls) => { const b = document.createElement('button'); b.textContent = label; if (cls) b.className = cls; b.onclick = () => { UI.closeMenu(); fn(); }; menu.appendChild(b); };
    if (zoom) add('Zoom into folder', zoom);
    add(n.d ? 'Open folder' : 'Open file', () => openItem(n));
    add('Show in Explorer', () => revealItem(n.i));
    add('Copy path', async () => { await sniff.copyPath(n.i); toast('Path copied'); });
    menu.appendChild(document.createElement('hr'));
    add('Move to Recycle Bin…', () => askTrash(n, after), 'danger');
    UI.placeMenu(e);
    // an installed app? offer its own uninstaller first
    if (n.d) sniff.path(n.i).then((p) => p && sniff.appForPath(p)).then((a) => {
      if (!a || !UI.menuOpen() || menu.querySelector('.h').textContent !== head.textContent) return;
      const b = document.createElement('button'); b.className = 'app'; b.innerHTML = '<b>Uninstall</b> <span></span>';
      b.lastChild.textContent = a.name;
      b.onclick = () => { UI.closeMenu(); uninstallApp(a); };
      head.after(b);
    });
  },
};
function ago(ms) {
  const d = (Date.now() - ms) / 86400000;
  if (d < 1) return 'today'; if (d < 31) return Math.round(d) + ' days ago';
  if (d < 365) return Math.round(d / 30.4) + ' months ago';
  return nf1.format(d / 365) + ' years ago';
}

let toastTimer;
// keep: stays until the next message, for work that takes time
function toast(t, keep) { const el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toastTimer); if (!keep) toastTimer = setTimeout(() => el.classList.remove('on'), 2200); }

// ---------- small popovers (filter, never used, info, help) ----------
const POPS = { fpanel: '#fbtn', upanel: '#ubtn', ipanel: '#infobtn' };
const isOpen = (id) => $('#' + id).classList.contains('on');
function openPop(id) {
  Object.keys(POPS).forEach((k) => k !== id && closePop(k));
  const pop = $('#' + id), btn = $(POPS[id]);
  pop.classList.add('on'); btn.classList.add('on'); $('#scrim').classList.add('on');
  // drop-down right under its button, kept inside the window
  const r = btn.getBoundingClientRect(), w = pop.offsetWidth;
  let left = r.left + r.width / 2 - w / 2;
  left = Math.max(10, Math.min(left, innerWidth - w - 10));
  pop.style.left = left + 'px'; pop.style.top = (r.bottom + 8) + 'px';
  pop.style.transformOrigin = `${r.left + r.width / 2 - left}px 0`;
}
function closePop(id) {
  $('#' + id).classList.remove('on'); $(POPS[id]).classList.remove('on');
  if (!Object.keys(POPS).some(isOpen)) $('#scrim').classList.remove('on');
}
// a click anywhere outside a popup closes it (the scrim also covers the draggable title bar)
$('#scrim').addEventListener('mousedown', (e) => { e.preventDefault(); closeAllPops(); });
function closeAllPops() { Object.keys(POPS).forEach(closePop); }

// ---------- home: drives as folders (+ Apps) ----------
let drivesCache = [];
const driveName = (p) => (sniff.platform === 'win32' ? p.slice(0, 2).toUpperCase() : p);
async function showHome() {
  body.classList.remove('leaving-home', 'at-apps', 'at-clean');
  body.classList.add('at-home');
  UI.hideInfo(); UI.closeMenu(); closeAllPops(); closeConfirm(false);
  if (map) map.resetBase();                             // leaving the cells page closes every cell (no animation)
  const drives = drivesCache = await sniff.drives();
  const box = $('#drives'); box.innerHTML = '';
  const tiles = drives.map((d) => ({ name: driveName(d.path), meta: `${bytes(d.free)} free of ${bytes(d.total)}`, used: 1 - d.free / d.total, open: (el) => openDrive(el, d.path) }));
  tiles.push({ name: 'Apps', meta: 'Uninstall what you don’t use', apps: true, open: (el) => openApps(el) });
  tiles.push({ name: 'Cleaner', meta: 'Caches and temporary files', apps: true, open: (el) => openCleaner(el) });
  tiles.forEach((t, i) => {
    const el = document.createElement('div');
    el.className = 'drive' + (t.apps ? ' apps' : '');
    el.style.setProperty('--i', i); el.style.setProperty('--d', (-i * 1.3) + 's');
    el.style.animationDelay = (0.15 + i * 0.08) + 's';
    el.innerHTML = `<div class="float">${folderSVG()}<div class="name"></div><div class="meta"></div>${t.apps ? '<div class="bar ghost"></div>' : `<div class="bar"><i style="width:${Math.round(t.used * 100)}%"></i></div>`}</div>`;
    el.querySelector('.name').textContent = t.name;
    el.querySelector('.meta').textContent = t.meta;
    el.onclick = () => t.open(el);
    box.appendChild(el);
  });
}
// Folder opens (front flap tips forward, papers rise), the rest blurs away, blocks fade in.
let opening = false;
// Played with the Web Animations API and awaited, so the whole animation always runs before the page changes.
const FAN = { c1: 'translate(-30px, -38px) rotate(-15deg)', c2: 'translate(-4px, -50px) rotate(-3deg)', c3: 'translate(26px, -40px) rotate(11deg)' };
async function folderOut(el) {
  opening = true;
  try {
    if (REDUCED.matches) return;
    const runs = [];
    ['c1', 'c2', 'c3'].forEach((c, k) => {
      const card = el.querySelector('.f-card.' + c); if (!card) return;
      const from = getComputedStyle(card).transform;
      runs.push(card.animate([{ transform: from === 'none' ? 'none' : from }, { transform: FAN[c] }], { duration: 340, delay: k * 30, easing: 'cubic-bezier(.34,1.45,.5,1)', fill: 'forwards' }).finished);
    });
    const front = el.querySelector('.f-front');
    if (front) runs.push(front.animate([{ transform: 'none' }, { transform: 'translateY(3px)' }], { duration: 260, fill: 'forwards' }).finished);
    await Promise.all(runs).catch(() => {});
    await wait(30);                                     // a short beat with the cards out
    el.classList.add('chosen'); body.classList.add('leaving-home');
    await wait(220);                                    // folder grows and fades, the rest blurs away
  } finally { opening = false; }
}
async function openDrive(el, p) {
  if (opening) return;
  const same = map && rootId >= 0 && rootPath === p;   // same drive again: just come back, no rescan
  await folderOut(el);                                  // the animation plays in full first…
  showDesk();                                           // …the page changes…
  if (!same) { await nextFrames(); beginScan(p); }       // …and only then the scan starts (no jank during the switch)
}
const nextFrames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 60))));
function showDesk() {
  body.classList.remove('at-home', 'at-apps', 'at-clean');          // 'leaving-home' stays until home shows again: the home page never flashes back
  if (map) { map.resize(); map.reveal(); map.refresh(); }
}

// ---------- scan → full-page blocks ----------
let rootId = -1, rootPath = '', lastVersion = -1, map = null;

function beginScan(p) {
  sniff.stop(); body.classList.remove('paused');
  rootPath = p; rootId = -1;
  if (map) { map.destroy(); map = null; }
  closeAllPops(); UI.hideInfo();
  body.classList.add('scanning'); UI.scanning = true;
  setCrumbs([{ i: -1, n: p }]);
  setupPct(p); renderSwitch(p); extList = null; updateBack();
  $('#status-text').textContent = 'Starting…';
  applyFilter(true);
  sniff.scan(p);
  refreshRecycle();
}
function startScan(p) { beginScan(p); showDesk(); }
// switching drive from the top bar: blocks fade out, new ones grow in
async function switchDrive(p) {
  body.classList.add('switching');
  await wait(REDUCED.matches ? 0 : 160);
  beginScan(p);
  requestAnimationFrame(() => body.classList.remove('switching'));
}

sniff.on((m) => {
  if (m.type === 'root') {
    rootId = m.id;
    map = new TreeMap($('#map'), rootId, { onCrumbs: (c, tree) => { setCrumbs(c); updateBack(); updateUnusedSum(tree); }, onNav: updateBack });
    map.resize(); map.refresh();
  }
  if (m.type === 'progress') {
    const t = `${count(m.files)} files · ${count(m.dirs)} folders · ${bytes(m.bytes)}`;
    setPct(m.bytes, m.done);
    body.classList.toggle('paused', !!m.paused && !m.done);
    if (m.done) {
      loadExts();
      UI.scanning = false; body.classList.remove('scanning');
      lastScan = m; showTotals(m);
      refreshAll();
    } else {
      $('#status-text').textContent = `${m.paused ? 'Paused' : 'Scanning'} · ${t} · ${secs(m.elapsed)}`;
      if (m.version !== lastVersion) { lastVersion = m.version; refreshAll(); }
    }
  }
});
function refreshAll() { if (map) map.refresh(); }
let lastScan = null;
function showTotals({ files, dirs, bytes: size }) {
  const { elapsed, errors } = lastScan;
  $('#status-text').textContent = `Done in ${secs(elapsed)} · ${count(files)} files · ${count(dirs)} folders · ${bytes(size)}${errors ? ` · ${count(errors)} not readable` : ''}`;
}

// Breadcrumb pills in the top bar (root first).
function setCrumbs(list) {
  const nav = $('#where');
  const key = list.map((c) => c.i).join('/');
  if (nav.dataset.key === key) return;
  nav.dataset.key = key; nav.innerHTML = '';
  const skipRoot = isDrivePath(rootPath);
  list.forEach((c, i) => {
    if (skipRoot && i === 0) return;
    if (i > (skipRoot ? 1 : 0)) { const s = document.createElement('span'); s.className = 'sep'; s.textContent = '/'; nav.appendChild(s); }
    const b = document.createElement('button');
    b.textContent = i === 0 ? (c.n.replace(/[\\/]+$/, '') || '/') + (sniff.platform === 'win32' ? '\\' : '') : c.n;
    b.className = (i === 0 ? 'root' : '') + (i === list.length - 1 ? ' last' : '');
    b.style.animationDelay = i * 0.03 + 's';
    if (c.i >= 0) b.onclick = () => map && map.zoomTo(c.i);
    nav.appendChild(b);
  });
}
function updateBack() { $('#back').disabled = !(map && map.canBack); $('#fwd').disabled = !(map && map.canForward); }
$('#back').onclick = () => { if (map) map.back(); };
$('#fwd').onclick = () => { if (map) map.forward(); };

let resizeTimer;
window.addEventListener('resize', () => { if (!map) return; map.resize(); clearTimeout(resizeTimer); resizeTimer = setTimeout(() => map.refresh(), 150); });

// ---------- confirmation page (Recycle Bin) ----------
const LONG_TITLE = 28;                   // characters: longer names are written smaller, on three lines at most
let confirmResolve = null;
function closeConfirm(v) { $('#confirm').classList.remove('on'); if (confirmResolve) confirmResolve(v); confirmResolve = null; }
function confirmPage({ kicker, title, size, path, text, check, yes, blocked }) {
  $('#c-kicker').textContent = kicker; $('#c-title').textContent = title; $('#c-title').title = title;
  $('#c-title').classList.toggle('long', title.length > LONG_TITLE);
  $('#c-size').textContent = size || ''; $('#c-path').textContent = path || '';
  $('#c-text').textContent = text;
  $('#c-check').style.display = check && !blocked ? '' : 'none';
  $('#c-check-text').textContent = check || '';
  $('#c-ok').checked = false;
  $('#c-yes').style.display = blocked ? 'none' : '';
  $('#c-yes').textContent = yes || 'Confirm';
  $('#c-yes').disabled = !!check;
  $('#c-no').textContent = blocked ? 'OK' : 'Cancel';
  $('#confirm').classList.add('on');
  return new Promise((r) => { confirmResolve = r; });
}
$('#c-ok').onchange = (e) => { $('#c-yes').disabled = !e.target.checked; };
$('#c-no').onclick = () => closeConfirm(false);
$('#c-yes').onclick = () => { if (!$('#c-yes').disabled) closeConfirm(true); };

async function askTrash(n, after) {
  const [sys, p] = await Promise.all([sniff.sys(n.i), sniff.path(n.i)]);
  const what = n.d ? `${count(n.f || 0)} files inside` : (n.u ? `last used ${ago(n.u)}` : 'file');
  if (sys === 'system') {
    await confirmPage({ kicker: 'Protected', title: n.n, size: bytes(n.s), path: p, blocked: true,
      text: 'This is part of Windows. Rare Sniffer will not move it: your PC needs it to start and run.' });
    return;
  }
  const ok = await confirmPage({
    kicker: 'Move to Recycle Bin', title: n.n, size: `${bytes(n.s)} · ${what}`, path: p,
    text: sys === 'app'
      ? 'This belongs to an installed app. Removing it by hand can break the app: uninstall it from Windows Settings instead if you no longer use it.'
      : 'It goes to the Recycle Bin, not deleted for good. You can restore it from there until you empty the bin.',
    check: sys === 'app' ? 'I know this can break the app. Move it anyway.' : 'Yes, move it to the Recycle Bin.',
    yes: 'Move to Recycle Bin',
  });
  if (!ok) return;
  const scanned = rootPath;
  toast('Moving to the Recycle Bin…', true);
  let r = await sniff.trash(n.i), done = `${bytes(n.s)} moved to the Recycle Bin`;
  if (r.refused) {
    if (!await askDeleteForever(n.n, `${bytes(n.s)} · ${what}`, p)) return;
    toast('Deleting…', true);
    r = await sniff.deleteForever(n.i);
    done = `${bytes(n.s)} deleted for good`;
  }
  if (r.ok || r.failed) {
    toast(r.ok ? done : `${count(r.failed)} item${r.failed > 1 ? 's' : ''} could not be deleted. Close the apps that use them and try again.`);
    refreshAll(); if (after && after !== refreshAll) after();
    refreshRecycle(); syncBin();
    const s = await syncCells(r.dir, 1);
    if (s && !s.found && rootPath === scanned && !UI.scanning) startScan(rootPath); // only when that folder cannot be read alone
  } else toast('Could not remove it: ' + r.error);
}
// Windows said no. Never done without this second, separate confirmation.
function askDeleteForever(title, size, p) {
  $('#toast').classList.remove('on');
  return confirmPage({
    kicker: 'Delete permanently', title, size, path: p,
    text: 'Windows could not move this to the Recycle Bin. It is probably too big for it, or one of its files is open. You can delete it permanently instead. It cannot be restored.',
    check: 'Yes, delete it permanently. I cannot get it back.', yes: 'Delete permanently',
  });
}

// ---------- Recycle Bin ----------
let rb = { supported: false, bytes: 0, items: 0 };
async function refreshRecycle() {
  rb = await sniff.rbInfo();
  $('#rbbtn').classList.toggle('na', !rb.supported); $('#rbopen').classList.toggle('na', !rb.supported);
  $('#rbsize').textContent = rb.items ? bytes(rb.bytes) : 'empty';
  $('#rbbtn').classList.toggle('empty', !rb.items);
}
$('#rbopen').onclick = async () => { const r = await sniff.rbOpen(); if (!r.ok) toast('Could not open it: ' + r.error); };
// back from Explorer or from an uninstaller window: the bin and the cells may have changed
window.addEventListener('focus', () => { if (!map) return; refreshRecycle(); if (!UI.scanning) watchedDirs.forEach((levels, dir) => syncCells(dir, levels)); });
$('#rbbtn').onclick = async () => {
  await refreshRecycle();
  if (!rb.items) { toast('The Recycle Bin is already empty'); return; }
  const ok = await confirmPage({
    kicker: 'Empty Recycle Bin', title: `${bytes(rb.bytes)}`, size: `${count(rb.items)} items in the Recycle Bin`, path: '',
    text: 'Everything in the Recycle Bin, on every drive, is deleted for good. This cannot be undone.',
    check: 'Yes, delete them for good.', yes: 'Empty Recycle Bin',
  });
  if (!ok) return;
  $('#rbbtn').classList.add('busy');
  const r = await sniff.rbEmpty();
  $('#rbbtn').classList.remove('busy');
  if (r.ok) { toast(`${bytes(rb.bytes)} freed`); syncBin(); } else toast('Could not empty it: ' + r.error);
  refreshRecycle();
};

// ---------- toolbar & keys ----------
function setLevels(n) {
  UI.levels = clamp(n, 1, 6);
  localStorage.setItem('rs-levels', UI.levels);
  $('#lv').textContent = UI.levels + (UI.levels > 1 ? ' levels' : ' level'); $('#lv').dataset.n = UI.levels;
  refreshAll();
}
$('#lv-up').onclick = () => setLevels(UI.levels + 1);
$('#lv-down').onclick = () => setLevels(UI.levels - 1);
$('#lv').textContent = UI.levels + (UI.levels > 1 ? ' levels' : ' level'); $('#lv').dataset.n = UI.levels;
$('#rescan').onclick = () => { if (rootPath) startScan(rootPath); };
$('#stop').onclick = () => sniff.stop();
$('#pause').onclick = () => { const on = !body.classList.contains('paused'); body.classList.toggle('paused', on); $('#pause').title = on ? 'Resume the scan' : 'Pause the scan'; sniff.pause(on); };
const goHome = () => showHome();
$('#home').onclick = goHome;
$('#brand').onclick = () => { if (!body.classList.contains('at-home')) goHome(); };
$('#apps-crumb button').onclick = () => {};

window.addEventListener('keydown', (e) => {
  if ($('#confirm').classList.contains('on')) { if (e.key === 'Escape') closeConfirm(false); return; }
  if (e.target.tagName === 'INPUT' && e.target.type !== 'checkbox' && e.target.type !== 'range') { if (e.key === 'Escape') e.target.blur(); return; }
  if (e.key === 'Escape' && UI.menuOpen()) { UI.closeMenu(); return; }
  if (e.key === 'Escape' && Object.keys(POPS).some(isOpen)) { closeAllPops(); return; }
  if (body.classList.contains('at-apps') || body.classList.contains('at-clean')) { if (e.key === 'Escape' || e.key === 'Backspace') goHome(); return; }
  if (body.classList.contains('at-home')) return;
  if ((e.key === 'Backspace' || e.key === 'Escape' || (e.altKey && e.key === 'ArrowLeft')) && map) { e.preventDefault(); map.back(); }
  if (e.altKey && e.key === 'ArrowRight' && map) map.forward();
  if (e.key === '+' || e.key === '=') setLevels(UI.levels + 1);
  if (e.key === '-') setLevels(UI.levels - 1);
  if (((e.ctrlKey && e.key === 'f') || e.key === '/') && !body.classList.contains('at-home')) { e.preventDefault(); openFilter(); $('#f-search').focus(); }
});
window.addEventListener('mouseup', (e) => { if (!map || body.classList.contains('at-home')) return; if (e.button === 3) map.back(); if (e.button === 4) map.forward(); });
document.addEventListener('mousedown', (e) => {
  if (!$('#menu').contains(e.target)) UI.closeMenu();
});

// drag & drop a folder from Explorer
let dragDepth = 0;
const isFileDrag = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
window.addEventListener('dragenter', (e) => { if (!isFileDrag(e)) return; e.preventDefault(); dragDepth++; body.classList.add('dragging-file'); });
window.addEventListener('dragleave', (e) => { if (!isFileDrag(e)) return; if (--dragDepth <= 0) { dragDepth = 0; body.classList.remove('dragging-file'); } });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault(); dragDepth = 0; body.classList.remove('dragging-file');
  const f = e.dataTransfer.files[0];
  if (f) { const p = sniff.pathForFile(f); if (p) startScan(p); }
});

// ---------- scan progress % (bytes read / used space of the drive) ----------
// Whole numbers only, never goes backwards, eased without overshoot: no jumping digits.
let pctUsed = 0, pctShown = 0, pctTarget = 0, pctRunning = false, pctText = '';
function setupPct(p) {
  const norm = (x) => x.replace(/[\\/]+$/, '').toLowerCase();
  const d = drivesCache.find((x) => norm(x.path) === norm(p));
  pctUsed = d ? d.total - d.free : 0; pctShown = 0; pctTarget = 0; pctText = '';
  $('#pct').classList.toggle('na', !pctUsed);
  drawPct();
}
function drawPct() {
  const t = Math.floor(pctShown + 1e-6) + '%';
  if (t !== pctText) { pctText = t; $('#pct-n').textContent = t; }
  $('#pct b').style.width = `${pctShown.toFixed(2)}%`; // not scaleX: it squashes the round ends and blurs the edges
}
function setPct(read, done) {
  if (!pctUsed) return;
  pctTarget = Math.max(pctTarget, done ? 100 : Math.min(99, (read / pctUsed) * 100));
  if (pctRunning) return; pctRunning = true;
  runSprings((dt) => {
    pctShown += (pctTarget - pctShown) * (1 - Math.exp(-dt * 7));
    if (pctTarget - pctShown < 0.05) pctShown = pctTarget;
    drawPct();
    pctRunning = pctShown < pctTarget;
    return pctRunning;
  });
}

// ---------- other drives, one click away ----------
// Every drive always in the same place (C:, E: …); the one being shown is white.
const normP = (x) => x.replace(/[\\/]+$/, '').toLowerCase();
function isDrivePath(p) { return drivesCache.some((d) => normP(d.path) === normP(p)); }
function renderSwitch(p) {
  const box = $('#switch');
  box.classList.toggle('na', !isDrivePath(p));
  if (box.dataset.list !== drivesCache.map((d) => d.path).join('|')) {
    box.dataset.list = drivesCache.map((d) => d.path).join('|'); box.innerHTML = '';
    drivesCache.forEach((d) => {
      const b = document.createElement('button');
      b.dataset.path = d.path;
      b.title = `${driveName(d.path)} · ${bytes(d.free)} free of ${bytes(d.total)}`;
      b.onclick = () => { if (normP(d.path) === normP(rootPath)) { if (map) map.go({ v: map.rootId, e: [], r: null }); } else switchDrive(d.path); };
      box.appendChild(b);
    });
  }
  box.querySelectorAll('button').forEach((b) => {
    const on = normP(b.dataset.path) === normP(p);
    b.classList.toggle('on', on);
    b.textContent = driveName(b.dataset.path) + (on && sniff.platform === 'win32' ? '\\' : '');
  });
}

// ---------- filter panel (hamburger) ----------
const CATS = [
  ['videos', 'Videos', 'mp4 mkv avi mov wmv flv webm m4v mpg mpeg ts m2ts vob 3gp mts'],
  ['images', 'Images', 'jpg jpeg png gif bmp tif tiff webp heic raw cr2 nef arw dng psd svg ico avif'],
  ['audio', 'Audio', 'mp3 wav flac aac ogg m4a wma opus aiff alac mid'],
  ['docs', 'Documents', 'pdf doc docx xls xlsx ppt pptx txt rtf odt ods odp md csv epub'],
  ['archives', 'Archives', 'zip rar 7z tar gz bz2 xz iso img cab zst tgz'],
  ['code', 'Code', 'js ts py java c cpp h cs go rs json xml html css map pyc class jar node'],
  ['apps', 'Apps & games', 'exe dll msi sys pak bin dat appx msix vpk bsa uasset assets bundle'],
  ['system', 'System', 'log tmp cache db sqlite etl evtx bak old dmp lock idx pf'],
  ['other', 'Other', ''],
].map(([k, label, list]) => ({ k, label, exts: list ? list.split(' ') : [] }));
const KNOWN = new Map(); CATS.forEach((c) => c.exts.forEach((e) => { if (!KNOWN.has(e)) KNOWN.set(e, c.k); }));
const catOf = (e) => KNOWN.get(e) || 'other';
// only: null | { cat } | { ext }
const F = { sys: true, apps: false, off: new Set(), only: null, text: '', unused: 0 };
const UNUSED = [[1, '1 month'], [3, '3 months'], [6, '6 months'], [12, '1 year'], [24, '2 years'], [36, '3 years'], [60, '5 years']];
let extList = null, extQuery = '';
function openFilter() { openPop('fpanel'); if (!extList) loadExts(); renderPanel(); }
$('#fbtn').onclick = () => (isOpen('fpanel') ? closePop('fpanel') : openFilter());
async function loadExts() { if (!map) return; extList = await sniff.exts(); if (isOpen('fpanel')) renderPanel(); }
function extsOfCat(k) {
  const set = new Set(CATS.find((c) => c.k === k).exts.filter((e) => KNOWN.get(e) === k));
  if (extList) extList.forEach((x) => { if (catOf(x.e) === k) set.add(x.e); });
  return [...set];
}
const onlyHas = (e) => !F.only || (F.only.cat ? catOf(e) === F.only.cat : F.only.ext === e);
const extShown = (e) => !F.off.has(e) && onlyHas(e);
function catState(k) {
  const ex = extsOfCat(k); const n = ex.filter((e) => !extShown(e)).length;
  return n === 0 ? 'on' : n === ex.length ? 'off' : 'part';
}
let applyTimer;
function applyFilter(now) {
  const spec = { text: F.text, ignoreApps: F.apps, ignoreSystem: F.sys, unusedMs: F.unused ? F.unused * 30.44 * 86400000 : 0 };
  if (F.only) spec.allow = F.only.ext != null ? [F.only.ext] : extsOfCat(F.only.cat).filter((e) => !F.off.has(e));
  else if (F.off.size) spec.deny = [...F.off];
  const active = (F.off.size ? 1 : 0) + (F.apps ? 1 : 0) + (F.only ? 1 : 0) + (F.text ? 1 : 0);
  UI.filterOn = active > 0 || F.unused > 0; $('#fcount').textContent = active || '';
  const u = UNUSED.find((x) => x[0] === F.unused);
  $('#ubtn').classList.toggle('active', !!F.unused);
  $('#ulabel').textContent = F.unused ? `Unused ${u[1]}+` : 'Never used files';
  clearTimeout(applyTimer);
  const go = async () => { await sniff.filter(spec); refreshAll(); };
  if (now === true) go(); else applyTimer = setTimeout(go, 120);
}
function chip(label, cls, title, onclick) {
  const b = document.createElement('button'); b.textContent = label; b.className = cls || ''; if (title) b.title = title;
  b.onclick = () => { onclick(); popIcon(b, 0.08); }; return b;
}
function renderPanel() {
  $('#f-apps').checked = F.apps; $('#f-sys').checked = F.sys;
  // show only one type
  const only = $('#f-only'); only.innerHTML = '';
  only.appendChild(chip('All files', F.only ? '' : 'sel', '', () => { F.only = null; renderPanel(); applyFilter(); }));
  CATS.filter((c) => c.k !== 'other').forEach((c) => only.appendChild(chip(c.label, F.only && F.only.cat === c.k ? 'sel' : '', `Show only ${c.label.toLowerCase()}`, () => {
    F.only = F.only && F.only.cat === c.k ? null : { cat: c.k }; renderPanel(); applyFilter();
  })));
  if (F.only && F.only.ext != null) only.appendChild(chip(F.only.ext ? '.' + F.only.ext : 'no extension', 'sel', 'Click to show all files again', () => { F.only = null; renderPanel(); applyFilter(); }));
  // count these types
  const cats = $('#f-cats'); cats.innerHTML = '';
  CATS.forEach((c) => {
    const st = catState(c.k);
    cats.appendChild(chip(c.label, st === 'on' ? '' : st, 'Click to count or not count this type', () => {
      const ex = extsOfCat(c.k);
      if (F.only) F.only = null;
      if (st === 'on') ex.forEach((e) => F.off.add(e)); else ex.forEach((e) => F.off.delete(e));
      renderPanel(); applyFilter();
    }));
  });
  const box = $('#f-exts'); box.innerHTML = '';
  if (!extList) { box.innerHTML = `<div class="none">${map ? 'Reading extensions…' : 'Scan a drive to list its extensions.'}</div>`; return; }
  const q = extQuery.trim().toLowerCase().replace(/^\*?\./, '');
  const rows = extList.filter((x) => !q || x.e.includes(q) || (!x.e && 'no extension'.includes(q))).slice(0, 200);
  if (!rows.length) { box.innerHTML = '<div class="none">No match</div>'; return; }
  const frag = document.createDocumentFragment();
  rows.forEach((x) => {
    const l = document.createElement('label');
    l.innerHTML = '<input type="checkbox"><b></b><span></span><em></em><button class="only">only</button>';
    const cb = l.firstChild; cb.checked = extShown(x.e);
    l.children[1].textContent = x.e ? '.' + x.e : 'no extension';
    l.children[2].textContent = count(x.c) + ' files';
    l.children[3].textContent = bytes(x.s);
    cb.onchange = () => {
      if (cb.checked) { F.off.delete(x.e); if (!onlyHas(x.e)) F.only = null; } else F.off.add(x.e);
      renderPanel(); applyFilter();
    };
    l.children[4].onclick = (ev) => { ev.preventDefault(); F.only = F.only && F.only.ext === x.e ? null : { ext: x.e }; F.off.delete(x.e); renderPanel(); applyFilter(); };
    frag.appendChild(l);
  });
  box.appendChild(frag);
}
$('#f-apps').onchange = (e) => { F.apps = e.target.checked; applyFilter(); };
$('#f-sys').onchange = (e) => { F.sys = e.target.checked; applyFilter(); };
$('#f-search').addEventListener('input', (e) => { extQuery = e.target.value; renderPanel(); });
let textTimer;
$('#filter').addEventListener('input', (e) => { clearTimeout(textTimer); textTimer = setTimeout(() => { F.text = e.target.value; UI.filterText = F.text; applyFilter(); }, 250); });
$('#f-reset').onclick = () => { F.sys = true; F.apps = false; F.off.clear(); F.only = null; F.text = ''; $('#filter').value = ''; renderPanel(); applyFilter(); };

// ---------- never used files ----------
function uIndex() { return +$('#u-range').value; }
function renderUnused() {
  const [, label] = UNUSED[uIndex()];
  $('#u-val').textContent = label;
  $('#u-range').style.setProperty('--p', (uIndex() / (UNUSED.length - 1)) * 100 + '%');
  $('#u-go').textContent = F.unused === UNUSED[uIndex()][0] ? 'Showing them' : 'Show them';
  $('#u-off').style.visibility = F.unused ? '' : 'hidden';
}
function updateUnusedSum(tree) {
  const el = $('#u-sum');
  if (!F.unused || !tree) { el.textContent = ''; return; }
  const u = UNUSED.find((x) => x[0] === F.unused);
  el.innerHTML = '<b></b> <span></span>';
  el.firstChild.textContent = bytes(tree.s);
  el.lastChild.textContent = `in ${count(tree.f || 0)} files not used for ${u[1]}${UI.scanning ? ' (still scanning)' : ''}`;
}
$('#ubtn').onclick = () => { if (isOpen('upanel')) { closePop('upanel'); return; } if (F.unused) $('#u-range').value = UNUSED.findIndex((x) => x[0] === F.unused); renderUnused(); openPop('upanel'); };
$('#u-range').addEventListener('input', () => { renderUnused(); if (F.unused) { F.unused = UNUSED[uIndex()][0]; applyFilter(); renderUnused(); } });
$('#u-go').onclick = () => { F.unused = UNUSED[uIndex()][0]; applyFilter(); renderUnused(); };
$('#u-off').onclick = () => { F.unused = 0; applyFilter(); renderUnused(); updateUnusedSum(null); };

// ---------- info ----------
$('#infobtn').onclick = async () => {
  if (isOpen('ipanel')) { closePop('ipanel'); return; }
  const i = await sniff.appInfo();
  $('#i-ver').textContent = 'Version ' + i.version;
  openPop('ipanel');
};
// ---------- updates (GitHub releases) ----------
let upd = null, updBusy = false;
function renderUpdate() {
  const b = $('#i-update');
  if (updBusy) return;
  b.textContent = upd && upd.newer ? `Update to ${upd.latest}` : 'Check for updates';
  $('#infobtn').classList.toggle('has-update', !!(upd && upd.newer));
}
async function checkUpdate(quiet) {
  const r = await sniff.updateCheck();
  if (r.ok) upd = r;
  renderUpdate();
  if (quiet) { if (r.ok && r.newer) toast(`Rare Sniffer ${r.latest} is available. Open “I” to update.`); return r; }
  if (!r.ok) toast(r.error);
  else if (!r.newer) toast(`You have the latest version (${r.current})`);
  return r;
}
sniff.onUpdateProgress((p) => { if (updBusy) $('#i-update').textContent = `Downloading ${p}%`; });
$('#i-update').onclick = async () => {
  if (updBusy) return;
  const b = $('#i-update');
  if (!(upd && upd.newer)) { b.textContent = 'Checking…'; await checkUpdate(false); return; }
  updBusy = true; b.textContent = 'Downloading…';
  const r = await sniff.updateInstall();
  updBusy = false;
  if (!r.ok) { toast(r.error); renderUpdate(); } else b.textContent = r.opened ? 'Opened in browser' : 'Starting installer…';
};
setTimeout(() => checkUpdate(true), 4000);   // quiet check a few seconds after launch
$('#i-uninstall').onclick = async () => {
  closePop('ipanel');
  const ok = await confirmPage({ kicker: 'Uninstall', title: 'Rare Sniffer', size: '', path: '', yes: 'Uninstall',
    text: 'Rare Sniffer closes and the Windows uninstaller starts. Your files are not touched.' });
  if (!ok) return;
  const r = await sniff.uninstall();
  if (!r.ok) toast(r.error);
};

// ---------- Apps: installed programs, uninstall, leftovers ----------
let apps = [], appsTab = 'desktop', appsSort = 'size', appsQ = '', appsLoading = null;
async function loadApps(force) {
  if (appsLoading && !force) return appsLoading;
  appsLoading = sniff.apps().then((list) => { apps = list || []; renderApps(); return apps; });
  return appsLoading;
}
async function openApps(el) {
  if (opening) return;
  if (el) await folderOut(el);
  body.classList.remove('at-home'); body.classList.add('at-apps');
  renderApps();
  await nextFrames(); loadApps(true);                   // list loads once the page is shown
}
const appSize = (a) => (a.sizeKB || 0) * 1024;
function fmtDate(d) { return /^\d{8}$/.test(d || '') ? new Date(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : ''; }
function renderApps() {
  const list = $('#apps-list');
  const q = appsQ.trim().toLowerCase();
  let rows = apps.filter((a) => a.kind === appsTab && (!q || (a.name + ' ' + (a.publisher || '')).toLowerCase().includes(q)));
  rows.sort(appsSort === 'name' ? (a, b) => a.name.localeCompare(b.name) : appsSort === 'date' ? (a, b) => String(b.date || '').localeCompare(String(a.date || '')) : (a, b) => appSize(b) - appSize(a));
  const all = apps.filter((a) => a.kind === appsTab);
  const total = all.reduce((t, a) => t + appSize(a), 0);
  const sum = $('#apps-sum');
  if (appsLoading && !apps.length) sum.textContent = 'Reading installed apps…';
  else sum.innerHTML = `<b>${count(all.length)}</b> programs${total ? ` of <b>${bytes(total)}</b> size in total` : ''}${q ? ` · ${count(rows.length)} shown` : ''}`;
  list.innerHTML = '';
  if (!rows.length) { list.innerHTML = `<div class="apps-empty">${apps.length ? 'No app matches.' : sniff.platform === 'win32' ? 'Reading installed apps…' : 'Installed apps are listed on Windows.'}</div>`; return; }
  const frag = document.createDocumentFragment();
  rows.forEach((a, i) => {
    const r = document.createElement('div'); r.className = 'app-row'; r.style.animationDelay = Math.min(i, 24) * 0.012 + 's';
    r.innerHTML = '<span class="ar-ico"></span><div class="ar-main"><b></b><span></span></div><em class="ar-size"></em><em class="ar-date"></em><div class="ar-act"><button class="pill un">Uninstall</button><button class="pill ghost more">•••</button></div>';
    const ico = r.querySelector('.ar-ico'); ico.textContent = (a.name.match(/[A-Za-z0-9]/) || ['?'])[0].toUpperCase();
    sniff.appIcon(a.id).then((url) => { if (url) { ico.textContent = ''; ico.style.backgroundImage = `url(${url})`; ico.classList.add('img'); } });
    r.querySelector('b').textContent = a.name;
    r.querySelector('.ar-main span').textContent = [a.publisher, a.version].filter(Boolean).join(' · ');
    r.querySelector('.ar-size').textContent = appSize(a) ? bytes(appSize(a)) : '—';
    r.querySelector('.ar-date').textContent = fmtDate(a.date) || '—';
    r.querySelector('.un').onclick = () => uninstallApp(a);
    r.querySelector('.more').onclick = (e) => appMenu(e, a);
    r.oncontextmenu = (e) => { e.preventDefault(); appMenu(e, a); };
    r.ondblclick = () => uninstallApp(a);
    frag.appendChild(r);
  });
  list.appendChild(frag);
}
function appMenu(e, a) {
  const menu = $('#menu'); menu.innerHTML = '';
  const head = document.createElement('div'); head.className = 'h'; head.textContent = a.name; menu.appendChild(head);
  const add = (label, fn, cls) => { const b = document.createElement('button'); b.textContent = label; if (cls) b.className = cls; b.onclick = () => { UI.closeMenu(); fn(); }; menu.appendChild(b); };
  add('Uninstall', () => uninstallApp(a));
  if (a.dir) add('Open install folder', () => sniff.appOpenFolder(a.id));
  if (a.kind === 'desktop') add('Show in Registry', () => sniff.appRegedit(a.id));
  add('Search online', () => sniff.appWeb(a.name));
  menu.appendChild(document.createElement('hr'));
  add('Force removal…', () => forceRemove(a), 'danger');
  if (a.kind === 'desktop') add('Remove entry from the list…', () => removeEntry(a), 'danger');
  UI.placeMenu(e);
}
async function uninstallApp(a) {
  const ok = await confirmPage({ kicker: 'Uninstall', title: a.name, size: [a.publisher, a.version, appSize(a) ? bytes(appSize(a)) : ''].filter(Boolean).join(' · '), path: a.dir || '',
    text: a.kind === 'store' ? 'This Store app is removed for your account.' : 'The app’s own uninstaller opens. Follow its steps. When it closes, Rare Sniffer looks for anything it left behind.',
    yes: 'Uninstall' });
  if (!ok) return;
  toast(`Uninstalling ${a.name}…`);
  const r = await sniff.appUninstall(a.id);
  await loadApps(true);
  if (r.external) { if (a.dir) watchedDirs.set(a.dir, Infinity); toast('Finish the uninstall in the window that opened'); return; }
  afterAppChange(a);
  if (!r.stillListed && !r.leftover) { toast(`${a.name} is uninstalled`); return; }
  if (r.stillListed) { toast(`${a.name} is still installed`); return; }
  const go = await confirmPage({ kicker: 'Leftovers found', title: a.name,
    size: 'Folder still on disk', path: r.leftover,
    text: 'The uninstaller left things behind. Rare Sniffer can move the folder to the Recycle Bin.',
    check: 'Yes, clean up what is left.', yes: 'Clean up' });
  if (go) await doForce(a);
}
async function forceRemove(a) {
  const ok = await confirmPage({ kicker: 'Force removal', title: a.name, size: appSize(a) ? bytes(appSize(a)) : '', path: a.dir || '',
    text: 'Use this when the normal uninstall fails. The app’s folder goes to the Recycle Bin and its entry is removed from the apps list. Windows may ask for permission.',
    check: 'I understand, remove it by force.', yes: 'Force removal' });
  if (ok) await doForce(a);
}
async function doForce(a) {
  let r = await sniff.appForce(a.id), where = ', folder in the Recycle Bin';
  if (r.refused) {
    if (!await askDeleteForever(a.name, appSize(a) ? bytes(appSize(a)) : '', a.dir)) return;
    toast('Deleting…', true);
    r = await sniff.appForce(a.id, true); where = ', folder deleted for good';
  }
  await loadApps(true);
  toast(r.ok ? `${a.name} removed${r.folder ? where : ''}` : 'Could not remove it: ' + (r.error || ''));
  afterAppChange(a);
}
async function removeEntry(a) {
  const ok = await confirmPage({ kicker: 'Remove entry', title: a.name, size: '', path: '',
    text: 'Only the line in the apps list is removed. No file is touched. Use it for apps that are already gone.',
    check: 'Yes, remove it from the list.', yes: 'Remove entry' });
  if (!ok) return;
  const r = await sniff.appRemoveEntry(a.id);
  toast(r.ok ? 'Removed from the list' : 'Could not remove the entry');
}
// The cells follow the disk: only the folder that changed is read again, never the whole drive.
// Folders opened in Explorer and uninstalls that finish in another program (Steam…) are checked
// each time the window gets the focus back.
const watchedDirs = new Map(); // folder -> levels to read
const syncing = new Map(); // folder -> true when it must be checked again after the current check
async function syncCells(dir, levels = Infinity) {
  if (!map) return;
  if (syncing.has(dir)) { syncing.set(dir, true); return; }
  syncing.set(dir, false);
  try {
    const r = await sniff.sync(dir, levels);
    if (r.gone || !r.found) watchedDirs.delete(dir);
    if (r.found && !UI.scanning) { showTotals(r); refreshAll(); }
    return r;
  } finally {
    const again = syncing.get(dir); syncing.delete(dir);
    if (again) syncCells(dir, levels);
  }
}
// The Recycle Bin is a folder of the drive too: $Recycle.Bin, then one folder per user, then the items
const BIN_LEVELS = 2;
async function syncBin() {
  if (sniff.platform !== 'win32' || !isDrivePath(rootPath)) return;
  const r = await syncCells(rootPath.slice(0, 2) + '\\$Recycle.Bin', BIN_LEVELS);
  if (r && !r.found) syncCells(rootPath, 1);            // Windows just made it
}
function watchDir(dir) { if (dir && !watchedDirs.has(dir)) watchedDirs.set(dir, 1); }
async function openItem(n) { const p = await sniff.open(n.i); if (n.d) watchDir(p); }
async function revealItem(id) { watchDir(await sniff.reveal(id)); }
function afterAppChange(a) { refreshRecycle(); if (a.dir) syncCells(a.dir); }
// ---------- Cleaner: caches and temporary files ----------
let cleanRows = [], cleaning = false;
const cleanOff = new Set(), cleanSeen = new Set();   // cleanOff: ids the user does not want
async function openCleaner(el) {
  if (opening) return;
  if (el) await folderOut(el);
  body.classList.remove('at-home'); body.classList.add('at-clean');
  cleanRows = []; renderCleaner('Looking for files to clean…');
  await nextFrames(); await loadCleaner();
}
async function loadCleaner(message) {
  try { cleanRows = await sniff.cleanMeasure(); } catch { renderCleaner('Could not read the caches.'); return; }
  for (const c of cleanRows) { if (!c.on && !cleanSeen.has(c.id)) cleanOff.add(c.id); cleanSeen.add(c.id); }
  for (const id of cleanPart.keys()) cleanOff.add(id); // the rest of a row chosen in part was not wanted
  cleanPart.clear();
  cleanRows = cleanRows.slice().sort((a, b) => b.bytes - a.bytes);
  renderCleaner(message);
}
const CLEAN_GROUPS = [
  { name: 'Browsers', note: 'Saved images and pages only. You stay signed in to your sites.' },
  { name: 'Temporary files', note: 'Left behind by Windows and your apps.' },
  { name: 'Apps and games', note: 'Saved files that each app makes again.' },
];
// Rows chosen in part: id -> Map(item name -> bytes). Absent: the whole row follows cleanOff.
const cleanPart = new Map();
const cleanPicked = () => cleanRows.filter((c) => !c.busy && !cleanOff.has(c.id));
const pickedBytes = (c) => (cleanPart.has(c.id) ? [...cleanPart.get(c.id).values()].reduce((t, b) => t + b, 0) : c.bytes);
function pickWhole(id, on) { cleanPart.delete(id); if (on) cleanOff.delete(id); else cleanOff.add(id); }
function tick(box, on, some) { box.checked = on; box.indeterminate = some; }
function renderCleaner(message) {
  const list = $('#clean-list'); list.innerHTML = '';
  for (const g of CLEAN_GROUPS) {
    const rows = cleanRows.filter((c) => c.group === g.name);
    if (rows.length) list.appendChild(cleanGroup(g, rows));
  }
  updateCleanTotal(message);
}
// One group: a title with its own checkbox (all / none), then its rows
function cleanGroup(g, rows) {
  const group = document.createElement('section'); group.className = 'clean-group';
  group.innerHTML = '<label class="clean-title"><input type="checkbox"><h2></h2><span></span><em></em></label>';
  const all = group.querySelector('input'), free = rows.filter((c) => !c.busy);
  group.querySelector('h2').textContent = g.name; group.querySelector('span').textContent = g.note;
  group.querySelector('em').textContent = bytes(rows.reduce((t, c) => t + c.bytes, 0));
  all.disabled = !free.length;
  const parts = [];
  const refresh = () => {
    parts.forEach((p) => p.show());
    const on = free.filter((c) => !cleanOff.has(c.id)), full = on.length === free.length && !on.some((c) => cleanPart.has(c.id));
    tick(all, on.length > 0 && full, on.length > 0 && !full);
    updateCleanTotal();
  };
  all.onchange = () => { free.forEach((c) => pickWhole(c.id, all.checked)); refresh(); };
  for (const c of rows) { const p = cleanRow(c, refresh); parts.push(p); group.append(p.row, p.list); }
  refresh();
  return group;
}
// One row and its "Details" list. show() puts the current choice back on every checkbox.
function cleanRow(c, refresh) {
  const row = document.createElement('label'); row.className = 'app-row clean-row' + (c.busy ? ' busy' : '');
  row.innerHTML = '<input type="checkbox"><div class="ar-main"><b></b><span></span></div><button type="button" class="clean-more" aria-expanded="false">Details</button><em class="ar-size"></em>';
  row.querySelector('b').textContent = c.name;
  row.querySelector('span').textContent = c.busy ? `Close ${c.name} to clean it` : c.note;
  const box = row.querySelector('input'); box.disabled = c.busy;
  box.onchange = () => { pickWhole(c.id, box.checked); refresh(); };
  const list = document.createElement('div'); list.className = 'clean-details'; list.hidden = true;
  const more = row.querySelector('.clean-more');
  more.onclick = (e) => { e.preventDefault(); toggleDetails(c, more, list, refresh); };
  const show = () => {
    const part = cleanPart.get(c.id), on = !c.busy && !cleanOff.has(c.id);
    tick(box, on && !part, on && !!part);
    row.querySelector('em').textContent = part ? `${bytes(pickedBytes(c))} of ${bytes(c.bytes)}` : bytes(c.bytes);
    list.querySelectorAll('input').forEach((x) => { x.checked = on && (!part || part.has(x.value)); });
  };
  return { row, list, show };
}
// Opens or closes the list of what is inside one row. The list is read on the first opening only.
async function toggleDetails(c, button, list, refresh) {
  list.hidden = !list.hidden;
  button.textContent = list.hidden ? 'Details' : 'Hide'; button.setAttribute('aria-expanded', String(!list.hidden));
  if (list.hidden || list.childElementCount) return;
  list.replaceChildren(detailLine('Reading…', ''));
  try {
    const d = await sniff.cleanDetails(c.id);
    const lines = d.items.map((i) => detailLine(i.name, bytes(i.bytes), () => pickItems(c, d, list, refresh), c.busy));
    if (d.more) lines.push(detailLine(`${count(d.more)} smaller ones, cleaned only with the whole row`, bytes(d.moreBytes)));
    list.replaceChildren(...(lines.length ? lines : [detailLine('Nothing left here', '')]));
    refresh();
  } catch { list.replaceChildren(detailLine('Could not read the details', '')); }
}
// onPick: gives the line its own checkbox
function detailLine(name, size, onPick, busy) {
  const line = document.createElement(onPick ? 'label' : 'p'); line.innerHTML = (onPick ? '<input type="checkbox">' : '') + '<b></b><em></em>';
  line.querySelector('b').textContent = name; line.querySelector('b').title = name; line.querySelector('em').textContent = size;
  if (onPick) { const box = line.firstChild; box.value = name; box.disabled = !!busy; box.onchange = onPick; }
  return line;
}
// Reads the item checkboxes: none = row off, all = whole row, else a part of it
function pickItems(c, d, list, refresh) {
  const on = new Set([...list.querySelectorAll('input:checked')].map((x) => x.value));
  if (!on.size || on.size === d.items.length) pickWhole(c.id, on.size > 0);
  else { cleanOff.delete(c.id); cleanPart.set(c.id, new Map(d.items.filter((i) => on.has(i.name)).map((i) => [i.name, i.bytes]))); }
  refresh();
}
// "Graphics cache (Fortnite, Roblox)"
const MAX_NAMES = 3;
function pickedName(c) {
  const part = cleanPart.get(c.id); if (!part) return c.name;
  return `${c.name} (${part.size > MAX_NAMES ? `${part.size} items` : [...part.keys()].join(', ')})`;
}
function updateCleanTotal(message) {
  const picked = cleanRows.length ? cleanPicked() : [], total = picked.reduce((t, c) => t + pickedBytes(c), 0);
  const all = cleanRows.reduce((t, c) => t + c.bytes, 0);
  $('#clean-sum').textContent = message || (cleanRows.length ? `${bytes(all)} found` : 'Nothing to clean.');
  $('#clean-go').textContent = total ? `Clean ${bytes(total)}` : 'Clean'; $('#clean-go').disabled = !total || cleaning;
}
$('#clean-go').onclick = async () => {
  const picked = cleanPicked();
  const ok = await confirmPage({ kicker: 'Cleaner', title: bytes(picked.reduce((t, c) => t + pickedBytes(c), 0)), size: picked.map(pickedName).join(' · '), path: '',
    text: 'These files are deleted for good, not moved to the Recycle Bin. Apps rebuild their caches when needed. You stay signed in: cookies, passwords and history are not touched.',
    check: 'Yes, delete them for good.', yes: 'Clean' });
  if (!ok) return;
  let result = '';
  cleaning = true; updateCleanTotal('Cleaning…');
  try {
    const r = await sniff.cleanRun(picked.map((c) => (cleanPart.has(c.id) ? { id: c.id, only: [...cleanPart.get(c.id).keys()] } : c.id)));
    result = `${bytes(r.bytes)} freed` + (r.skipped ? ` · ${count(r.skipped)} skipped` : '') + (r.busy.length ? ` · ${r.busy.join(', ')} still open` : '');
    toast(result);
    r.folders.forEach((dir) => syncCells(dir));
  } catch { toast('The cleaning did not finish'); }
  cleaning = false; await loadCleaner(result);
};

document.querySelectorAll('#apps-tabs button').forEach((b) => { b.onclick = () => { appsTab = b.dataset.k; document.querySelectorAll('#apps-tabs button').forEach((x) => x.classList.toggle('sel', x === b)); renderApps(); }; });
document.querySelectorAll('.apps-cols button').forEach((b) => { b.onclick = () => { appsSort = b.dataset.k; document.querySelectorAll('.apps-cols button').forEach((x) => x.classList.toggle('sel', x === b)); renderApps(); }; });
$('#apps-q').addEventListener('input', (e) => { appsQ = e.target.value; renderApps(); });

showHome();
