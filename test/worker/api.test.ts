import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { State } from '../../src/shared/types';
import { createDb, type TestD1 } from '../helpers/d1';
import { testWorker } from '../helpers/worker';

let db: TestD1;
let w: ReturnType<typeof testWorker>;

beforeEach(() => {
  db = createDb({ seed: true });
  w = testWorker(db);
});

const state = async (): Promise<State> => (await w.admin.get('/state')).data;
const groupRow = (id: number) => db.query<Record<string, unknown>>('SELECT * FROM groups WHERE id = ?', id)[0];
const membersOf = (id: number) =>
  db.query<{ r: string }>('SELECT repo_node_id AS r FROM memberships WHERE group_id = ? ORDER BY r', id).map((m) => m.r);
const undo = () => w.admin.post('/undo');

describe('GET /api/admin/state', () => {
  it('returns every repo, group and membership', async () => {
    const s = await state();
    expect(s.mode).toBe('admin');
    expect(s.repos).toHaveLength(32);
    expect(s.groups).toHaveLength(9);
    expect(s.memberships).toHaveLength(19);
    expect(s.owners.sort()).toEqual(['acme-corp', 'demo-user', 'globex', 'oss-collective', 'work-org']);
    expect(s.undoable).toBeNull();
    expect(s.sync).toEqual({ configured: false, last: null });
    expect(s.repos.find((r) => r.id === 'R_demo_02')).toEqual({
      id: 'R_demo_02',
      owner: 'demo-user',
      name: 'homelab-ansible',
      fullName: 'demo-user/homelab-ansible',
      private: true,
      archived: false,
      fork: false,
      description: 'Playbooks for the home servers',
      language: 'YAML',
      topics: ['homelab', 'ansible'],
      stars: 0,
      pushedAt: '2026-12-10T09:12:00Z',
      url: 'https://github.com/demo-user/homelab-ansible',
    });
    expect(s.groups.find((g) => g.id === 6)).toEqual({
      id: 6,
      parentId: null,
      slug: 'personal',
      name: 'Personal',
      description: null,
      icon: '🏠',
      position: 2,
      hidden: false,
    });
  });

  it('reads empty JSON columns as empty lists', async () => {
    db.exec(`UPDATE repos SET topics = '' WHERE node_id = 'R_demo_01'`);
    db.exec(`INSERT INTO sync_runs (started_at, finished_at, trigger, ok, accounts) VALUES ('2026-12-01', '2026-12-01T00:01', 'cron', 1, '')`);
    const s = await state();
    expect(s.repos.find((r) => r.id === 'R_demo_01')?.topics).toEqual([]);
    expect(s.sync.last?.accounts).toEqual([]);
    // With no accounts from the last sync, the owners come from the repos.
    expect(s.owners).toContain('demo-user');
  });

  it('leaves out repos that are gone from GitHub', async () => {
    db.exec("UPDATE repos SET gone_at = '2026-12-01' WHERE node_id = 'R_demo_01'");
    expect((await state()).repos.some((r) => r.id === 'R_demo_01')).toBe(false);
  });

  it('reports the last sync and uses its accounts as owners', async () => {
    db.exec(`INSERT INTO sync_runs (started_at, finished_at, trigger, ok, repo_count, accounts, gone_count, error)
             VALUES ('2026-12-01', '2026-12-01T00:01', 'cron', 1, 32, '["demo-user"]', 2, NULL),
                    ('2026-12-02', NULL, 'manual', 0, 0, '[]', 0, NULL)`);
    const s = (await testWorker(db, { GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: 'k' }).admin.get('/state')).data as State;
    expect(s.sync).toEqual({
      configured: true,
      last: { at: '2026-12-01T00:01', ok: true, repoCount: 32, accounts: ['demo-user'], goneCount: 2, error: null },
    });
    expect(s.owners).toEqual(['demo-user']);
  });

  it('names the site after the synced personal account and lists it first', async () => {
    db.exec(`INSERT INTO sync_runs (started_at, finished_at, trigger, ok, accounts, user)
             VALUES ('2026-12-01', '2026-12-01T00:01', 'cron', 1, '["acme-corp","work-org","oss-collective"]', 'oss-collective')`);
    const s = await state();
    expect(s.user).toBe('oss-collective');
    expect(s.owners).toEqual(['oss-collective', 'acme-corp', 'work-org']);
  });

  it('before a sync, names the site after the owner of the most repos', async () => {
    const s = await state();
    expect(s.user).toBe('demo-user');
    expect(s.owners[0]).toBe('demo-user');
    db.exec('DELETE FROM repos');
    expect((await state()).user).toBeNull();
  });
});

