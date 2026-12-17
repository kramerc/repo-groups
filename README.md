# repo-groups

GitLab-style nested groups for GitHub repos. A Cloudflare Worker serves the app
and an API, and groups live in D1. You organize everything in the UI: there is
no config file to edit.

Planned home: `repos.kramerc.dev`, behind Cloudflare Access.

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
   - *Homepage URL*: `https://repos.kramerc.dev`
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

## Review apps

Every pull request gets its own copy of the app at
`https://pr-<number>.repos.kramerc.dev`, updated on each push (the workflow
comments the link on the pull request). Each one:

- is a [Worker Preview](https://developers.cloudflare.com/workers/previews/) of
  `repo-groups`, so production is untouched;
- has its own D1 database (`repo-groups-pr-<number>`), migrated and loaded with
  `seed/seed.sql` once, so edits you make while reviewing survive later pushes;
- has no GitHub App credentials, so it never sees your real repos, and no cron;
- sits behind the Cloudflare Access app *Repo groups previews*
  (`*.repos.kramerc.dev`, your email only), and the Worker checks that app's
  token on `/api/admin` as it does in production.

Closing or merging the pull request deletes the Preview and its database.

The workflow (`.github/workflows/preview.yml`) needs two repository secrets:
`CLOUDFLARE_ACCOUNT_ID`, and `CLOUDFLARE_API_TOKEN`: an account API token with
**Workers Scripts: Edit** and **D1: Edit**. Pull requests from forks are skipped.

To do the same by hand (signed in with `npx cf auth login`):

```powershell
npm run review-app -- up my-test     # https://my-test.repos.kramerc.dev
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
| `cloudflare.config.ts` | Worker config: entrypoint and D1 binding |
| `migrations/` | D1 schema |
| `seed/seed.sql` | Fake data for local development |
| `scripts/db.mjs` | `db:migrate`, `db:seed`, `db:reset` |
| `src/worker/index.ts` | API (Hono): state, groups, memberships, undo, sync |
| `src/worker/github.ts` | GitHub App auth and repo sync |
| `scripts/setup-github.mjs` | Saves the App ID and key to `.dev.vars` |
| `scripts/review-app.mjs` | Creates and deletes pull request review apps |
| `.github/workflows/preview.yml` | Runs it for each pull request |
| `src/client/` | UI (Preact): sidebar tree, repo list, palette |
| `src/shared/types.ts` | Types shared by both |

## Next steps

1. **Deploy:** `cf d1 create`, put the real ID in `cloudflare.config.ts`, attach
   `repos.kramerc.dev`, put Cloudflare Access in front, then enable webhooks.
