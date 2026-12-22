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
// Only one run works on a worktree at a time; others wait for it. T3 Code's
// project script and Claude Code's SessionStart hook start together in a new
// worktree, and two `npm ci` runs in one folder delete each other's files.
//
// --if-worktree does nothing in the main checkout. Claude Code's SessionStart
// hook passes it, so sessions there never install or create anything unasked.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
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

// Held until this process exits, however it exits.
const lock = takeLock();

// 1. Local files.
const includeFile = join(root, '.worktreeinclude');
if (isMain) {
  console.log('This is the main checkout: no local files to copy.');
} else if (!mainRoot) {
  console.warn('Could not find the main checkout: copy .dev.vars and .env yourself if you need them.');
} else if (existsSync(includeFile)) {
  copyLocalFiles();
}

// An exclusive SQLite transaction serves as the lock: the system releases it
// even when a run is killed, so a stale one can't block later runs.
function takeLock() {
  const dir = join(root, '.cloudflare');
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(join(dir, 'worktree-setup.lock'));
  const tryLock = (waitMs) => {
    db.exec(`PRAGMA busy_timeout = ${waitMs}`);
    try {
      db.exec('BEGIN EXCLUSIVE');
      return true;
    } catch (e) {
      if (e.errcode !== 5) throw e; // 5 is SQLITE_BUSY: another run has it.
      return false;
    }
  };
  if (tryLock(0)) return db;
  console.log('Another setup is running in this worktree: waiting for it to finish...');
  // Shorter than the hook's 10-minute timeout, so the message below is seen.
  if (tryLock(9 * 60_000)) return db;
  console.error('Gave up waiting for the other setup. Run npm run worktree:setup again once it is done.');
  process.exit(1);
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

lock.close();
console.log('Worktree ready: npm run dev');

function spawnOrExit(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', ...opts });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