describe('PUT /api/admin/accounts/:login', () => {
  const put = (login: string, body: unknown) => w.request('PUT', `/api/admin/accounts/${login}`, body);

  it('includes or ignores an account the app is installed on', async () => {
    db.exec(`INSERT INTO accounts (login, type, seen_at) VALUES ('acme-corp', 'Organization', '2026-12-01')`);
    expect((await state()).accounts).toEqual([{ login: 'acme-corp', type: 'Organization', status: 'pending' }]);
    expect(await put('acme-corp', { status: 'included' })).toMatchObject({ status: 200, data: { ok: true } });
    expect((await state()).accounts[0].status).toBe('included');
    await put('acme-corp', { status: 'ignored' });
    expect((await state()).accounts[0].status).toBe('ignored');
  });

  it('refuses other statuses and unknown accounts', async () => {
    db.exec(`INSERT INTO accounts (login, seen_at) VALUES ('acme-corp', '2026-12-01')`);
    expect(await put('acme-corp', { status: 'pending' })).toMatchObject({ status: 400 });
    expect(await put('nobody', { status: 'included' })).toMatchObject({ status: 404, data: { error: 'No such account.' } });
  });

  it('is not on the public API, and the public state never lists accounts', async () => {
    db.exec(`INSERT INTO accounts (login, seen_at) VALUES ('acme-corp', '2026-12-01')`);
    expect((await w.request('PUT', '/api/public/accounts/acme-corp', { status: 'included' })).status).toBe(404);
    expect(((await w.request('GET', '/api/public/state')).data as State).accounts).toEqual([]);
  });
});

describe('GET /api/public/state', () => {
  it('shows only public repos and the groups that contain them', async () => {
    const res = await w.request('GET', '/api/public/state');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=60');
    const s = res.data as State;
    expect(s.mode).toBe('public');
    expect(s.repos.every((r) => !r.private)).toBe(true);
    expect(s.repos).toHaveLength(15);
    // Work has only private repos; Homelab too. Personal shows through Websites.
    expect(s.groups.map((g) => g.slug).sort()).toEqual(['open-source', 'personal', 'websites']);
    expect(s.memberships.every((m) => s.repos.some((r) => r.id === m.repoId))).toBe(true);
    expect(s.undoable).toBeNull();
    expect(s.sync).toEqual({ configured: false, last: null });
    // Only accounts with public repos, your own first.
    expect(s.user).toBe('demo-user');
    expect(s.owners).toEqual(['demo-user', 'oss-collective']);
  });

  it('always lists your own account, even with no public repos', async () => {
    db.exec(`UPDATE repos SET private = 1 WHERE owner = 'demo-user'`);
    const s = (await w.request('GET', '/api/public/state')).data as State;
    expect(s.owners).toEqual(['demo-user', 'oss-collective']);
  });

  it('leaves out hidden groups and never reveals the hidden flag', async () => {
    db.exec('UPDATE groups SET public_hidden = 1 WHERE id = 9');
    const s = (await w.request('GET', '/api/public/state')).data as State;
    expect(s.groups.map((g) => g.id).sort()).toEqual([6, 8]);
    expect(s.groups.every((g) => g.hidden === false)).toBe(true);
  });

  it('shares only the time of the last sync', async () => {
    db.exec(`INSERT INTO sync_runs (started_at, finished_at, trigger, ok, repo_count, accounts, gone_count, error)
             VALUES ('2026-12-01', '2026-12-01T00:01', 'cron', 0, 32, '["secret-org"]', 2, 'secret-org: boom')`);
    const s = (await w.request('GET', '/api/public/state')).data as State;
    expect(s.sync.last).toEqual({ at: '2026-12-01T00:01', ok: true, repoCount: 15, accounts: [], goneCount: 0, error: null });
  });

  it('serves from and fills the edge cache', async () => {
    const store = new Map<string, Response>();
    const cache = {
      match: vi.fn(async (req: Request) => store.get(req.url)?.clone()),
      put: vi.fn(async (req: Request, res: Response) => void store.set(req.url, res)),
      delete: vi.fn(async (url: string) => store.delete(url)),
    };
    vi.stubGlobal('caches', { default: cache });

    await w.request('GET', '/api/public/state?x=1');
    await w.settle();
    expect(cache.put).toHaveBeenCalledOnce();
    expect([...store.keys()]).toEqual(['http://localhost/api/public/state']);

    db.exec('DELETE FROM memberships');
    const cached = (await w.request('GET', '/api/public/state')).data as State;
    expect(cached.groups.length).toBeGreaterThan(0);

    // Any admin change clears it; reads don't.
    await w.admin.get('/state');
    await w.settle();
    expect(cache.delete).not.toHaveBeenCalled();
    await w.admin.post('/groups', { name: 'New' });
    await w.settle();
    expect(cache.delete).toHaveBeenCalledWith('http://localhost/api/public/state');
    expect(((await w.request('GET', '/api/public/state')).data as State).groups).toEqual([]);
  });
});

