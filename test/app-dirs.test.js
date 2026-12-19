'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { ownDir, dropSharedDirs, isWindowsPath } = require('../src/app-dirs.js');
const WIN = 'C:\\Windows';

test('never takes a shared folder for the folder of one app', () => {
  for (const d of ['C:\\', 'C:\\Windows\\System32', 'C:\\Program Files', 'C:\\Program Files (x86)\\Common Files', 'C:\\Users\\bob', 'C:\\Users\\bob\\Documents\\',
    'C:\\Users\\bob\\AppData', 'C:\\Users\\bob\\AppData\\Local\\Programs', '"C:\\ProgramData"', 'relative\\folder', '']) assert.equal(ownDir([d], WIN), '', d);
});
test('keeps the real folder of an app, and tries the next candidate', () => {
  assert.equal(ownDir(['C:\\Users\\bob', '"C:\\Program Files\\VLC\\"'], WIN), 'c:\\program files\\vlc');
  assert.equal(ownDir(['C:\\Windows.old.app'], WIN), 'c:\\windows.old.app');
});
test('a folder that holds other apps belongs to none of them', () => {
  const out = dropSharedDirs([{ id: 1, dir: 'd:\\games' }, { id: 2, dir: 'd:\\games\\doom' }, { id: 3, dir: 'd:\\games2' }, { id: 4, dir: '' }]);
  assert.deepEqual(out.map((a) => a.dir), ['', 'd:\\games\\doom', 'd:\\games2', '']);
});
test('recognises Windows files wherever the scan started', () => {
  assert.ok(isWindowsPath('c:\\windows\\System32\\drivers', WIN) && isWindowsPath('C:\\Windows\\', WIN));
  assert.ok(!isWindowsPath('C:\\WindowsApps', WIN));
});
