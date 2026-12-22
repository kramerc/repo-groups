import type { Context } from 'hono';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Account, ChangeSummary, Group, Membership, Repo, RepoAction, State, SyncStatus } from '../shared/types';
import { publicStatuses } from '../shared/visibility';
import { isAuthorizedAdmin } from './access';
import { githubConfig, syncRepos } from './github';
import { handleWebhook } from './webhook';

type Stmt = [sql: string, params: unknown[]];

interface GroupRow {
  id: number;
  parent_id: number | null;
  slug: string;
  name: string;
  description: string | null;
  icon: string | null;
  position: number;
  public_hidden: number;
}

// Everything here is the admin API, mounted at /api/admin behind the sign-in
// check at the bottom of this file, next to the public API.
const app = new Hono<{ Bindings: Env }>();

const onError = (err: Error, c: Context<{ Bindings: Env }>) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: 'Something went wrong on the server.' }, 500);
};
app.onError(onError);

const fail = (status: 400 | 404 | 409, message: string) => new HTTPException(status, { message });

// ---------------------------------------------------------------- helpers

function slugify(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || 'group';
}

async function uniqueSlug(db: D1Database, parentId: number | null, base: string, exceptId = -1) {
  const { results } = await db
    .prepare('SELECT slug FROM groups WHERE coalesce(parent_id, 0) = coalesce(?, 0) AND id != ?')
    .bind(parentId, exceptId)
    .all<{ slug: string }>();
  const taken = new Set(results.map((r) => r.slug));
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

async function getGroup(db: D1Database, id: number): Promise<GroupRow> {
  const row = await db.prepare('SELECT * FROM groups WHERE id = ?').bind(id).first<GroupRow>();
  if (!row) throw fail(404, 'That group no longer exists.');
  return row;
}

/** IDs of a group and all of its descendants, parents before children. */
async function subtree(db: D1Database, id: number): Promise<(GroupRow & { depth: number })[]> {
  const { results } = await db
    .prepare(
      // Each group has one parent, so the only way back to a group already seen is a
      // corrupt parent loop; the path of visited ids stops it there.
      `WITH RECURSIVE sub(id, depth, path) AS (
         SELECT id, 0, ',' || id || ',' FROM groups WHERE id = ?
         UNION ALL
         SELECT g.id, sub.depth + 1, sub.path || g.id || ',' FROM groups g JOIN sub ON g.parent_id = sub.id
         WHERE instr(sub.path, ',' || g.id || ',') = 0
       )
       SELECT groups.*, sub.depth FROM groups JOIN sub USING (id) ORDER BY sub.depth`,
    )
    .bind(id)
    .all<GroupRow & { depth: number }>();
  return results;
}

const restoreGroup = (g: GroupRow): Stmt => [
  'UPDATE groups SET parent_id = ?, slug = ?, name = ?, description = ?, icon = ?, position = ?, public_hidden = ? WHERE id = ?',
  [g.parent_id, g.slug, g.name, g.description, g.icon, g.position, g.public_hidden, g.id],
];

// Lists are passed as one JSON parameter (D1 allows at most 100 bound parameters).
const insertGroupsJson = (groups: GroupRow[]): Stmt => [
  `INSERT INTO groups (id, parent_id, slug, name, description, icon, position, public_hidden)
   SELECT value ->> '$.id', value ->> '$.parent_id', value ->> '$.slug', value ->> '$.name',
          value ->> '$.description', value ->> '$.icon', value ->> '$.position', value ->> '$.public_hidden'
   FROM json_each(?)`,
  [
    JSON.stringify(
      groups.map(({ id, parent_id, slug, name, description, icon, position, public_hidden }) => ({
        id, parent_id, slug, name, description, icon, position, public_hidden,
      })),
    ),
  ],
];

interface MembershipRow {
  group_id: number;
  repo_node_id: string;
  added_at: string;
}

const insertMembershipsJson = (rows: MembershipRow[]): Stmt => [
  `INSERT OR IGNORE INTO memberships (group_id, repo_node_id, added_at)
   SELECT value ->> '$.group_id', value ->> '$.repo_node_id', value ->> '$.added_at' FROM json_each(?)`,
  [JSON.stringify(rows)],
];

const deleteMembershipsJson = (groupId: number, repoIds: string[]): Stmt => [
  'DELETE FROM memberships WHERE group_id = ? AND repo_node_id IN (SELECT value FROM json_each(?))',
  [groupId, JSON.stringify(repoIds)],
];

/** Apply a change and record how to reverse it, in one transaction. */
async function commit(db: D1Database, label: string, mutations: Stmt[], undo: Stmt[]) {
  const all: Stmt[] = [
    ...mutations,
    ['INSERT INTO changes (at, label, undo) VALUES (?, ?, ?)', [new Date().toISOString(), label, JSON.stringify(undo)]],
  ];
  await db.batch(all.map(([sql, params]) => db.prepare(sql).bind(...params)));
}

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

type JsonObject = Record<string, unknown>;

/** The request's JSON body, which must be an object; its fields are checked where they're used. */
async function readJson(req: { json: () => Promise<unknown> }): Promise<JsonObject> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw fail(400, 'Expected a JSON body.');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw fail(400, 'Expected a JSON object.');
  return body as JsonObject;
}