describe('admin sign-in', () => {
  it('refuses admin requests from elsewhere when Access isn’t configured', async () => {
    const res = await w.request('GET', '/api/admin/state', undefined, { origin: 'https://repos.example.com' });
    expect(res).toMatchObject({ status: 401, data: { error: 'Sign-in required.' } });
  });

  it('refuses requests without a valid Access token once configured', async () => {
    const res = await testWorker(db, { ACCESS_TEAM_DOMAIN: 'team.cloudflareaccess.com', ACCESS_AUD: 'aud' }).request(
      'POST',
      '/api/admin/undo',
    );
    expect(res.status).toBe(401);
    expect(db.query('SELECT * FROM changes')).toEqual([]);
  });

  it('keeps the public API open', async () => {
    const res = await w.request('GET', '/api/public/state', undefined, { origin: 'https://repos.example.com' });
    expect(res.status).toBe(200);
  });
});

describe('POST /api/admin/groups', () => {
  it('creates a top-level group at the end', async () => {
    const res = await w.admin.post('/groups', { name: '  Side Projects! ' });
    expect(res).toEqual(expect.objectContaining({ status: 201, data: { id: 10 } }));
    expect(groupRow(10)).toMatchObject({ parent_id: null, slug: 'side-projects', name: 'Side Projects!', position: 4, public_hidden: 0 });
    expect((await state()).undoable).toMatchObject({ label: 'Create group “Side Projects!”', undone: false });
  });

  it('creates a subgroup with a slug unique among its siblings', async () => {
    await w.admin.post('/groups', { name: 'Homelab', parentId: 6 });
    await w.admin.post('/groups', { name: 'homelab', parentId: 6 });
    await w.admin.post('/groups', { name: 'Homelab', parentId: 1 });
    expect([groupRow(10).slug, groupRow(11).slug, groupRow(12).slug]).toEqual(['homelab-2', 'homelab-3', 'homelab']);
    expect(groupRow(10).position).toBe(3);
  });

  it('makes slugs from accents and symbols', async () => {
    await w.admin.post('/groups', { name: 'Café Crème' });
    await w.admin.post('/groups', { name: '🔥🔥' });
    expect(groupRow(10).slug).toBe('cafe-creme');
    expect(groupRow(11).slug).toBe('group');
  });

  it('is undone by deleting the group', async () => {
    await w.admin.post('/groups', { name: 'Temp' });
    expect((await undo()).data).toEqual({ label: 'Create group “Temp”' });
    expect(groupRow(10)).toBeUndefined();
  });

  it.each([
    [{ name: '   ' }, 400, 'A group needs a name.'],
    [{}, 400, 'A group needs a name.'],
    [{ name: 'X', parentId: 999 }, 404, 'That group no longer exists.'],
    ['not json', 400, 'Expected a JSON body.'],
    ['null', 400, 'Expected a JSON object.'],
    ['[]', 400, 'Expected a JSON object.'],
    [{ name: 5 }, 400, 'A group needs a name.'],
    [{ name: 'X', parentId: '1' }, 400, 'Bad group id.'],
  ])('rejects %j', async (body, status, error) => {
    expect(await w.admin.post('/groups', body)).toMatchObject({ status, data: { error } });
  });
});

