import { bindings, defineConfig, triggers } from 'cf/config';
import * as entrypoint from './src/worker/index.ts' with { type: 'cf-worker' };

// The D1 database on Cloudflare. Local development keeps its own copy, under the
// same ID, in .cloudflare/state. The npm db:* scripts use the same ID.
export const DB_ID = 'a90e658e-ba15-41f8-b4e6-271f20caa227';

// This file is evaluated by Node, but type-checked with the Worker's types.
const shellEnv = (name: string): string | undefined =>
  (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env[name] || undefined;

export default defineConfig({
  worker: {
    name: 'repo-groups',
    compatibilityDate: '2026-11-01',
    entrypoint,
    env: {
      DB: bindings.d1({ id: DB_ID, name: 'repo-groups' }),
      // The read-only GitHub App. Locally these come from .dev.vars, written by
      // `npm run setup:github`.
      GITHUB_APP_ID: bindings.secret(),
      GITHUB_APP_PRIVATE_KEY: bindings.secret(),
      // Shared with the GitHub App's webhook settings; checks deliveries to /webhook.
      GITHUB_WEBHOOK_SECRET: bindings.secret(),
      // Set GITHUB_API in the shell before `npm run dev` to point at a fake GitHub for tests.
      GITHUB_API: bindings.text(shellEnv('GITHUB_API') ?? 'https://api.github.com'),
      // Cloudflare Access, which guards /admin and /api/admin. Set as secrets on the
      // deployed Worker only; left unset locally, the admin API answers only on localhost.
      ACCESS_TEAM_DOMAIN: bindings.secret(),
      ACCESS_AUD: bindings.secret(),
    },
    // /admin is a page of the same single-page app.
    assets: { notFoundHandling: 'single-page-application' },
    // Re-sync every 6 hours; GitHub webhooks to /webhook cover changes in between.
    triggers: [triggers.scheduled({ schedule: '0 */6 * * *' })],
    domains: ['repos.kramerc.dev'],
  },
});
