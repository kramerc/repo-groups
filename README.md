# repo-groups

GitLab-style nested groups for GitHub repos. A Cloudflare Worker serves the app
and an API, and groups live in D1. You organize everything in the UI: there is
no config file to edit.

It's a self-hosted, single-user app: you deploy your own copy to your
Cloudflare account, point it at your GitHub account, and get a public page of
your repos in groups plus an admin view, behind Cloudflare Access, for
organizing them.

## Run it locally

```powershell
npm install
npm run db:reset   # create the local database and load fake repos and groups
npm run dev        # http://localhost:5173
```

Everything runs on your machine: the Worker runs in workerd through the
Cloudflare Vite plugin, with a local D1 database in `.cloudflare/state`.

## Connect GitHub

The app reads your repos as a GitHub App with read-only access to repo
metadata (names, descriptions, topics, visibility). It can't see code, issues or
anything else, and can't change anything.

1. **Create the app** at <https://github.com/settings/apps/new>:
   - *GitHub App name*: anything unique, e.g. `repo-groups-<your username>`
   - *Homepage URL*: where you'll deploy it, e.g. `https://repos.example.com`
   - *Webhook*: untick **Active** (webhooks come with deploying)
   - *Permissions → Repository permissions → Metadata*: set to **Read-only**.
     Set it explicitly: with every permission at *No access* the app gets none.
     Leave everything else at *No access*.
   - *Where can this GitHub App be installed?*: **Only on this account**
2. On the app's page, note the **App ID**, then **Generate a private key**. A
   `.pem` file downloads.
3. **Install App** (left sidebar) on your account, choosing **All repositories**.
   If a sync finds 0 repos, check the installation at
   <https://github.com/settings/installations>: repository access should be
   *All repositories*, and any "new permissions" request must be accepted.
4. Store the ID and key for local development (the key is converted to the
   format Workers need and saved to `.dev.vars`, which git ignores):

   ```powershell
   npm run setup:github -- --app-id 123456 --key "$HOME\Downloads\your-app.private-key.pem"
   ```

5. Optionally start from an empty database instead of the sample data:
   `npm run db:empty`. (Otherwise the sample repos disappear after the first
   sync, but the sample groups stay until you delete them.)
6. Restart `npm run dev` and press **Sync now** at the bottom of the sidebar.

The Worker also re-syncs every 6 hours. A repo that disappears from GitHub is
hidden, not deleted, and keeps its groups if it comes back. If any account
fails to sync, nothing is hidden on that run.

To test against a fake GitHub, start the dev server with `GITHUB_API` set to the
fake server's address.

## Public page and admin

- **`/`** is the public page: anyone can browse your public repos and the
  groups that contain them. It's read-only, and private repos never leave the
  Worker on this path.
- **`/admin`** is where you organize. Deployed, Cloudflare Access guards
  `/admin` and `/api/admin`, and the Worker also checks Access's signed token
  (`ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`). Until those are set, the admin API
  only answers on localhost.

A group shows on the public page as soon as it contains a public repo, directly
or in a subgroup. To keep one off, open it in admin and tick **Hide from public
page**; that hides its subgroups too.

## Deploy your own

You need a Cloudflare account, and optionally a domain on it.

1. Create the production database and note its ID:
   `npx cf auth login`, then `npx cf d1 create --name repo-groups`.
2. Copy `.env.example` to `.env` and fill it in. Only `D1_DATABASE_ID` is
   required. Set `APP_HOSTNAME` (e.g. `repos.example.com`) to serve the app on
   your own domain instead of workers.dev.
3. Apply the migrations and deploy:

   ```powershell
   npx cf d1 migrations apply <D1_DATABASE_ID> --dir migrations
   npm run deploy
   ```