describe('PATCH /api/admin/groups/:id', () => {
  it('renames a group, updating its slug', async () => {
    await w.admin.patch('/groups/7', { name: 'Home Lab' });
    expect(groupRow(7)).toMatchObject({ name: 'Home Lab', slug: 'home-lab' });
    expect((await undo()).data.label).toBe('Rename “Homelab” to “Home Lab”');
    expect(groupRow(7)).toMatchObject({ name: 'Homelab', slug: 'homelab' });
  });

  it('keeps the slug when the name doesn’t change, and avoids sibling slugs', async () => {
    await w.admin.patch('/groups/7', { name: 'Homelab', description: '  new  ' });
    expect(groupRow(7)).toMatchObject({ slug: 'homelab', description: 'new' });
    await w.admin.patch('/groups/7', { name: 'Websites' });
    expect(groupRow(7).slug).toBe('websites-2');
  });

  it('edits the description and icon, clearing blanks', async () => {
    await w.admin.patch('/groups/6', { description: '  ', icon: null });
    expect(groupRow(6)).toMatchObject({ description: null, icon: null });
    await w.admin.patch('/groups/6', { icon: '⭐' });
    expect(groupRow(6).icon).toBe('⭐');
    expect((await state()).undoable?.label).toBe('Edit “Personal”');
  });

  it('hides and shows a group on the public page', async () => {
    await w.admin.patch('/groups/9', { hidden: true });
    expect(groupRow(9).public_hidden).toBe(1);
    expect((await state()).undoable?.label).toBe('Hide “Open source” on the public page');
    await w.admin.patch('/groups/9', { hidden: false });
    expect((await state()).undoable?.label).toBe('Show “Open source” on the public page');
  });

  it.each([
    ['/groups/7', { name: ' ' }, 400, 'A group needs a name.'],
    ['/groups/999', { name: 'X' }, 404, 'That group no longer exists.'],
    ['/groups/abc', { name: 'X' }, 400, 'Bad group id.'],
    ['/groups/7', { name: 5 }, 400, 'A group needs a name.'],
    ['/groups/7', { description: 5 }, 400, 'Expected description to be text.'],
    ['/groups/7', { icon: ['⭐'] }, 400, 'Expected icon to be text.'],
    ['/groups/7', { hidden: 'yes' }, 400, 'Expected hidden to be true or false.'],
  ])('rejects %s %j', async (path, body, status, error) => {
    expect(await w.admin.patch(path, body)).toMatchObject({ status, data: { error } });
  });
});

