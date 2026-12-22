# repo-groups

[![CI](https://github.com/kramerc/repo-groups/actions/workflows/ci.yml/badge.svg)](https://github.com/kramerc/repo-groups/actions/workflows/ci.yml)
[![codecov](https://codecov.io/gh/kramerc/repo-groups/graph/badge.svg)](https://codecov.io/gh/kramerc/repo-groups)

GitLab-style nested groups for GitHub repos. A Cloudflare Worker serves the app
and an API, and groups live in D1. You organize everything in the UI: there is
no config file to edit.

It's a self-hosted, single-user app: you deploy your own copy to your
Cloudflare account, point it at your GitHub account, and get a public page of
your repos in groups plus an admin view, behind Cloudflare Access, for
organizing them.

## Run it locally

You need Node 24, the version CI and deploys use. It's pinned with
[Volta](https://volta.sh) in `package.json`, so Volta switches to it
automatically; with another version manager, install the version under `volta`.

```powershell
npm install
npm run db:reset   # create the local database and load fake repos and groups
npm run dev        # http://localhost:5173
```

Everything runs on your machine: the Worker runs in workerd through the
Cloudflare Vite plugin, with a local D1 database in `.cloudflare/state`.

### Worktrees

To work in several git worktrees at once (by hand, or with an agent like
Claude Code, Codex, Cursor, Conductor or T3 Code), run
`npm run worktree:setup` in each new worktree. It copies `.dev.vars` and
`.env` from the main checkout (the list is in `.worktreeinclude`), installs
dependencies and gives the worktree its own local database with the sample
data. Most agents run it for you: Claude Code through the `SessionStart` hook
in `.claude/settings.json`, and Codex, Cursor and Conductor through
`.codex/environments/environment.toml`, `.cursor/worktrees.json` and
`conductor.json`. In T3 Code, add a project script that runs it on worktree
creation. See [AGENTS.md](AGENTS.md#worktrees) for the details.

## Tests

```powershell
npm test               # run the suite once
npm run test:watch     # re-run on changes
npm run test:coverage  # with a coverage report in coverage/
```

The tests run in Node with [Vitest](https://vitest.dev), with no Cloudflare
account or local Worker runtime needed:

- **Worker** (`test/worker/`): the API, sync, webhooks, Access checks and cron,
  against a real SQLite database built from `migrations/` (Node's built-in
  `node:sqlite` stands in for D1; see `test/helpers/d1.ts`). GitHub and
  Cloudflare Access are faked, with RSA keys generated per run.
- **UI** (`test/ui/`): the whole app rendered in happy-dom, its requests sent
  straight into the Worker over the same in-memory database, so a click goes all
  the way to SQL and back.
- **Logic** (`test/client/`, `test/shared/`): the model, visibility rules and helpers.

CI uploads coverage to [Codecov](https://codecov.io/gh/kramerc/repo-groups).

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
   - *Where can this GitHub App be installed?*: **Any account**, so you can
     also install it on organizations. (Only on this account works too, if
     you never want org repos. To change an existing app, use *Make public*
     under its *Advanced* settings.) Anyone with the app's link could then
     install it, so the app only syncs repos from the account that owns it
     on its own. Any other account appears in the admin sidebar until you
     **Include** or **Ignore** it.
2. On the app's page, note the **App ID**, then **Generate a private key**. A
   `.pem` file downloads.
3. **Install App** (left sidebar) on your account, choosing **All repositories**.
   If a sync finds 0 repos, check the installation at
   <https://github.com/settings/installations>: repository access should be
   *All repositories*, and any "new permissions" request must be accepted.

   To include an organization's repos, install the app on the org too: from
   the app's page choose **Install App** and pick the org. If you aren't an
   owner of the org, GitHub sends its owners a request to approve. After
   the next sync, press **Include** next to the org in the admin sidebar.
   The site stays named after your personal account.
4. Store the ID and key for local development (the key is converted to the
   format Workers need and saved to `.dev.vars`, which git ignores):

   ```powershell
   npm run setup:github -- --app-id 123456 --key "$HOME\Downloads\your-app.private-key.pem"
   ```

5. Optionally start from an empty database instead of the sample data:
   `npm run db:empty`. (Otherwise the sample repos disappear after the first
   sync, but the sample groups stay until you delete them.)
6. Restart `npm run dev` and press **Sync now** at the bottom of the sidebar.

The Worker also re-syncs every 15 minutes, which is how new pushes (the
"Updated" times) show up. A repo that disappears from GitHub is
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

You need a Cloudflare account with a domain on it: the app is served on a
hostname in that zone, such as `repos.example.com`, because Cloudflare Access can
only guard `/admin` (and not the public page) on your own domain.

1. **Connect GitHub** as described [above](#connect-github), so `.dev.vars`
   holds the App ID, the converted key and a random webhook secret.
2. **Create the production database** and note its ID:
   `npx cf auth login`, then `npx cf d1 create --name repo-groups`.
3. **Fill in `.env`:** copy `.env.example` to `.env` and set `D1_DATABASE_ID` and
   `APP_HOSTNAME`. These only affect deploys; local development keeps using its
   own database.
4. **Set up Cloudflare Access:** in Zero Trust, add a self-hosted application for
   `<APP_HOSTNAME>/admin` and `<APP_HOSTNAME>/api/admin` that allows only you.
   Note your team domain (e.g. `yourteam.cloudflareaccess.com`) and the
   application's *Application Audience (AUD) tag*.
5. **Write the Worker's secrets** to a file next to `.dev.vars`, say
   `.dev.vars.production` (gitignored): copy `.dev.vars` and set
   `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` to the values from step 4. All five
   secrets must be in it, because a Worker can't be created without them:
   `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET`,
   `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`.
6. **Deploy**, applying the migrations first:

   ```powershell
   npx cf d1 migrations apply <D1_DATABASE_ID> --dir migrations
   npm run deploy -- --secrets-file .dev.vars.production
   ```

   Then delete `.dev.vars.production`; the secrets now live on the Worker. To
   change one later, run `npx cf workers secrets update <NAME>` from the project
   folder.
7. **Optional, for instant updates:** in the GitHub App's settings, turn on the
   webhook with the URL `https://<APP_HOSTNAME>/webhook` and the
   `GITHUB_WEBHOOK_SECRET` from your secrets file, and subscribe to the
   *Repository* event. Without it, the 15-minute sync picks up changes. Pushes
   always wait for that sync: GitHub only sends push events to apps that can
   read code.

If the Access secrets are ever empty, the deployed admin API refuses every
request.

### Deploying from GitHub Actions

After the first deploy, GitHub Actions can take over. In your repository
(Settings → Secrets and variables → Actions), set:

- secrets `CLOUDFLARE_ACCOUNT_ID`, and `CLOUDFLARE_API_TOKEN`: an API token with
  **Account › Workers Scripts › Edit**, **Account › D1 › Edit**, and
  **Zone › Workers Routes › Edit** for your domain's zone (needed to attach the
  custom domain);
- variables `D1_DATABASE_ID` and `APP_HOSTNAME`, and optionally
  `PREVIEW_ACCESS_TEAM_DOMAIN` and `PREVIEW_ACCESS_AUD` (see
  [Review apps](#review-apps)). Repository variables work for everything; the
  deploy also reads variables set on the `production` environment.

Without the two secrets, the deploy and review-app workflows do nothing, so a
fork that doesn't deploy just runs CI. With the secrets but a missing variable,
they fail and say which one to set.

## Deploying

Every push to `main` deploys production (`.github/workflows/deploy.yml`): it
type-checks, applies any new `migrations/` to the production D1 database, then
runs `npm run deploy`. Migrations run before the new code goes live, so each one
must also work with the code that's still deployed (add columns and tables;
drop them in a later change). You can also run it from the Actions tab
(*Deploy → Run workflow*).

The bottom of the sidebar shows the commit the page was built from, on the
public page and in admin. After a deploy, reload and compare it with the latest
commit on `main` to see whether the new version is live. A build with
uncommitted changes adds `-dirty`; the dev server shows no version.

To deploy by hand instead, signed in with `npx cf auth login` and with your
settings in `.env`:

```powershell
npx cf d1 migrations apply <D1_DATABASE_ID> --dir migrations
npm run deploy
```

The Worker's secrets are set once, on the first deploy, and aren't part of later
deploys.

## Review apps

Every pull request gets its own copy of the app at
`https://pr-<number>.<APP_HOSTNAME>`, updated on each push (the workflow
comments the link on the pull request). Each one:

- is a [Worker Preview](https://developers.cloudflare.com/workers/previews/) of
  `repo-groups`, so production is untouched;
- has its own D1 database (`repo-groups-pr-<number>`), migrated and loaded with
  `seed/seed.sql` once, so edits you make while reviewing survive later pushes;
- has no GitHub App credentials, so it never sees your real repos, and no cron;
- has an open public page, like production, while `/admin` and `/api/admin`
  should sit behind their own Cloudflare Access app, covering those two paths on
  `*.<APP_HOSTNAME>` and allowing only you. Set the repository variables
  `PREVIEW_ACCESS_TEAM_DOMAIN` and `PREVIEW_ACCESS_AUD` to it, and the Worker
  checks that app's token on `/api/admin` as it does in production. Without
  them, a preview's admin API refuses everyone.

Closing or merging the pull request deletes the Preview and its database.

The workflow (`.github/workflows/preview.yml`) uses the same secrets and
variables as the deploy, but reads the variables from the repository only, not
from the `production` environment. Pull requests from forks are skipped; CI
still checks them.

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
| `scripts/worktree-setup.mjs` | `worktree:setup`: readies a new git worktree |
| `.github/workflows/preview.yml` | Runs it for each pull request |
| `.github/workflows/ci.yml` | Type-checks, tests and builds every pull request |
| `.github/workflows/deploy.yml` | Deploys production on each push to main |
| `src/client/` | UI (Preact): sidebar tree, repo list, palette |
| `src/shared/types.ts` | Types shared by both |
| `test/` | Tests (Vitest); `test/helpers/` has the D1, GitHub and key fakes |
| `codecov.yml` | Codecov coverage checks for pull requests |

## Contributing

Issues and pull requests are welcome. Run `npm run typecheck` and `npm test`
before opening one (typecheck generates the Worker types, then runs `tsc -b`,
which covers the tests too); CI runs the same checks, uploads coverage to
Codecov and builds. To report a security problem, see
[SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
