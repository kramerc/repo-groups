import { bindings, defineConfig, triggers } from 'cf/config';
import * as entrypoint from './src/worker/index.ts' with { type: 'cf-worker' };

// Placeholder used for local development. Step 3 (deploy) replaces it with the
// real database ID from `cf d1 create`. The npm db:* scripts use the same ID.
export const LOCAL_DB_ID = '2478a30d-9ec3-4d63-97f8-4750a82d2dce';

// This file is evaluated by Node, but type-checked with the Worker's types.
const shellEnv = (name: string): string | undefined =>
  (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env[name] || undefined;

export default defineConfig({
  worker: {
    name: 'repo-groups',
    compatibilityDate: '2026-11-01',
    entrypoint,
    env: {
      DB: bindings.d1({ id: LOCAL_DB_ID, name: 'repo-groups' }),
      // The read-only GitHub App. Locally these come from .dev.vars, written by
      // `npm run setup:github`.
      GITHUB_APP_ID: bindings.secret(),
      GITHUB_APP_PRIVATE_KEY: bindings.secret(),
      // Shared with the GitHub App's webhook settings; checks deliveries to /webhook.
      GITHUB_WEBHOOK_SECRET: bindings.secret(),
      // Set GITHUB_API in the shell before `npm run dev` to point at a fake GitHub for tests.
      GITHUB_API: bindings.text(shellEnv('GITHUB_API') ?? 'https://api.github.com'),
      // Cloudflare Access, which guards /admin and /api/admin (filled in at deploy).
      // While empty, the admin API answers only on localhost.
      ACCESS_TEAM_DOMAIN: bindings.text(shellEnv('ACCESS_TEAM_DOMAIN') ?? ''),
      ACCESS_AUD: bindings.text(shellEnv('ACCESS_AUD') ?? ''),
    },
    // /admin is a page of the same single-page app.
    assets: { notFoundHandling: 'single-page-application' },
    // Re-sync every 6 hours. Webhooks (step 3) will make changes show up sooner.
    triggers: [triggers.scheduled({ schedule: '0 */6 * * *' })],
    // Step 3 (deploy): serve on its own subdomain, repos.kramerc.dev.
  },
});