describe('POST /api/admin/groups/:id/move', () => {
  it('moves a group to the end of the top level', async () => {
    await w.admin.post('/groups/7/move', { parentId: null });
    expect(groupRow(7)).toMatchObject({ parent_id: null, position: 4, slug: 'homelab' });
    expect((await undo()).data.label).toBe('Move “Homelab” into the top level');
    expect(groupRow(7)).toMatchObject({ parent_id: 6, position: 1 });
  });

  it('moves a group into another, renaming its slug if taken there', async () => {
    await w.admin.post('/groups', { name: 'Homelab', parentId: 9 });
    await w.admin.post('/groups/7/move', { parentId: 9 });
    expect(groupRow(7)).toMatchObject({ parent_id: 9, slug: 'homelab-2', position: 2 });
    expect((await state()).undoable?.label).toBe('Move “Homelab” into “Open source”');
  });

  it('moves into an empty group at position 1', async () => {
    await w.admin.post('/groups/8/move', { parentId: 7 });
    expect(groupRow(8)).toMatchObject({ parent_id: 7, position: 1 });
  });

  it('reorders before a sibling', async () => {
    // Top level: Work (1), Personal (2), Open source (3).
    await w.admin.post('/groups/9/move', { parentId: null, beforeId: 6 });
    expect(groupRow(9).position).toBe(1.5);
    await w.admin.post('/groups/9/move', { parentId: null, beforeId: 1 });
    expect(groupRow(9).position).toBe(0);
    expect((await state()).undoable?.label).toBe('Reorder “Open source”');
  });

  it.each([
    [1, { parentId: 1 }, 'A group can’t go inside itself or one of its own subgroups.'],
    [1, { parentId: 3 }, 'A group can’t go inside itself or one of its own subgroups.'],
    [9, { parentId: null, beforeId: 7 }, 'Can’t place the group there.'],
    // SQLite would read "3" as 3, which the loop check above would miss.
    [1, { parentId: '3' }, 'Bad group id.'],
    [9, { parentId: null, beforeId: '6' }, 'Bad group id.'],
  ])('refuses to move %i with %j', async (id, body, error) => {
    expect(await w.admin.post(`/groups/${id}/move`, body)).toMatchObject({ status: 400, data: { error } });
  });

  it('refuses a missing target', async () => {
    expect((await w.admin.post('/groups/7/move', { parentId: 999 })).status).toBe(404);
    expect((await w.admin.post('/groups/999/move', {})).status).toBe(404);
  });

  /** Runs `sql` just before the Worker's next batch, as a request from another tab would. */
  function meanwhile(sql: string) {
    const batch = db.batch.bind(db);
    vi.spyOn(db, 'batch').mockImplementationOnce(async (stmts) => {
      db.exec(sql);
      return batch(stmts);
    });
  }

  it('refuses a move that another move has turned into a loop', async () => {
    // Another tab moves Open source into Homelab between this move's check and its save.
    meanwhile('UPDATE groups SET parent_id = 7 WHERE id = 9');
    const res = await w.admin.post('/groups/7/move', { parentId: 9 });
    expect(res).toMatchObject({ status: 409, data: { error: 'A group can’t go inside itself or one of its own subgroups.' } });
    expect(groupRow(7).parent_id).toBe(6);
    expect(db.query('SELECT * FROM changes')).toEqual([]);
  });

  it('404s when the group is deleted before the move saves', async () => {
    meanwhile('DELETE FROM groups WHERE id = 7');
    expect(await w.admin.post('/groups/7/move', { parentId: 9 })).toMatchObject({ status: 404 });
    expect(db.query('SELECT * FROM changes')).toEqual([]);
  });

  it('leaves the siblings alone when a renumbering move is refused', async () => {
    db.exec(`UPDATE groups SET position = 1 WHERE id = 1; UPDATE groups SET position = ${1 + Number.EPSILON} WHERE id = 6`);
    const before = db.query('SELECT id, position FROM groups ORDER BY id');
    meanwhile('DELETE FROM groups WHERE id = 9');
    expect(await w.admin.post('/groups/9/move', { parentId: null, beforeId: 6 })).toMatchObject({ status: 404 });
    expect(db.query('SELECT id, position FROM groups ORDER BY id')).toEqual(before.filter((g) => g.id !== 9));
    expect(db.query('SELECT * FROM changes')).toEqual([]);
  });

  it('renumbers siblings when their positions run out of precision', async () => {
    // Work and Personal are as close as two numbers can be: nothing fits between.
    db.exec(`UPDATE groups SET position = 1 WHERE id = 1; UPDATE groups SET position = ${1 + Number.EPSILON} WHERE id = 6`);
    await w.admin.post('/groups/9/move', { parentId: null, beforeId: 6 });
    const order = () => db.query<{ id: number; position: number }>('SELECT id, position FROM groups WHERE parent_id IS NULL ORDER BY position');
    expect(order()).toEqual([
      { id: 1, position: 1 },
      { id: 9, position: 2 },
      { id: 6, position: 3 },
    ]);
    await undo();
    expect(order()).toEqual([
      { id: 1, position: 1 },
      { id: 6, position: 1 + Number.EPSILON },
      { id: 9, position: 3 },
    ]);
  });
});

