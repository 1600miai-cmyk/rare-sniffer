// Publishes the version in package.json from this PC: npm run publish:fast
// ONLY when 1600miai-cmyk asks to publish. `npm run publish:fast -- --dry-run` checks and builds, sends nothing.
// Needs GitHub CLI, signed in once with `gh auth login`. Tools can live in %USERPROFILE%\RareSniffer-Tools.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dryRun = process.argv.includes('--dry-run');
const { version, updateRepo: repo, scripts } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const tag = `v${version}`;

const firstFound = (files, fallback) => files.find((f) => fs.existsSync(f)) || fallback;
const programs = process.env.ProgramFiles || 'C:\\Program Files';
const tools = path.join(process.env.USERPROFILE || '', 'RareSniffer-Tools');
const git = firstFound([path.join(programs, 'Git', 'cmd', 'git.exe')], 'git');
const gh = firstFound([path.join(tools, 'gh', 'bin', 'gh.exe'), path.join(programs, 'GitHub CLI', 'gh.exe')], 'gh');

const show = (exe, args) => execFileSync(exe, args, { cwd: root, stdio: 'inherit' });
const read = (exe, args) => execFileSync(exe, args, { cwd: root, encoding: 'utf8' }).trim();
const stop = (message) => { console.error(`Stopped: ${message}`); process.exit(1); };

function check() {
  if (read(git, ['status', '--porcelain'])) stop('some changes are not committed.');
  show(git, ['fetch', '--quiet', 'origin']);
  const behind = read(git, ['rev-list', '--count', 'HEAD..origin/main']);
  if (behind !== '0') stop(`GitHub has ${behind} commit(s) missing here.`);
  if (read(git, ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`])) stop(`${tag} is already published. Change the version first.`);
  if (dryRun) return;
  try { read(gh, ['auth', 'status', '--hostname', 'github.com']); } catch { stop('GitHub CLI is not signed in. Run: gh auth login'); }
}

const started = Date.now();
check();
show(process.execPath, scripts.test.split(' ').slice(1)); // the same tests as npm test
show(process.execPath, ['tools/build-installer.mjs']);
if (dryRun) {
  console.log(`Dry run: ${tag} is ready, nothing was sent.`);
} else {
  const sha = read(git, ['rev-parse', 'HEAD']);
  show(git, ['push', 'origin', 'HEAD:main']);
  // --latest: the app updates from the "latest" release, and GitHub would keep a higher old version there
  show(gh, ['release', 'create', tag, '--latest', `dist/RareSniffer-Setup-${version}.exe`, 'dist/SHA256SUMS.txt', '--repo', repo, '--target', sha,
    '--title', `Rare Sniffer ${version}`,
    '--notes', 'Rare Sniffer for Windows (x64). Download **RareSniffer-Setup-*.exe** below and run it.\nAlready installed? Open **I → Check for updates** in the app.']);
  console.log(`${tag} published in ${Math.round((Date.now() - started) / 1000)} s`);
}
