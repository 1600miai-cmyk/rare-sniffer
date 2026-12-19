'use strict';
// Deletes a file or a whole folder for good. Links are removed without touching what they point to,
// and a file that cannot go (open in another program) does not stop the others.
const path = require('path');
// Electron's own fs shows .asar files as folders: the plain one sees the disk as it is
const fs = (() => { try { return require('original-fs'); } catch { return require('fs'); } })().promises;

const AT_ONCE = 16;
const isGone = (err) => err.code === 'ENOENT';

async function removeEntry(target, isDir) {
  const remove = () => (isDir ? fs.rmdir(target) : fs.unlink(target));
  try { await remove(); }
  catch (err) {
    if (isGone(err)) return;
    if (err.code !== 'EPERM' && err.code !== 'EACCES') throw err;
    await fs.chmod(target, 0o666);       // read-only: Windows refuses until the mark is gone
    await remove();
  }
}

// Returns { deleted, failed, error }: error is the first reason met.
async function wipe(target) {
  const result = { deleted: 0, failed: 0, error: '' };
  const fail = (err) => { if (isGone(err)) return true; result.failed++; result.error = result.error || String(err.message || err); return false; };

  // true when nothing is left of it
  async function visit(p, isDir) {
    if (isDir) {
      let entries;
      try { entries = await fs.readdir(p, { withFileTypes: true }); } catch (err) { return fail(err); }
      const left = await visitAll(p, entries);
      if (left) return false;            // not empty: the reason is already counted
    }
    try { await removeEntry(p, isDir); if (!isDir) result.deleted++; return true; } catch (err) { return fail(err); }
  }
  // Files many at a time, folders one after the other: memory stays small whatever the folder.
  async function visitAll(dir, entries) {
    const real = (e) => e.isDirectory() && !e.isSymbolicLink();
    const files = entries.filter((e) => !real(e)), dirs = entries.filter(real);
    let left = 0, next = 0;
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, files.length) }, async () => {
      while (next < files.length) if (!await visit(path.join(dir, files[next++].name), false)) left++;
    }));
    for (const d of dirs) if (!await visit(path.join(dir, d.name), true)) left++;
    return left;
  }

  const info = await fs.lstat(target);
  await visit(target, info.isDirectory() && !info.isSymbolicLink());
  return result;
}

module.exports = { wipe };