describe('DELETE /api/admin/groups/:id', () => {
  it('deletes a group with its subgroups and memberships, and undo restores them', async () => {
    const before = db.query('SELECT * FROM groups ORDER BY id');
    const beforeMembers = db.query('SELECT * FROM memberships ORDER BY group_id, repo_node_id');

    const res = await w.admin.delete('/groups/1');
    expect(res).toMatchObject({ status: 200, data: { ok: true } });
    expect(db.query('SELECT id FROM groups ORDER BY id')).toEqual([{ id: 6 }, { id: 7 }, { id: 8 }, { id: 9 }]);
    expect(membersOf(3)).toEqual([]);

    expect((await undo()).data.label).toBe('Delete “Work” and 4 subgroups');
    expect(db.query('SELECT * FROM groups ORDER BY id')).toEqual(before);
    expect(db.query('SELECT * FROM memberships ORDER BY group_id, repo_node_id')).toEqual(beforeMembers);
  });

  it('labels a group without subgroups simply', async () => {
    await w.admin.delete('/groups/9');
    expect((await state()).undoable?.label).toBe('Delete “Open source”');
  });

  it('finishes even when the data has a parent loop, and undo restores it', async () => {
    // Work → Clients → Acme → Work.
    db.exec('PRAGMA foreign_keys = OFF; UPDATE groups SET parent_id = 3 WHERE id = 1; PRAGMA foreign_keys = ON');
    const before = db.query('SELECT * FROM groups ORDER BY id');
    expect((await w.admin.delete('/groups/2')).status).toBe(200);
    expect((await state()).undoable?.label).toBe('Delete “Clients” and 4 subgroups');
    expect((await undo()).status).toBe(200);
    expect(db.query('SELECT * FROM groups ORDER BY id')).toEqual(before);
  });

  it('restores every level of a deep tree', async () => {
    const levels = 150;
    db.exec(
      Array.from({ length: levels }, (_, i) =>
        `INSERT INTO groups (id, parent_id, slug, name, position) VALUES (${100 + i}, ${i ? 99 + i : 9}, 'l${i}', 'L${i}', 1);`,
      ).join('\n') + `INSERT INTO memberships (group_id, repo_node_id, added_at) VALUES (${99 + levels}, 'R_demo_01', '2026-12-01T00:00:00Z');`,
    );
    const before = db.query('SELECT * FROM groups ORDER BY id');
    await w.admin.delete('/groups/100');
    await undo();
    expect(db.query('SELECT * FROM groups ORDER BY id')).toEqual(before);
    expect(membersOf(99 + levels)).toEqual(['R_demo_01']);
  });

  it('404s for a missing group', async () => {
    expect((await w.admin.delete('/groups/999')).status).toBe(404);
  });
});

