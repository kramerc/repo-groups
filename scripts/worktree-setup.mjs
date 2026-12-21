// Gets a fresh git worktree ready to run: node scripts/worktree-setup.mjs
//
// Agents that work in their own worktree (Claude Code, Codex, Cursor,
// Conductor, T3 Code) run this through `npm run worktree:setup`; you can run
// it by hand too. It is safe to run again: each step skips what is done and
// finishes what an interrupted run left half done.
//
// 1. Copies the gitignored local files listed in .worktreeinclude (.dev.vars,
//    .env) from the main checkout, so the GitHub App and deploy settings carry
//    over. Claude Code reads the same file and may have copied them already;
//    files that exist are never overwritten.
// 2. Installs dependencies with `npm ci` unless a finished install is there.
// 3. Gives the worktree its own local database, with the sample data, so
//    experiments in one worktree never touch another's data or the main
//    checkout's. An existing database only gets any new migrations.
//
// --if-worktree does nothing in the main checkout. Claude Code's SessionStart
// hook passes it, so sessions there never install or create anything unasked.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const gitRun = (args, cwd, input) => spawnSync('git', args, { cwd, input, encoding: 'utf8' });

// The main checkout is the first entry of `git worktree list`. It has no work
// tree when the repository is bare, and then there is nothing to copy from.
function findMainRoot() {
  const r = gitRun(['worktree', 'list', '--porcelain', '-z'], root);
  if (r.status !== 0) return null;
  const first = r.stdout.split('\0\0')[0].split('\0');
  const path = first.find((l) => l.startsWith('worktree '))?.slice('worktree '.length);
  return path && !first.includes('bare') ? resolve(path) : null;
}

const mainRoot = findMainRoot();
const isMain = mainRoot !== null && mainRoot.toLowerCase() === resolve(root).toLowerCase();

if (isMain && process.argv.includes('--if-worktree')) process.exit(0);

// 1. Local files.
const includeFile = join(root, '.worktreeinclude');
if (isMain) {
  console.log('This is the main checkout: no local files to copy.');
} else if (!mainRoot) {
  console.warn('Could not find the main checkout: copy .dev.vars and .env yourself if you need them.');
} else if (existsSync(includeFile)) {
  copyLocalFiles();
}

function copyLocalFiles() {
  // Files in the main checkout that match .worktreeinclude and that git
  // ignores: the same rule Claude Code uses for this file.
  const listed = gitRun(['ls-files', '-z', '--others', '--ignored', '--exclude-from', includeFile], mainRoot);
  if (listed.status !== 0) {
    console.warn(`Could not list the main checkout's local files, so none were copied:\n${listed.stderr}`);
    return;
  }
  if (!listed.stdout) return;
  // check-ignore exits 1 when none of the paths are ignored.
  const checked = gitRun(['check-ignore', '-z', '--stdin'], mainRoot, listed.stdout);
  if (checked.status !== 0 && checked.status !== 1) {
    console.warn(`Could not check which local files git ignores, so none were copied:\n${checked.stderr}`);
    return;
  }
  for (const file of checked.stdout.split('\0').filter(Boolean)) {
    const to = join(root, file);
    if (existsSync(to)) {
      console.log(`Kept ${file}: it already exists here.`);
      continue;
    }
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(join(mainRoot, file), to);
    console.log(`Copied ${file} from the main checkout.`);
  }
}

// 2. Dependencies. npm writes node_modules/.package-lock.json once an install
// finishes, so a missing one means none ran or one was cut short.
const installed = ['.package-lock.json', 'cf/package.json'].every((f) => existsSync(join(root, 'node_modules', f)));
if (installed) {
  console.log('Dependencies already installed.');
} else {
  console.log('Installing dependencies (npm ci)...');
  // npm is a .cmd script on Windows, which only a shell can start.
  spawnOrExit('npm ci', [], { shell: true });
}

// 3. Local database. The marker records that this script finished creating it;
// without one, a run was cut short, so the sample data goes in now (the seed
// is tracked, so it never applies twice). The main checkout's database is
// never seeded: it may hold your real repos.
const db = (command) => spawnOrExit(process.execPath, [join(root, 'scripts', 'db.mjs'), command]);
const marker = join(root, '.cloudflare', 'worktree-db-ready');
if (!existsSync(join(root, '.cloudflare', 'state'))) {
  console.log('Creating the local database with sample data...');
  db('reset');
  writeFileSync(marker, '');
} else {
  db('migrate');
  if (!isMain && !existsSync(marker)) {
    db('seed');
    writeFileSync(marker, '');
  }
}

console.log('Worktree ready: npm run dev');

function spawnOrExit(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', ...opts });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