function idParam(raw: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id)) throw fail(400, 'Bad group id.');
  return id;
}

/** A group id from a JSON body; anything else is a bad request, not a database error. */
function idField(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) throw fail(400, 'Bad group id.');
  return value;
}

/** A group id that may be left out or null, such as the top level as a parent. */
const optionalId = (value: unknown): number | null => (value === undefined || value === null ? null : idField(value));

/** Text that may be left out (undefined) or cleared (null). */
function optionalText(value: unknown, field: string): string | null | undefined {
  if (value === undefined || value === null || typeof value === 'string') return value;
  throw fail(400, `Expected ${field} to be text.`);
}

// ---------------------------------------------------------------- state

app.get('/state', async (c) => c.json(await loadState(c.env)));

/** Everything, including private repos. Only ever sent to the admin view. */
async function loadState(env: Env): Promise<State> {
  const db = env.DB;
  const [repos, groups, memberships, undoable, lastRun, accounts] = await db.batch([
    db.prepare('SELECT * FROM repos WHERE gone_at IS NULL ORDER BY lower(owner), lower(name)'),
    db.prepare('SELECT * FROM groups ORDER BY position'),
    db.prepare('SELECT group_id, repo_node_id FROM memberships'),
    db.prepare('SELECT id, at, label, undone FROM changes WHERE undone = 0 ORDER BY id DESC LIMIT 1'),
    db.prepare('SELECT * FROM sync_runs WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1'),
    db.prepare('SELECT login, type, status FROM accounts ORDER BY lower(login)'),
  ]);

  const run = lastRun.results[0] as Record<string, any> | undefined;
  const sync = syncStatus(githubConfig(env) !== null, run);
  const rows = repos.results as Record<string, any>[];
  const user = (run?.user as string | null | undefined) ?? topOwner(rows.map((r) => r.owner as string));
  const owners = sync.last?.accounts.length ? sync.last.accounts : [...new Set(rows.map((r) => r.owner as string))];
  const state: State = {
    mode: 'admin',
    user,
    owners: user && owners.includes(user) ? [user, ...owners.filter((o) => o !== user)] : owners,
    repos: rows.map(
      (r): Repo => ({
        id: r.node_id,
        owner: r.owner,
        name: r.name,
        fullName: `${r.owner}/${r.name}`,
        private: !!r.private,
        archived: !!r.archived,
        fork: !!r.fork,
        description: r.description,
        language: r.language,
        topics: JSON.parse(r.topics || '[]'),
        stars: r.stars,
        pushedAt: r.pushed_at,
        url: r.html_url,
      }),
    ),
    groups: (groups.results as unknown as GroupRow[]).map(
      (g): Group => ({
        id: g.id,
        parentId: g.parent_id,
        slug: g.slug,
        name: g.name,
        description: g.description,
        icon: g.icon,
        position: g.position,
        hidden: !!g.public_hidden,
      }),
    ),
    memberships: (memberships.results as unknown as MembershipRow[]).map(
      (m): Membership => ({ groupId: m.group_id, repoId: m.repo_node_id }),
    ),
    undoable: toSummary(undoable.results[0] as Record<string, any> | undefined),
    sync,
    accounts: accounts.results as unknown as Account[],
  };
  return state;
}

/**
 * What anyone may see: public repos only, and only groups that contain a public
 * repo and aren't hidden. Filtering happens here, so private data never leaves
 * the Worker on the public path.
 */