describe('POST /api/admin/memberships', () => {
  it('adds repos to a group, skipping ones already there and unknown ones', async () => {
    const res = await w.admin.post('/memberships', {
      action: 'add',
      repoIds: ['R_demo_01', 'R_demo_28', 'R_demo_01', 'nope', 42],
      groupId: 9,
    });
    expect(res.data).toEqual({ ok: true, changed: true, count: 1 });
    expect(membersOf(9)).toContain('R_demo_01');
    // R_demo_28 was already there, so only one repo is added.
    expect((await state()).undoable?.label).toBe('Add 1 repo to “Open source”');
    await undo();
    expect(membersOf(9)).not.toContain('R_demo_01');
    expect(membersOf(9)).toContain('R_demo_28');
  });

  it('reports no change when everything is already there', async () => {
    const res = await w.admin.post('/memberships', { action: 'add', repoIds: ['R_demo_28'], groupId: 9 });
    expect(res.data).toEqual({ ok: true, changed: false, count: 0 });
    expect((await state()).undoable).toBeNull();
  });

  it('moves repos that weren’t in the source group, which just adds them', async () => {
    await w.admin.post('/memberships', { action: 'move', repoIds: ['R_demo_01'], fromGroupId: 8, groupId: 9 });
    expect(membersOf(9)).toContain('R_demo_01');
    expect(membersOf(8)).toEqual(['R_demo_05', 'R_demo_10', 'R_demo_30']);
    await undo();
    expect(membersOf(9)).not.toContain('R_demo_01');
  });

  it('counts only the repos a move changes', async () => {
    // R_demo_13 is only in Open source already, so moving it from Websites changes nothing.
    const res = await w.admin.post('/memberships', {
      action: 'move',
      repoIds: ['R_demo_05', 'R_demo_13'],
      fromGroupId: 8,
      groupId: 9,
    });
    expect(res.data).toEqual({ ok: true, changed: true, count: 1 });
    expect((await state()).undoable?.label).toBe('Move 1 repo from “Websites” to “Open source”');
  });

  it('moves repos between groups', async () => {
    await w.admin.post('/memberships', { action: 'move', repoIds: ['R_demo_05', 'R_demo_30'], fromGroupId: 8, groupId: 9 });
    expect(membersOf(8)).toEqual(['R_demo_10']);
    expect(membersOf(9)).toEqual(['R_demo_13', 'R_demo_28', 'R_demo_29', 'R_demo_30', 'R_demo_05'].sort());
    expect((await state()).undoable?.label).toBe('Move 2 repos from “Websites” to “Open source”');
    await undo();
    expect(membersOf(8)).toEqual(['R_demo_05', 'R_demo_10', 'R_demo_30']);
    expect(membersOf(9)).not.toContain('R_demo_05');
  });

  it('removes repos from a group', async () => {
    await w.admin.post('/memberships', { action: 'remove', repoIds: ['R_demo_05', 'R_demo_01'], fromGroupId: 8 });
    expect(membersOf(8)).toEqual(['R_demo_10', 'R_demo_30']);
    expect((await state()).undoable?.label).toBe('Remove 1 repo from “Websites”');
    await undo();
    expect(membersOf(8)).toContain('R_demo_05');
  });

  it('does nothing when removing repos that aren’t there', async () => {
    const res = await w.admin.post('/memberships', { action: 'remove', repoIds: ['R_demo_01'], fromGroupId: 8 });
    expect(res.data).toEqual({ ok: true, changed: false, count: 0 });
  });

  it.each([
    [{ action: 'add', repoIds: [], groupId: 9 }, 400, 'No repos given.'],
    [{ action: 'add', groupId: 9 }, 400, 'No repos given.'],
    [{ action: 'add', repoIds: Array.from({ length: 2001 }, (_, i) => `r${i}`), groupId: 9 }, 400, 'Too many repos at once.'],
    [{ action: 'add', repoIds: ['nope'], groupId: 9 }, 400, 'None of those repos exist.'],
    [{ action: 'add', repoIds: ['R_demo_01'], groupId: 999 }, 404, 'That group no longer exists.'],
    [{ action: 'move', repoIds: ['R_demo_01'], fromGroupId: 9, groupId: 9 }, 400, 'Those repos are already there.'],
    [{ action: 'move', repoIds: ['R_demo_01'], fromGroupId: 999, groupId: 9 }, 404, 'That group no longer exists.'],
    [{ action: 'copy', repoIds: ['R_demo_01'], groupId: 9 }, 400, 'Unknown action.'],
    ['null', 400, 'Expected a JSON object.'],
    [{ action: 'add', repoIds: ['R_demo_01'] }, 400, 'Bad group id.'],
    [{ action: 'add', repoIds: ['R_demo_01'], groupId: '9' }, 400, 'Bad group id.'],
    [{ action: 'move', repoIds: ['R_demo_01'], groupId: 9 }, 400, 'Bad group id.'],
    [{ action: 'remove', repoIds: ['R_demo_01'], fromGroupId: 1.5 }, 400, 'Bad group id.'],
  ])('rejects %#', async (body, status, error) => {
    expect(await w.admin.post('/memberships', body)).toMatchObject({ status, data: { error } });
  });
});

