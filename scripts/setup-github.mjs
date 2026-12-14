// Stores the GitHub App's ID and private key in .dev.vars for local development.
//
//   npm run setup:github -- --app-id 123456 --key "C:\path\to\app.private-key.pem"
//
// GitHub hands out keys in PKCS#1 format; Workers' WebCrypto needs PKCS#8, so the
// key is converted here. The key is never printed. .dev.vars is gitignored.
import { createPrivateKey, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const varsPath = join(root, '.dev.vars');

const { values } = parseArgs({
  options: { 'app-id': { type: 'string' }, key: { type: 'string' } },
});
const appId = values['app-id']?.trim();
const keyPath = values.key;

if (!appId || !/^\d+$/.test(appId) || !keyPath) {
  console.error('Usage: npm run setup:github -- --app-id <numeric App ID> --key <path to the .pem file>');
  process.exit(1);
}
if (!existsSync(keyPath)) {
  console.error(`No file at ${keyPath}`);
  process.exit(1);
}

let der;
try {
  der = createPrivateKey(readFileSync(keyPath)).export({ type: 'pkcs8', format: 'der' });
} catch {
  console.error('That file isn’t a private key GitHub generated (expected a .pem file).');
  process.exit(1);
}

const set = { GITHUB_APP_ID: appId, GITHUB_APP_PRIVATE_KEY: der.toString('base64') };
const lines = existsSync(varsPath) ? readFileSync(varsPath, 'utf8').split(/\r?\n/) : [];
const kept = lines.filter((l) => l.trim() && !Object.keys(set).some((k) => l.startsWith(`${k}=`)));
for (const [k, v] of Object.entries(set)) kept.push(`${k}="${v}"`);
// The Worker declares these secrets too, so local dev needs a value for each.
// A random webhook secret is enough locally; the Access settings stay empty,
// which keeps the admin API answering only on localhost.
const defaults = { GITHUB_WEBHOOK_SECRET: randomBytes(32).toString('hex'), ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '' };
for (const [k, v] of Object.entries(defaults)) if (!kept.some((l) => l.startsWith(`${k}=`))) kept.push(`${k}="${v}"`);
writeFileSync(varsPath, kept.join('\n') + '\n');

console.log(`Saved the App ID and private key to .dev.vars (gitignored).`);
console.log('Restart `npm run dev` so the Worker picks them up, then press "Sync now".');
console.log('You can delete the downloaded .pem once the app is deployed and its key is stored as a Cloudflare secret.');