async function loadPublicState(env: Env): Promise<State> {
  const s = await loadState(env);
  const repos = s.repos.filter((r) => !r.private);
  const isPublic = new Set(repos.map((r) => r.id));
  const status = publicStatuses(s.groups, s.memberships, (id) => isPublic.has(id));
  const groups = s.groups.filter((g) => status.get(g.id) === 'public').map((g) => ({ ...g, hidden: false }));
  const groupIds = new Set(groups.map((g) => g.id));
  const publicOwners = new Set(repos.map((r) => r.owner));
  return {
    mode: 'public',
    user: s.user,
    // Only accounts with something to show, but always your own profile.
    owners: s.owners.filter((o) => o === s.user || publicOwners.has(o)),
    repos,
    groups,
    memberships: s.memberships.filter((m) => groupIds.has(m.groupId) && isPublic.has(m.repoId)),
    undoable: null,
    accounts: [],
    sync: {
      configured: false,
      last: s.sync.last ? { at: s.sync.last.at, ok: true, repoCount: repos.length, accounts: [], goneCount: 0, error: null } : null,
    },
  };
}

/** The owner of the most repos (the first, on a tie), or null with no repos. */
function topOwner(owners: string[]): string | null {
  const counts = new Map<string, number>();
  for (const o of owners) counts.set(o, (counts.get(o) ?? 0) + 1);
  let top: string | null = null;
  for (const [o, n] of counts) if (top === null || n > counts.get(top)!) top = o;
  return top;
}

function syncStatus(configured: boolean, row: Record<string, any> | undefined): SyncStatus {
  return {
    configured,
    last: row
      ? {
          at: row.finished_at,
          ok: !!row.ok,
          repoCount: row.repo_count,
          accounts: JSON.parse(row.accounts || '[]'),
          goneCount: row.gone_count,
          error: row.error,
        }
      : null,
  };
}

app.post('/sync', async (c) => {
  const cfg = githubConfig(c.env);
  if (!cfg) throw fail(400, 'GitHub isn’t connected yet. Set GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY (see the README).');
  return c.json(await syncRepos(c.env.DB, cfg, 'manual'));
});

// Include or ignore an account the GitHub App is installed on. Included accounts
// are synced from the next sync on; an ignored one's repos are hidden by it.
app.put('/accounts/:login', async (c) => {
  const body = await readJson(c.req);
  if (body.status !== 'included' && body.status !== 'ignored') throw fail(400, 'Expected status to be included or ignored.');
  const { meta } = await c.env.DB
    .prepare('UPDATE accounts SET status = ? WHERE login = ?')
    .bind(body.status, c.req.param('login'))
    .run();
  if (!meta.changes) throw fail(404, 'No such account.');
  return c.json({ ok: true });
});

function toSummary(row: Record<string, any> | undefined): ChangeSummary | null {
  return row ? { id: row.id, at: row.at, label: row.label, undone: !!row.undone } : null;
}

app.get('/changes', async (c) => {
  const { results } = await c.env.DB
    .prepare('SELECT id, at, label, undone FROM changes ORDER BY id DESC LIMIT 50')
    .all();
  return c.json(results.map((r) => toSummary(r)));
});

// ---------------------------------------------------------------- groups

app.post('/groups', async (c) => {
  const db = c.env.DB;
  const body = await readJson(c.req);
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) throw fail(400, 'A group needs a name.');
  const parentId = optionalId(body.parentId);
  if (parentId !== null) await getGroup(db, parentId);

  const slug = await uniqueSlug(db, parentId, slugify(name));
  const [{ next }, { pos }] = await Promise.all([
    db.prepare('SELECT coalesce(max(id), 0) + 1 AS next FROM groups').first<{ next: number }>().then((r) => r!),
    db
      .prepare('SELECT coalesce(max(position), 0) + 1 AS pos FROM groups WHERE coalesce(parent_id, 0) = coalesce(?, 0)')
      .bind(parentId)
      .first<{ pos: number }>()
      .then((r) => r!),
  ]);

  const group: GroupRow = { id: next, parent_id: parentId, slug, name, description: null, icon: null, position: pos, public_hidden: 0 };
  await commit(db, `Create group “${name}”`, [insertGroupsJson([group])], [['DELETE FROM groups WHERE id = ?', [group.id]]]);
  return c.json({ id: group.id }, 201);
});

