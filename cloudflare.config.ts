import { bindings, defineConfig, triggers } from 'cf/config';
import * as entrypoint from './src/worker/index.ts' with { type: 'cf-worker' };

// This file is evaluated by Node, but type-checked with the Worker's types.
const nodeProcess = (globalThis as {
  process?: { env: Record<string, string | undefined>; loadEnvFile?: (path?: string) => void };
}).process;

// Deployment settings come from the environment: from GitHub repository
// variables in the workflows, or from a gitignored .env file when you run the
// CLI yourself (see .env.example). Values already in the environment win.
try {
  nodeProcess?.loadEnvFile?.('.env');
} catch {
  // No .env file: fine for local development.
}
const setting = (name: string): string | undefined => nodeProcess?.env[name]?.trim() || undefined;

// Any ID works for the local database, which lives in .cloudflare/state.
// scripts/db.mjs uses the same fallback.
const LOCAL_DB_ID = '00000000-0000-0000-0000-000000000000';

// The production D1 database. Required to deploy; local development keeps its
// own copy under the same ID.
const DB_ID = setting('D1_DATABASE_ID') ?? LOCAL_DB_ID;

// Optional custom domain, such as repos.example.com. Without one the Worker is
// served on workers.dev. Pull request previews are served at
// pr-<number>.<APP_HOSTNAME>.
const APP_HOSTNAME = setting('APP_HOSTNAME');

// Each preview gets its own throwaway D1 database, loaded with the sample data
// from seed/. The preview workflow creates it and passes its ID in PREVIEW_DB_ID.
function previewDbId(): string {
  const id = setting('PREVIEW_DB_ID');
  if (!id) throw new Error('Set PREVIEW_DB_ID to the preview’s D1 database ID (see .github/workflows/preview.yml).');
  return id;
}

export default defineConfig(({ isPreview }) => ({
  worker: {
    name: 'repo-groups',
    compatibilityDate: '2026-11-01',
    entrypoint,
    env: {
      DB: isPreview
        ? bindings.d1({ id: previewDbId(), name: 'repo-groups-preview' })
        : bindings.d1({ id: DB_ID, name: 'repo-groups' }),
      // The read-only GitHub App. Locally these come from .dev.vars, written by
      // `npm run setup:github`. Previews never get them, so they can't sync your
      // real (including private) repos: they only show the sample data.
      GITHUB_APP_ID: bindings.secret(),
      GITHUB_APP_PRIVATE_KEY: bindings.secret(),
      // Shared with the GitHub App's webhook settings; checks deliveries to /webhook.
      GITHUB_WEBHOOK_SECRET: bindings.secret(),
      // Set GITHUB_API in the shell before `npm run dev` to point at a fake GitHub for tests.
      GITHUB_API: bindings.text(setting('GITHUB_API') ?? 'https://api.github.com'),
      // Cloudflare Access, which guards /admin and /api/admin. Set as secrets on the
      // deployed Worker only; left unset locally, the admin API answers only on localhost.
      // Previews use their own Access app, which covers the whole preview hostname;
      // without PREVIEW_ACCESS_* settings, a preview's admin API refuses everyone.
      ACCESS_TEAM_DOMAIN: isPreview ? bindings.text(setting('PREVIEW_ACCESS_TEAM_DOMAIN') ?? '') : bindings.secret(),
      ACCESS_AUD: isPreview ? bindings.text(setting('PREVIEW_ACCESS_AUD') ?? '') : bindings.secret(),
    },
    // /admin is a page of the same single-page app.
    assets: { notFoundHandling: 'single-page-application' },
    // Re-sync every 6 hours; GitHub webhooks to /webhook cover changes in between.
    // Cron triggers only ever run production, and Preview uploads refuse them.
    triggers: isPreview ? undefined : [triggers.scheduled({ schedule: '0 */6 * * *' })],
    // previews: true also serves pr-<number>.<APP_HOSTNAME>.
    domains: APP_HOSTNAME ? [{ hostname: APP_HOSTNAME, production: true, previews: true }] : undefined,
  },
}));