4. Put Cloudflare Access in front of `/admin` and `/api/admin` (one Access
   application covering both paths, allowing only you), then set the Worker's
   secrets with `npx cf workers secrets update <NAME>` from the project folder:
   - `ACCESS_TEAM_DOMAIN`: e.g. `yourteam.cloudflareaccess.com`
   - `ACCESS_AUD`: the Access application's *Application Audience (AUD) tag*
   - `GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY`: from
     [Connect GitHub](#connect-github). Use the converted key that
     `npm run setup:github` saved in `.dev.vars`.
   - `GITHUB_WEBHOOK_SECRET`: optional, for instant updates. Any random string;
     enter the same one in the GitHub App's webhook settings, with the webhook
     URL `https://<your host>/webhook`.

   Until the Access secrets are set, the admin API refuses every request that
   isn't from localhost.

To deploy from GitHub Actions instead, set these in your repository (Settings →
Secrets and variables → Actions):

- secrets `CLOUDFLARE_ACCOUNT_ID`, and `CLOUDFLARE_API_TOKEN`: an account API
  token with **Workers Scripts: Edit** and **D1: Edit**;
- variable `D1_DATABASE_ID`, and optionally `APP_HOSTNAME`,
  `PREVIEW_ACCESS_TEAM_DOMAIN` and `PREVIEW_ACCESS_AUD` (see
  [Review apps](#review-apps)).

The deploy and review-app workflows only run in a repository where
`D1_DATABASE_ID` is set, so a fork that doesn't deploy just runs CI.

## Deploying

Every push to `main` deploys production (`.github/workflows/deploy.yml`): it
type-checks, applies any new `migrations/` to the production D1 database, then
runs `npm run deploy`. Migrations run before the new code goes live, so each one
must also work with the code that's still deployed (add columns and tables;
drop them in a later change). You can also run it from the Actions tab
(*Deploy → Run workflow*).

To deploy by hand instead, signed in with `npx cf auth login` and with your
settings in `.env`, run the two commands in step 3 above.

The Worker's secrets (`GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`,
`GITHUB_WEBHOOK_SECRET`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`) are set on the
Worker once and aren't part of the deploy.

## Review apps

Every pull request gets its own copy of the app at
`https://pr-<number>.<APP_HOSTNAME>`, updated on each push (the workflow
comments the link on the pull request). Without `APP_HOSTNAME`, it gets a
workers.dev Preview URL instead, shown in the workflow's log. Each one:

- is a [Worker Preview](https://developers.cloudflare.com/workers/previews/) of
  `repo-groups`, so production is untouched;
- has its own D1 database (`repo-groups-pr-<number>`), migrated and loaded with
  `seed/seed.sql` once, so edits you make while reviewing survive later pushes;
- has no GitHub App credentials, so it never sees your real repos, and no cron;
- should sit behind its own Cloudflare Access app covering
  `*.<APP_HOSTNAME>` and allowing only you. Set the repository variables
  `PREVIEW_ACCESS_TEAM_DOMAIN` and `PREVIEW_ACCESS_AUD` to it, and the Worker
  checks that app's token on `/api/admin` as it does in production. Without
  them, a preview's admin API refuses everyone.

Closing or merging the pull request deletes the Preview and its database.

The workflow (`.github/workflows/preview.yml`) uses the same secrets and
variables as the deploy. Pull requests from forks are skipped; CI still checks
them.

To do the same by hand (signed in with `npx cf auth login`, settings in `.env`):

```powershell
npm run review-app -- up my-test     # https://my-test.<APP_HOSTNAME>
npm run review-app -- down my-test
```

## Using it

- **Drag a repo onto a group** in the sidebar to move it there from the group
  you're viewing. Hold **Ctrl** (or Alt) to add it without removing it from the
  current group. From *All* or *Ungrouped*, a drag always adds.
- **Drag a repo onto Ungrouped** to remove it from the group you dragged it from.
- **Drag a group** onto another group to nest it, onto the top or bottom edge of
  a group to reorder, or onto the *Groups* heading to make it top-level.
- **Select repos** by clicking rows (Shift-click for a range, Ctrl+A for all),
  then press **M** to move or **A** to also add them, using a searchable list.
  Typing a name that doesn't exist yet offers to create that group.
- **Ctrl+K** jumps to any group. **/** focuses the filter. **Ctrl+Z** undoes.
- Click a group's name, icon or description to edit it in place.
- A repo can be in several groups; the other groups appear as chips on its row.

Every change records how to reverse itself (the `changes` table), so undo works
across reloads and covers deleting a whole group tree.

## Layout

| Path | What |
|---|---|
| `cloudflare.config.ts` | Worker config: entrypoint, D1 binding, domain |
| `.env.example` | Deployment settings, copied to `.env` |
| `migrations/` | D1 schema |
| `seed/seed.sql` | Fake data for local development |
| `scripts/db.mjs` | `db:migrate`, `db:seed`, `db:reset` |
| `src/worker/index.ts` | API (Hono): state, groups, memberships, undo, sync |
| `src/worker/github.ts` | GitHub App auth and repo sync |
| `scripts/setup-github.mjs` | Saves the App ID and key to `.dev.vars` |
| `scripts/review-app.mjs` | Creates and deletes pull request review apps |
| `.github/workflows/preview.yml` | Runs it for each pull request |
| `.github/workflows/ci.yml` | Type-checks and builds every pull request |
| `.github/workflows/deploy.yml` | Deploys production on each push to main |
| `src/client/` | UI (Preact): sidebar tree, repo list, palette |
| `src/shared/types.ts` | Types shared by both |

## Contributing

Issues and pull requests are welcome. Run `npx tsc -b` before opening one; CI
runs the same check and a build. To report a security problem, see
[SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
