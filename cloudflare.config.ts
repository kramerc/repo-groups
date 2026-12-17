import { bindings, defineConfig, triggers } from 'cf/config';
import * as entrypoint from './src/worker/index.ts' with { type: 'cf-worker' };

// The D1 database on Cloudflare. Local development keeps its own copy, under the
// same ID, in .cloudflare/state. The npm db:* scripts use the same ID.
export const DB_ID = 'a90e658e-ba15-41f8-b4e6-271f20caa227';

// Pull request previews (review apps) are served at pr-<number>.repos.kramerc.dev,
// behind their own Cloudflare Access app, "Repo groups previews".
const PREVIEW_ACCESS_TEAM_DOMAIN = 'kramerc.cloudflareaccess.com';
const PREVIEW_ACCESS_AUD = 'ddd17deb319b26e6d97bb3954ac5f45fd3879053bef402f56071bde9ee4e9522';

// This file is evaluated by Node, but type-checked with the Worker's types.
const shellEnv = (name: string): string | undefined =>
  (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env[name] || undefined;

// Each preview gets its own throwaway D1 database, loaded with the sample data
// from seed/. The preview workflow creates it and passes its ID in PREVIEW_DB_ID.
function previewDbId(): string {
  const id = shellEnv('PREVIEW_DB_ID');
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
      GITHUB_API: bindings.text(shellEnv('GITHUB_API') ?? 'https://api.github.com'),
      // Cloudflare Access, which guards /admin and /api/admin. Set as secrets on the
      // deployed Worker only; left unset locally, the admin API answers only on localhost.
      // Previews use the previews' own Access app, which covers the whole hostname.
      ACCESS_TEAM_DOMAIN: isPreview ? bindings.text(PREVIEW_ACCESS_TEAM_DOMAIN) : bindings.secret(),
      ACCESS_AUD: isPreview ? bindings.text(PREVIEW_ACCESS_AUD) : bindings.secret(),
    },
    // /admin is a page of the same single-page app.
    assets: { notFoundHandling: 'single-page-application' },
    // Re-sync every 6 hours; GitHub webhooks to /webhook cover changes in between.
    // Cron triggers only ever run production, and Preview uploads refuse them.
    triggers: isPreview ? undefined : [triggers.scheduled({ schedule: '0 */6 * * *' })],
    // previews: true also serves pr-<number>.repos.kramerc.dev.
    domains: [{ hostname: 'repos.kramerc.dev', production: true, previews: true }],
  },
}));