describe('undo and history', () => {
  it('undoes changes newest first, then has nothing left', async () => {
    await w.admin.post('/groups', { name: 'One' });
    await w.admin.post('/groups', { name: 'Two' });
    expect((await undo()).data.label).toBe('Create group “Two”');
    expect((await state()).undoable?.label).toBe('Create group “One”');
    expect((await undo()).data.label).toBe('Create group “One”');
    expect(await undo()).toMatchObject({ status: 409, data: { error: 'Nothing to undo.' } });
  });

  it('lists recent changes, newest first, with their undo state', async () => {
    await w.admin.post('/groups', { name: 'One' });
    await w.admin.post('/groups', { name: 'Two' });
    await undo();
    const res = await w.admin.get('/changes');
    expect(res.data).toEqual([
      { id: 2, at: expect.any(String), label: 'Create group “Two”', undone: true },
      { id: 1, at: expect.any(String), label: 'Create group “One”', undone: false },
    ]);
  });
});

describe('POST /api/admin/sync', () => {
  it('explains how to connect GitHub when it isn’t', async () => {
    expect(await w.admin.post('/sync')).toMatchObject({ status: 400, data: { error: expect.stringMatching(/GitHub isn’t connected/) } });
  });

  it('runs a sync and returns its result', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ message: 'Bad credentials' }, { status: 401 }));
    const res = await testWorker(db, { GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: 'AAAA' }).admin.post('/sync');
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ ok: false, error: expect.any(String) });
    expect(db.query('SELECT trigger FROM sync_runs')).toEqual([{ trigger: 'manual' }]);
  });
});

describe('pull request previews', () => {
  const assets = { fetch: vi.fn(async (req: Request) => new Response(`asset ${new URL(req.url).pathname}`)) };

  it('ask search engines not to index anything, pages included', async () => {
    const preview = testWorker(db, { IS_PREVIEW: 'true' });
    (preview.env as unknown as { ASSETS: typeof assets }).ASSETS = assets;

    const api = await preview.request('GET', '/api/public/state');
    expect(api.status).toBe(200);
    expect(api.headers.get('x-robots-tag')).toBe('noindex, nofollow');

    const page = await preview.request('GET', '/admin');
    expect(page.data).toBe('asset /admin');
    expect(page.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('don’t hand unknown API paths to the assets', async () => {
    const preview = testWorker(db, { IS_PREVIEW: 'true' });
    (preview.env as unknown as { ASSETS: typeof assets }).ASSETS = assets;
    assets.fetch.mockClear();
    expect(await preview.request('GET', '/api/nope')).toMatchObject({ status: 404, data: { error: 'Not found.' } });
    expect(assets.fetch).not.toHaveBeenCalled();
  });

  it('production adds no header and answers unknown paths with 404', async () => {
    const res = await w.request('GET', '/api/public/state');
    expect(res.headers.get('x-robots-tag')).toBeNull();
    expect(await w.request('GET', '/somewhere')).toMatchObject({ status: 404, data: { error: 'Not found.' } });
  });
});

describe('errors', () => {
  it('hides unexpected errors behind a generic message', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    db.exec('DROP TABLE changes');
    expect(await w.admin.get('/state')).toMatchObject({ status: 500, data: { error: 'Something went wrong on the server.' } });
    expect(console.error).toHaveBeenCalled();
  });
});
