// Local database helpers: node scripts/db.mjs migrate | seed | reset
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const cfBin = join(dirname(require.resolve('cf/package.json')), 'bin', 'cf');

// Must match LOCAL_DB_ID in cloudflare.config.ts. Local development always uses
// this ID, whatever .env says, so filling in .env to deploy doesn't switch it to
// a new, empty local database.
const LOCAL_DB_ID = '00000000-0000-0000-0000-000000000000';

function cf(...args) {
  const r = spawnSync(process.execPath, [cfBin, ...args, '--local'], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });
  if (r.status !== 0) {
    process.stdout.write(r.stdout ?? '');
    process.exit(r.status ?? 1);
  }
  return r.stdout;
}

const migrate = () => {
  cf('d1', 'migrations', 'apply', LOCAL_DB_ID, '--dir', 'migrations');
  console.log('Migrations applied.');
};

// The cf CLI can't run ad-hoc SQL against the local database, so the seed file
// is applied like a migration, tracked in its own table. It runs once per
// fresh database; use `npm run db:reset` to start over.
const seed = () => {
  cf('d1', 'migrations', 'apply', LOCAL_DB_ID, '--dir', 'seed', '--table', 'seed_runs');
  console.log('Seeded fake repos and groups.');
};

const command = process.argv[2];
if (command === 'migrate') migrate();
else if (command === 'seed') seed();
else if (command === 'reset' || command === 'empty') {
  // Deleting the state also wipes other local simulations, which this app doesn't use.
  rmSync(join(root, '.cloudflare', 'state'), { recursive: true, force: true });
  migrate();
  if (command === 'reset') seed();
  else console.log('Empty database ready: no groups, no repos until you sync.');
} else {
  console.error('Usage: node scripts/db.mjs migrate | seed | reset | empty');
  process.exit(1);
}
