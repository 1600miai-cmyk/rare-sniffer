// Dev helper: launches the app, drives it and saves screenshots (V2.6 flow).
const { app } = require('electron');
const fs = require('fs');
const out = process.env.SHOTS || '/tmp/shots';
const target = process.env.SCAN || '/usr';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
app.on('browser-window-created', async (_e, win) => {
  win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') console.log('[renderer]', e.level, e.message); });
  await new Promise((r) => win.webContents.once('did-finish-load', r));
  const shot = async (name) => fs.writeFileSync(`${out}/${name}.png`, (await win.webContents.capturePage()).toPNG());
  const js = (c) => win.webContents.executeJavaScript(c).catch((e) => console.log('[renderer] ERR', e.message));
  const press = async (x, y) => { win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 }); win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 }); };
  const state = async (tag) => console.log('[renderer]', tag, await js('JSON.stringify([map && map.viewId, map && map.expanded, map && map.focus])'));
  const used = +require('child_process').execSync(`du -sb ${target}`).toString().split('\t')[0];
  await js(`sniff.drives = async () => [{ path: ${JSON.stringify(target)}, total: ${used * 2}, free: ${used} }]; showHome()`);
  await wait(1600); await shot('01-home');
  const r = await js(`(() => { const b = document.querySelector('.drive .fold').getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`);
  await press(Math.round(r[0]), Math.round(r[1]));
  await wait(250); await shot('02-fan-mid');
  await wait(330); await shot('03-fan-full');
  console.log('[renderer] still home at 580ms:', await js(`body.classList.contains('at-home')`));
  await wait(3500); await shot('04-blocks');
  // open the biggest top-level cell
  const big = await js(`(() => { let b; for (const [k, t] of map.targets) if (t.depth === 1 && t.kind === 'dir' && (!b || t.w * t.h > b.w * b.h)) b = t; return [b.x + b.w / 2, b.y + b.h / 2]; })()`);
  await press(Math.round(big[0]), Math.round(big[1] + 72)); await wait(180); await shot('05-open-anim'); await wait(1300); await shot('06-open'); await state('open');
  // dig: open the biggest child dir until a small one appears, then click it
  for (let k = 0; k < 6; k++) {
    const c = await js(`(() => { let b = null, s = null; for (const [key, t] of map.targets) { if (t.kind !== 'dir' || !t.leaf || t.depth < 2) continue; const h = { key, t }; if (map.smallFocus(h)) { if (!s || t.w * t.h > s.w * s.h) s = t; } else if (!b || t.w * t.h > b.w * b.h) b = t; } const x = s || b; return x && [x.x + x.w / 2, x.y + x.h / 2, !!s]; })()`);
    console.log('[renderer] next', JSON.stringify(c));
    if (!c) break;
    await press(Math.round(c[0]), Math.round(c[1] + 72)); await wait(1400); await state('step ' + k);
    if (c[2]) { await shot('07-focus'); break; }
  }
  const f = await js(`(() => { for (const [k, t] of map.targets) if (t.focus) return [t.x + 40, t.y + 10]; })()`);
  if (f) { await press(Math.round(f[0]), Math.round(f[1] + 72)); await wait(1300); await shot('08-focus-closed'); await state('closed'); }
  await js(`$('#back').click()`); await wait(1200); await shot('09-back'); await state('back');
  // close everything: history must be empty at point 0
  await js(`map.go({ v: map.rootId, e: [], r: null, f: null })`); await wait(900);
  console.log('[renderer] at base, canBack/canForward:', await js(`JSON.stringify([map.canBack, map.canForward, $('#back').disabled])`));
  await press(Math.round(big[0]), Math.round(big[1] + 72)); await wait(900); await state('reopened');
  await js(`showHome()`); await wait(800); await state('after home'); await shot('10-home-again');
  const r2 = await js(`(() => { const b = document.querySelector('.drive .fold').getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`);
  await press(Math.round(r2[0]), Math.round(r2[1])); await wait(420); await shot('11-switching'); await wait(900); await shot('12-back-on-cells'); await state('back on cells');
  await js(`showHome()`); await wait(800);
  const r3 = await js(`(() => { const b = document.querySelector('.drive.apps .fold').getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`);
  await press(Math.round(r3[0]), Math.round(r3[1])); await wait(420); await shot('13-apps-switching'); await wait(1200); await shot('14-apps');
  app.quit();
});
require('../src/main.js');