app.patch('/groups/:id', async (c) => {
  const db = c.env.DB;
  const id = idParam(c.req.param('id'));
  const old = await getGroup(db, id);
  const body = await readJson(c.req);
  const description = optionalText(body.description, 'description');
  const icon = optionalText(body.icon, 'icon');
  if (body.hidden !== undefined && typeof body.hidden !== 'boolean') throw fail(400, 'Expected hidden to be true or false.');

  const next: GroupRow = { ...old };
  if (body.name !== undefined) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) throw fail(400, 'A group needs a name.');
    next.name = name;
    if (name !== old.name) next.slug = await uniqueSlug(db, old.parent_id, slugify(name), id);
  }
  if (description !== undefined) next.description = description?.trim() || null;
  if (icon !== undefined) next.icon = icon?.trim() || null;
  if (body.hidden !== undefined) next.public_hidden = body.hidden ? 1 : 0;

  const label =
    next.name !== old.name
      ? `Rename “${old.name}” to “${next.name}”`
      : next.public_hidden !== old.public_hidden
        ? `${next.public_hidden ? 'Hide' : 'Show'} “${old.name}” on the public page`
        : `Edit “${old.name}”`;
  await commit(db, label, [restoreGroup(next)], [restoreGroup(old)]);
  return c.json({ ok: true });
});

app.post('/groups/:id/move', async (c) => {
  const db = c.env.DB;
  const id = idParam(c.req.param('id'));
  const old = await getGroup(db, id);
  const body = await readJson(c.req);
  const parentId = optionalId(body.parentId);
  const beforeId = optionalId(body.beforeId);

  let parent: GroupRow | null = null;
  if (parentId !== null) {
    if ((await subtree(db, id)).some((g) => g.id === parentId)) {
      throw fail(400, 'A group can’t go inside itself or one of its own subgroups.');
    }
    parent = await getGroup(db, parentId);
  }

  const { results: siblings } = await db
    .prepare('SELECT id, position FROM groups WHERE coalesce(parent_id, 0) = coalesce(?, 0) AND id != ? ORDER BY position')
    .bind(parentId, id)
    .all<{ id: number; position: number }>();

  // Positions are fractional, so going between two siblings halves the gap. After
  // about 50 moves into the same spot the halves run out of precision; then the
  // siblings are renumbered 1, 2, 3… in their current order, as part of the move.
  let position: number;
  const renumber: { id: number; pos: number }[] = [];
  const unrenumber: Stmt[] = [];
  if (beforeId !== null) {
    const idx = siblings.findIndex((s) => s.id === beforeId);
    if (idx < 0) throw fail(400, 'Can’t place the group there.');
    const prev = siblings[idx - 1];
    const before = siblings[idx];
    position = prev ? (prev.position + before.position) / 2 : before.position - 1;
    if (prev && !(prev.position < position && position < before.position)) {
      siblings.forEach((s, i) => {
        const pos = i < idx ? i + 1 : i + 2;
        if (pos === s.position) return;
        renumber.push({ id: s.id, pos });
        unrenumber.push(['UPDATE groups SET position = ? WHERE id = ?', [s.position, s.id]]);
      });
      position = idx + 1;
    }
  } else {
    position = siblings.length ? siblings[siblings.length - 1].position + 1 : 1;
  }

  const slug = parentId === old.parent_id ? old.slug : await uniqueSlug(db, parentId, old.slug, id);

  const label =
    parentId === old.parent_id
      ? `Reorder “${old.name}”`
      : `Move “${old.name}” into ${parent ? `“${parent.name}”` : 'the top level'}`;

  // The check above can be overtaken by another move (two tabs dragging A into B
  // and B into A). So the move itself refuses a new parent inside the group, in the
  // same transaction, and the renumbering and the change record only happen if the
  // move went through.
  const moved = `EXISTS (SELECT 1 FROM groups WHERE id = ?4 AND parent_id IS ?1 AND slug = ?2 AND position = ?3)`;
  const results = await db.batch([
    db
      .prepare(
        `UPDATE groups SET parent_id = ?1, slug = ?2, position = ?3
         WHERE id = ?4 AND (?1 IS NULL OR ?1 NOT IN (
           WITH RECURSIVE sub(id) AS (SELECT ?4 UNION SELECT g.id FROM groups g JOIN sub ON g.parent_id = sub.id)
           SELECT id FROM sub
         ))`,
      )
      .bind(parentId, slug, position, id),
    ...renumber.map((s) =>
      db
        .prepare(`UPDATE groups SET position = ?5 WHERE id = ?6 AND ${moved}`)
        .bind(parentId, slug, position, id, s.pos, s.id),
    ),
    db
      .prepare(`INSERT INTO changes (at, label, undo) SELECT ?5, ?6, ?7 WHERE ${moved}`)
      .bind(parentId, slug, position, id, new Date().toISOString(), label, JSON.stringify([...unrenumber, restoreGroup(old)])),
  ]);
  if (!results[0].meta.changes) {
    await getGroup(db, id); // 404 if it was deleted in the meantime
    throw fail(409, 'A group can’t go inside itself or one of its own subgroups.');
  }
  return c.json({ ok: true });
});

