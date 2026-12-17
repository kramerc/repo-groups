// Review apps: one Worker Preview per pull request, each with its own D1 database
// loaded with the sample data from seed/.
//
//   node scripts/review-app.mjs up <name>     create or update <name>.<APP_HOSTNAME>
//   node scripts/review-app.mjs down <name>   delete the Preview and its database
//
// <name> is the Preview name, e.g. pr-12. The GitHub workflow in
// .github/workflows/preview.yml runs this for every pull request; you can also
// run it yourself (signed in with `npx cf auth login`), with the settings from
// .env (see .env.example).
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const cfBin = join(dirname(require.resolve('cf/package.json')), 'bin', 'cf');

try {
  process.loadEnvFile(join(root, '.env'));
} catch {
  // No .env file: settings come from the environment.
}

const WORKER = 'repo-groups';
// Previews are served at <name>.<APP_HOSTNAME>; cloudflare.config.ts requires it.
const HOST = process.env.APP_HOSTNAME?.trim();

function cf(args, { env, allowFail = false, inherit = false } = {}) {
  const r = spawnSync(process.execPath, [cfBin, ...args], {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ['ignore', inherit ? 'inherit' : 'pipe', 'inherit'],
    encoding: 'utf8',
  });
  if (r.status !== 0 && !allowFail) {
    process.stdout.write(r.stdout ?? '');
    console.error(`cf ${args.join(' ')} failed.`);
    process.exit(r.status ?? 1);
  }
  return { ok: r.status === 0, out: r.stdout ?? '' };
}

const json = (text) => JSON.parse(text.slice(text.search(/[[{]/)));

function findDb(dbName) {
  const list = json(cf(['d1', 'list', '--name', dbName, '--fields', 'uuid,name']).out);
  return list.find((d) => d.name === dbName)?.uuid ?? null;
}

const [command, name] = process.argv.slice(2);
if (command === 'up' && !HOST) {
  console.error('Set APP_HOSTNAME in .env or the environment: previews are served at <name>.<APP_HOSTNAME>.');
  process.exit(1);
}
if (!['up', 'down'].includes(command) || !/^[a-z0-9][a-z0-9-]{0,40}$/.test(name ?? '')) {
  console.error('Usage: node scripts/review-app.mjs up|down <name>   (name like pr-12)');
  process.exit(1);
}
const dbName = `${WORKER}-${name}`;

if (command === 'up') {
  let id = findDb(dbName);
  if (!id) {
    id = json(cf(['d1', 'create', '--name', dbName]).out).uuid;
    console.log(`Created D1 database ${dbName} (${id}).`);
  }
  cf(['d1', 'migrations', 'apply', id, '--dir', 'migrations'], { inherit: true });
  // Seeded once per database, so changes made while reviewing survive later pushes.
  cf(['d1', 'migrations', 'apply', id, '--dir', 'seed', '--table', 'seed_runs'], { inherit: true });
  cf(['previews', 'deploy', '--preview-name', name], { env: { PREVIEW_DB_ID: id }, inherit: true });
  console.log(`Review app: https://${name}.${HOST}`);
} else {
  const del = cf(['previews', 'delete', name, '--worker', WORKER, '--force'], { allowFail: true, inherit: true });
  if (!del.ok) console.log(`No Preview named ${name} to delete (or it was already gone).`);
  const id = findDb(dbName);
  if (id) {
    cf(['d1', 'delete', id, '--force'], { inherit: true });
    console.log(`Deleted D1 database ${dbName}.`);
  }
}
