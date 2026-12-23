// Fast installer build on a Windows PC: npm run dist:fast   (needs NSIS; never publishes anything)
// Electron's files (99% of the size) are compressed once per Electron version into dist/cache,
// then reused. Each build only packs our own code.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const at = (...p) => path.join(root, ...p);
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const run = (exe, args, opts = {}) => execFileSync(exe, args, { cwd: root, stdio: 'inherit', ...opts });
// Git may change line endings: they must not count as a change.
const hashOf = (files, salt = '') => {
  const h = createHash('sha256').update(salt);
  for (const f of files) h.update(path.basename(f)).update(fs.readFileSync(f, 'latin1').replace(/\r\n/g, '\n'));
  return h.digest('hex');
};

const pkg = readJson(at('package.json'));
const electronDir = at('node_modules', 'electron');
const electronVersion = readJson(path.join(electronDir, 'package.json')).version;
const icon = at('build', 'icon.ico');
// NSIS cannot read paths over 260 characters: everything it packs goes through a short folder.
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rsb-'));
process.on('exit', () => fs.rmSync(work, { recursive: true, force: true }));

function findNsis() {
  const places = [process.env.NSIS_DIR, `${process.env.USERPROFILE}\\RareSniffer-Tools\\nsis`, `${process.env['ProgramFiles(x86)']}\\NSIS`, `${process.env.ProgramFiles}\\NSIS`];
  const exe = places.filter(Boolean).map((d) => path.join(d, 'makensis.exe')).find((f) => fs.existsSync(f));
  if (!exe) throw new Error('NSIS not found. Install it, or set NSIS_DIR to its folder.');
  return exe;
}

// The Go scanner is rebuilt when Go is installed. Without Go, the existing one must match the sources.
function prepareScanner() {
  const native = at('native');
  const sources = fs.readdirSync(native).filter((f) => /\.go$|^go\.(mod|sum)$/.test(f)).sort().map((f) => path.join(native, f));
  const exe = path.join(native, 'bin', 'rsscan.exe');
  const stamp = path.join(native, 'bin', 'rsscan.sources');
  const wanted = hashOf(sources);
  if (fs.existsSync(exe) && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8') === wanted) return exe;
  try {
    run('go', ['build', '-trimpath', '-ldflags', '-s -w', '-o', exe, '.'], { cwd: native, env: { ...process.env, GOOS: 'windows', GOARCH: 'amd64' } });
  } catch (e) {
    throw new Error('native/ changed and rsscan.exe could not be rebuilt. Is Go installed?', { cause: e });
  }
  fs.writeFileSync(stamp, wanted);
  return exe;
}

// Electron parts this app never loads: WebGPU shaders, and 3D drawn without a graphics card.
// installer.nsi also deletes them from older installations.
const UNUSED = ['dxcompiler.dll', 'vk_swiftshader.dll', 'vk_swiftshader_icd.json', 'vulkan-1.dll'];
// Silent archive holding Electron with our name and icon. Made once, then reused.
function prepareRuntime(makensis) {
  const script = at('installer', 'runtime.nsi');
  const key = hashOf([icon, script, at('tools', 'seticon.mjs')], electronVersion + UNUSED).slice(0, 16);
  const archive = at('dist', 'cache', `runtime-${electronVersion}-${key}.exe`);
  if (fs.existsSync(archive)) { console.log('Electron files: reused'); return archive; }
  console.log('Electron files: compressing (only the first time)');
  const stage = path.join(work, 'runtime');
  fs.mkdirSync(path.dirname(archive), { recursive: true });
  run(process.execPath, [path.join(electronDir, 'install.js')]); // npm ci does not download Electron itself
  fs.cpSync(path.join(electronDir, 'dist'), stage, { recursive: true });
  fs.rmSync(path.join(stage, 'resources'), { recursive: true, force: true });
  for (const f of UNUSED) fs.rmSync(path.join(stage, f));
  for (const f of fs.readdirSync(path.join(stage, 'locales'))) if (f !== 'en-US.pak') fs.rmSync(path.join(stage, 'locales', f));
  const exe = path.join(stage, `${pkg.productName}.exe`);
  fs.renameSync(path.join(stage, 'electron.exe'), exe);
  run(process.execPath, [at('tools', 'seticon.mjs'), exe, icon, electronVersion]);
  const partial = path.join(work, 'runtime.exe');
  run(makensis, ['-V2', `-DSRC=${stage}`, `-DOUTFILE=${partial}`, script]);
  fs.copyFileSync(partial, `${archive}.partial`);
  fs.renameSync(`${archive}.partial`, archive);
  return archive;
}

// Our own code: app.asar and the scanner.
function prepareApp(scanner) {
  const app = path.join(work, 'app'), stage = path.join(work, 'app-src');
  fs.mkdirSync(path.join(app, 'resources'), { recursive: true });
  fs.cpSync(at('src'), path.join(stage, 'src'), { recursive: true });
  const { scripts, build, devDependencies, ...shipped } = pkg;
  fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify(shipped, null, 2));
  // In its own process: the library returns before the file is closed, the process ends after.
  run(process.execPath, [at('node_modules', '@electron', 'asar', 'bin', 'asar.js'), 'pack', stage, path.join(app, 'resources', 'app.asar')]);
  fs.copyFileSync(scanner, path.join(app, 'resources', 'rsscan.exe'));
  return app;
}

const started = Date.now();
const makensis = findNsis();
const scanner = prepareScanner();
const runtime = prepareRuntime(makensis);
const app = prepareApp(scanner);
const name = `RareSniffer-Setup-${pkg.version}.exe`;
const out = at('dist', name), packed = path.join(work, name), packedRuntime = path.join(work, 'files.exe');
if (runtime.length > 200) fs.copyFileSync(runtime, packedRuntime);
run(makensis, ['-V2', `-DVERSION=${pkg.version}`, `-DSRC=${app}`, `-DRUNTIME=${runtime.length > 200 ? packedRuntime : runtime}`, `-DICON=${icon}`, `-DOUTFILE=${packed}`, process.env.RS_NSI || at('installer', 'installer.nsi')]);
fs.copyFileSync(packed, out);
fs.writeFileSync(at('dist', 'SHA256SUMS.txt'), `${createHash('sha256').update(fs.readFileSync(out)).digest('hex')}  ${name}\n`);
console.log(`${name}: ${(fs.statSync(out).size / 1048576).toFixed(1)} MB in ${((Date.now() - started) / 1000).toFixed(1)} s`);