app.delete('/groups/:id', async (c) => {
  const db = c.env.DB;
  const id = idParam(c.req.param('id'));
  const groups = await subtree(db, id);
  if (!groups.length) throw fail(404, 'That group no longer exists.');
  const ids = JSON.stringify(groups.map((g) => g.id));

  const { results: memberships } = await db
    .prepare('SELECT group_id, repo_node_id, added_at FROM memberships WHERE group_id IN (SELECT value FROM json_each(?))')
    .bind(ids)
    .all<MembershipRow>();

  const sub = groups.length - 1;
  const label = `Delete “${groups[0].name}”${sub ? ` and ${plural(sub, 'subgroup')}` : ''}`;
  await commit(
    db,
    label,
    [
      ['DELETE FROM memberships WHERE group_id IN (SELECT value FROM json_each(?))', [ids]],
      ['DELETE FROM groups WHERE id = ?', [id]],
    ],
    [insertGroupsJson(groups), insertMembershipsJson(memberships)],
  );
  return c.json({ ok: true });
});

// ---------------------------------------------------------------- repos in groups

app.post('/memberships', async (c) => {
  const db = c.env.DB;
  const body = (await readJson(c.req)) as unknown as RepoAction;
  const repoIds = [...new Set(Array.isArray(body.repoIds) ? body.repoIds.filter((r) => typeof r === 'string') : [])];
  if (!repoIds.length) throw fail(400, 'No repos given.');
  if (repoIds.length > 2000) throw fail(400, 'Too many repos at once.');

  // Only repos we actually know about.
  const { results: known } = await db
    .prepare('SELECT node_id FROM repos WHERE node_id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(repoIds))
    .all<{ node_id: string }>();
  const ids = known.map((k) => k.node_id);
  if (!ids.length) throw fail(400, 'None of those repos exist.');

  const inGroup = async (groupId: number) => {
    const { results } = await db
      .prepare('SELECT group_id, repo_node_id, added_at FROM memberships WHERE group_id = ? AND repo_node_id IN (SELECT value FROM json_each(?))')
      .bind(groupId, JSON.stringify(ids))
      .all<MembershipRow>();
    return results;
  };

  const now = new Date().toISOString();
  const mutations: Stmt[] = [];
  const undo: Stmt[] = [];
  let label: string;
  // Labels count only the repos that change, as the toast and undo history show them.
  let count: number;

  if (body.action === 'add' || body.action === 'move') {
    const target = await getGroup(db, idField(body.groupId));
    if (body.action === 'move' && body.fromGroupId === body.groupId) throw fail(400, 'Those repos are already there.');
    const already = new Set((await inGroup(target.id)).map((m) => m.repo_node_id));
    const toAdd = ids.filter((r) => !already.has(r));
    if (toAdd.length) {
      mutations.push(insertMembershipsJson(toAdd.map((r) => ({ group_id: target.id, repo_node_id: r, added_at: now }))));
      undo.push(deleteMembershipsJson(target.id, toAdd));
    }
    if (body.action === 'move') {
      const source = await getGroup(db, idField(body.fromGroupId));
      const present = await inGroup(source.id);
      if (present.length) {
        mutations.push(deleteMembershipsJson(source.id, present.map((m) => m.repo_node_id)));
        undo.push(insertMembershipsJson(present));
      }
      // Moved: added to the target, taken out of the source, or both.
      count = new Set([...toAdd, ...present.map((m) => m.repo_node_id)]).size;
      label = `Move ${plural(count, 'repo')} from “${source.name}” to “${target.name}”`;
    } else {
      count = toAdd.length;
      label = `Add ${plural(count, 'repo')} to “${target.name}”`;
    }
  } else if (body.action === 'remove') {
    const source = await getGroup(db, idField(body.fromGroupId));
    const present = await inGroup(source.id);
    if (present.length) {
      mutations.push(deleteMembershipsJson(source.id, present.map((m) => m.repo_node_id)));
      undo.push(insertMembershipsJson(present));
    }
    count = present.length;
    label = `Remove ${plural(count, 'repo')} from “${source.name}”`;
  } else {
    throw fail(400, 'Unknown action.');
  }

  if (!mutations.length) return c.json({ ok: true, changed: false, count: 0 });
  await commit(db, label, mutations, undo);
  return c.json({ ok: true, changed: true, count });
});

// ---------------------------------------------------------------- undo

app.post('/undo', async (c) => {
  const db = c.env.DB;
  const change = await db
    .prepare('SELECT id, label, undo FROM changes WHERE undone = 0 ORDER BY id DESC LIMIT 1')
    .first<{ id: number; label: string; undo: string }>();
  if (!change) throw fail(409, 'Nothing to undo.');
  const stmts = JSON.parse(change.undo) as Stmt[];
  await db.batch([
    ...stmts.map(([sql, params]) => db.prepare(sql).bind(...params)),
    db.prepare('UPDATE changes SET undone = 1 WHERE id = ?').bind(change.id),
  ]);
  return c.json({ label: change.label });
});

// ---------------------------------------------------------------- routing

const root = new Hono<{ Bindings: Env }>();
root.onError(onError);

const isPreview = (env: Env) => (env as unknown as Record<string, string | undefined>).IS_PREVIEW === 'true';

// Pull request previews: keep them out of search results. They run the Worker
// before assets (see cloudflare.config.ts), so this covers the pages too.
root.use('*', async (c, next) => {
  await next();
  if (isPreview(c.env)) {
    c.res = new Response(c.res.body, c.res);
    c.res.headers.set('x-robots-tag', 'noindex, nofollow');
  }
});

// Anyone: the public page's data. Cached briefly at the edge and in browsers.
root.get('/api/public/state', async (c) => {
  const cache = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  const key = new Request(new URL('/api/public/state', c.req.url).toString());
  const hit = await cache?.match(key);
  if (hit) return hit;
  const res = c.json(await loadPublicState(c.env), 200, { 'cache-control': 'public, max-age=60' });
  if (cache) c.executionCtx.waitUntil(cache.put(key, res.clone()));
  return res;
});

// GitHub: webhook deliveries, checked by signature (see webhook.ts).
root.post('/webhook', async (c) => {
  const secret = (c.env as unknown as Record<string, string | undefined>).GITHUB_WEBHOOK_SECRET;
  const outcome = await handleWebhook(c.req.raw, secret);
  if (outcome.status === 200 && outcome.sync) {
    const cfg = githubConfig(c.env);
    if (cfg) {
      c.executionCtx.waitUntil(
        syncRepos(c.env.DB, cfg, 'webhook').then(async (r) => {
          if (!r.ok) console.error('Webhook sync failed:', r.error);
          const cache = (globalThis as { caches?: { default?: Cache } }).caches?.default;
          await cache?.delete(new URL('/api/public/state', c.req.url).toString());
        }),
      );
    }
  }
  return c.json({ message: outcome.message }, outcome.status);
});

// You only: everything else. Cloudflare Access guards /admin and /api/admin,
// and the Worker checks Access's signed token as well (see access.ts).
root.use('/api/admin/*', async (c, next) => {
  if (!(await isAuthorizedAdmin(c.req.raw, c.env))) {
    return c.json({ error: 'Sign-in required.' }, 401);
  }
  await next();
  // Any change (or sync) makes the cached public page stale.
  if (c.req.method !== 'GET') {
    const cache = (globalThis as { caches?: { default?: Cache } }).caches?.default;
    c.executionCtx.waitUntil(cache?.delete(new URL('/api/public/state', c.req.url).toString()) ?? Promise.resolve());
  }
});
root.route('/api/admin', app);

// Previews only: requests that aren't for the API go on to the built UI, which
// production serves without running the Worker.
root.all('*', async (c) => {
  if (isPreview(c.env) && !c.req.path.startsWith('/api/')) return c.env.ASSETS.fetch(c.req.raw);
  return c.json({ error: 'Not found.' }, 404);
});

export default {
  fetch: root.fetch,
  async scheduled(_controller, env, ctx) {
    const cfg = githubConfig(env);
    if (!cfg) return;
    ctx.waitUntil(
      syncRepos(env.DB, cfg, 'cron').then((r) => {
        if (!r.ok) console.error('Scheduled sync failed:', r.error);
      }),
    );
  },
} satisfies ExportedHandler<Env>;
