import { bindings, defineConfig, triggers } from 'cf/config';
import * as entrypoint from './src/worker/index.ts' with { type: 'cf-worker' };

// This file is evaluated by Node, but type-checked with the Worker's types.
const nodeProcess = (globalThis as {
  process?: { env: Record<string, string | undefined>; loadEnvFile?: (path: string | URL) => void };
}).process;

// Deployment settings come from the environment: from GitHub repository
// variables in the workflows, or from a gitignored .env file next to this one
// when you run the CLI yourself (see .env.example). Values already in the
// environment win.
try {
  nodeProcess?.loadEnvFile?.(new URL('.env', (import.meta as unknown as { url: string }).url));
} catch {
  // No .env file: fine for local development.
}
const setting = (name: string): string | undefined => nodeProcess?.env[name]?.trim() || undefined;

function required(name: string, purpose: string): string {
  const value = setting(name);
  if (!value) throw new Error(`Set ${name} (${purpose}) in .env or the environment to deploy. See .env.example.`);
  return value;
}

// Local development always uses its own database, in .cloudflare/state, under
// this fixed ID, whatever .env says. scripts/db.mjs uses the same ID.
const LOCAL_DB_ID = '00000000-0000-4000-8000-000000000000';

// Each preview gets its own throwaway D1 database, loaded with the sample data
// from seed/. The preview workflow creates it and passes its ID in PREVIEW_DB_ID.
function previewDbId(): string {
  const id = setting('PREVIEW_DB_ID');
  if (!id) throw new Error('Set PREVIEW_DB_ID to the preview’s D1 database ID (see .github/workflows/preview.yml).');
  return id;
}

export default defineConfig(({ isPreview, mode }) => {
  // `vite build`, and so `npm run build`, `npm run deploy` and `cf deploy`, run in
  // "production" mode; `npm run dev` runs in "development" and CI's build in "ci".
  // Deploys must name the real database and domain: falling back to placeholders
  // would bind a database that doesn't exist and drop the custom domain.
  const deploying = mode === 'production' || isPreview;

  // The production D1 database, from `npx cf d1 create --name repo-groups`.
  const dbId = deploying && !isPreview ? required('D1_DATABASE_ID', 'the production D1 database ID') : LOCAL_DB_ID;

  // The custom domain, such as repos.example.com, in a zone on your account.
  // Required to deploy: Cloudflare Access can only guard /admin on your own
  // domain. Pull request previews are served at pr-<number>.<APP_HOSTNAME>.
  const hostname = deploying ? required('APP_HOSTNAME', 'the custom domain, e.g. repos.example.com') : undefined;

  return {
    worker: {
      name: 'repo-groups',
      compatibilityDate: '2026-11-01',
      entrypoint,
      env: {
        // The built UI, for previews, which run the Worker before serving assets.
        ASSETS: bindings.assets(),
        // "true" on pull request previews, which ask search engines not to index them.
        IS_PREVIEW: bindings.text(isPreview ? 'true' : 'false'),
        DB: isPreview
          ? bindings.d1({ id: previewDbId(), name: 'repo-groups-preview' })
          : bindings.d1({ id: dbId, name: 'repo-groups' }),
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
        // deployed Worker only; left empty, the admin API answers only on localhost.
        // Previews use their own Access app, on /admin and /api/admin of every preview
        // hostname; without PREVIEW_ACCESS_* settings, a preview's admin API refuses
        // everyone.
        ACCESS_TEAM_DOMAIN: isPreview ? bindings.text(setting('PREVIEW_ACCESS_TEAM_DOMAIN') ?? '') : bindings.secret(),
        ACCESS_AUD: isPreview ? bindings.text(setting('PREVIEW_ACCESS_AUD') ?? '') : bindings.secret(),
      },
      // /admin is a page of the same single-page app. Previews run the Worker first on
      // every request, so it can add a noindex header to the pages too; production
      // serves assets directly.
      assets: { notFoundHandling: 'single-page-application', runWorkerFirst: isPreview ? true : undefined },
      // Re-sync every 15 minutes. Webhooks to /webhook cover repo changes in between,
      // but not pushes: GitHub only sends those to apps that can read code.
      // Cron triggers only ever run production, and Preview uploads refuse them.
      triggers: isPreview ? undefined : [triggers.scheduled({ schedule: '*/15 * * * *' })],
      // previews: true also serves pr-<number>.<APP_HOSTNAME>.
      domains: hostname ? [{ hostname, production: true, previews: true }] : undefined,
    },
  };
});
