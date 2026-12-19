'use strict';
// Which folder belongs to an installed app. These folders can be moved to the Recycle Bin,
// so a folder shared with something else must never be taken for an app's own.
const normDir = (p) => (p || '').replace(/^"+|"+$/g, '').replace(/[\\/]+$/, '').toLowerCase();
const SHARED = /^[a-z]:\\(program files( \(x86\))?(\\(common files|windowsapps))?|programdata|users(\\[^\\]+(\\(desktop|documents|downloads|appdata(\\(local(\\(programs|temp))?|locallow|roaming))?))?)?)$/;
const isInside = (dir, parent) => dir === parent || dir.startsWith(parent + '\\');
const isWindowsPath = (p, winDir = process.env.SystemRoot || 'C:\\Windows') => isInside(normDir(p), normDir(winDir));

// The first usable folder among the candidates, or ''.
function ownDir(candidates, winDir) {
  for (const cand of candidates) {
    const d = normDir(cand);
    if (/^[a-z]:\\[^\\]/.test(d) && d.length >= 8 && !isWindowsPath(d, winDir) && !SHARED.test(d)) return d;
  }
  return '';
}
// A folder that holds other apps (D:\Games) is not the folder of one app.
function dropSharedDirs(apps) {
  const dirs = new Set(apps.map((a) => a.dir).filter(Boolean));
  return apps.map((a) => (a.dir && [...dirs].some((d) => d !== a.dir && isInside(d, a.dir)) ? { ...a, dir: '' } : a));
}
module.exports = { normDir, ownDir, dropSharedDirs, isWindowsPath };
