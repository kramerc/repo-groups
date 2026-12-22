import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { type GitHubConfig, githubConfig, syncRepos } from '../../src/worker/github';
import { asD1, createDb, type TestD1 } from '../helpers/d1';
import { API, fakeGitHub, ghRepo } from '../helpers/github';
import { decodeJwt, pkcs8Pem, rsaKeyPair, verifyJwt } from '../helpers/keys';

let keys: CryptoKeyPair;
let cfg: GitHubConfig;
let db: TestD1;

beforeAll(async () => {
  keys = await rsaKeyPair();
  cfg = { appId: '123', privateKey: await pkcs8Pem(keys.privateKey), apiBase: API };
});

beforeEach(() => {
  db = createDb();
});

afterEach(() => {
  vi.useRealTimers();
});

const repoRows = () =>
  db.query<{ node_id: string; owner: string; name: string; private: number; topics: string; gone_at: string | null }>(
    'SELECT node_id, owner, name, private, topics, gone_at FROM repos ORDER BY node_id',
  );
const runs = () => db.query<Record<string, unknown>>('SELECT * FROM sync_runs ORDER BY id');
const accountRows = () => db.query<Record<string, unknown>>('SELECT login, type, status FROM accounts ORDER BY login');
const include = (login: string) =>
  db.exec(`INSERT INTO accounts (login, status, seen_at) VALUES ('${login}', 'included', '2026-01-01')`);

describe('githubConfig', () => {
  const env = (vars: Record<string, string>) => vars as unknown as Env;

  it('is null until the app ID and key are set', () => {
    expect(githubConfig(env({}))).toBeNull();
    expect(githubConfig(env({ GITHUB_APP_ID: '1' }))).toBeNull();
  });

  it('trims the ID and defaults the API base', () => {
    expect(githubConfig(env({ GITHUB_APP_ID: ' 1 ', GITHUB_APP_PRIVATE_KEY: 'k' }))).toEqual({
      appId: '1',
      privateKey: 'k',
      apiBase: 'https://api.github.com',
    });
    expect(githubConfig(env({ GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: 'k', GITHUB_API: 'http://localhost:9/' }))?.apiBase).toBe(
      'http://localhost:9',
    );
  });
});

describe('syncRepos', () => {
  it('stores every repo from every installation, following pages', async () => {
    include('org');
    const gh = fakeGitHub(
      [
        { id: 2, login: 'org', type: 'Organization', repos: [ghRepo('D', 'org')] },
        { id: 1, login: 'me', type: 'User', repos: [ghRepo('A'), ghRepo('B', 'me', { private: true, topics: undefined }), ghRepo('C')] },
      ],
      { pageSize: 2 },
    );

    const result = await syncRepos(asD1(db), cfg, 'manual');

    // The personal account comes first, whatever order GitHub lists installations in.
    expect(result).toEqual({ ok: true, repoCount: 4, accounts: ['me', 'org'], user: 'me', pending: [], goneCount: 0, error: null });
    expect(repoRows()).toEqual([
      { node_id: 'A', owner: 'me', name: 'a', private: 0, topics: '["t"]', gone_at: null },
      { node_id: 'B', owner: 'me', name: 'b', private: 1, topics: '[]', gone_at: null },
      { node_id: 'C', owner: 'me', name: 'c', private: 0, topics: '["t"]', gone_at: null },
      { node_id: 'D', owner: 'org', name: 'd', private: 0, topics: '["t"]', gone_at: null },
    ]);
    expect(runs()).toMatchObject([{ trigger: 'manual', ok: 1, repo_count: 4, accounts: '["me","org"]', user: 'me', error: null }]);
    expect(runs()[0].finished_at).toEqual(expect.any(String));
    // Two pages of repos for installation 1.
    expect(gh.requests.filter((r) => r.path === '/installation/repositories')).toHaveLength(3);
  });

  it('signs a valid app JWT', async () => {
    const gh = fakeGitHub([{ id: 1, login: 'me', repos: [ghRepo('A')] }]);
    await syncRepos(asD1(db), cfg, 'cron');
    const jwt = gh.requests[0].auth!.replace('Bearer ', '');
    const { header, payload } = decodeJwt(jwt);
    expect(header).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(payload.iss).toBe('123');
    expect(payload.exp - payload.iat).toBeLessThanOrEqual(600);
    expect(await verifyJwt(jwt, keys.publicKey)).toBe(true);
  });

  it('accepts a key stored as bare base64 with escaped newlines', async () => {
    fakeGitHub([{ id: 1, login: 'me', repos: [ghRepo('A')] }]);
    const bare = cfg.privateKey.replace(/-----[^-]+-----/g, '').trim().replace(/\n/g, '\\n');
    expect((await syncRepos(asD1(db), { ...cfg, privateKey: bare }, 'manual')).ok).toBe(true);
  });

  it('rejects a PKCS#1 key with a hint', async () => {
    fakeGitHub([]);
    const result = await syncRepos(asD1(db), { ...cfg, privateKey: '-----BEGIN RSA PRIVATE KEY-----\nabc' }, 'manual');
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/PKCS#1/);
    expect(runs()[0]).toMatchObject({ ok: 0, error: result.error });
  });

  it('updates repos that changed and hides repos that disappeared', async () => {
    // The faked clock stands still, and a sync marks a repo gone only when its
    // synced_at is older than the sync's own timestamp, so move the clock between syncs.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T00:00:00Z') });
    const later = () => vi.setSystemTime(Date.now() + 60_000);
    fakeGitHub([{ id: 1, login: 'me', repos: [ghRepo('A'), ghRepo('B')] }]);
    await syncRepos(asD1(db), cfg, 'manual');
    later();

    fakeGitHub([{ id: 1, login: 'me', repos: [ghRepo('A', 'me', { name: 'renamed' })] }]);
    const result = await syncRepos(asD1(db), cfg, 'manual');

    expect(result).toMatchObject({ ok: true, repoCount: 1, goneCount: 1 });
    const rows = repoRows();
    expect(rows[0]).toMatchObject({ node_id: 'A', name: 'renamed', gone_at: null });
    expect(rows[1]).toMatchObject({ node_id: 'B', gone_at: expect.any(String) });

    // A repo that comes back is shown again.
    later();
    fakeGitHub([{ id: 1, login: 'me', repos: [ghRepo('A'), ghRepo('B')] }]);
    expect((await syncRepos(asD1(db), cfg, 'manual')).goneCount).toBe(0);
    expect(repoRows()[1].gone_at).toBeNull();
  });

  it('hides nothing when an installation fails', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T00:00:00Z') });
    fakeGitHub([{ id: 1, login: 'me', repos: [ghRepo('A'), ghRepo('B')] }]);
    await syncRepos(asD1(db), cfg, 'manual');
    vi.setSystemTime(Date.now() + 60_000);

    include('org');
    include('other-org');
    fakeGitHub([
      { id: 1, login: 'me', repos: [ghRepo('A')] },
      { id: 2, login: 'org', repos: [], tokenStatus: 500 },
      { id: 3, login: 'other-org', repos: [], suspended: true },
    ]);
    const result = await syncRepos(asD1(db), cfg, 'webhook');

    expect(result).toEqual({
      ok: false,
      repoCount: 1,
      accounts: ['me'],
      user: null,
      pending: [],
      goneCount: 0,
      error: 'org: GitHub 500 for /app/installations/2/access_tokens; other-org: installation is suspended',
    });
    expect(repoRows().every((r) => r.gone_at === null)).toBe(true);
  });

  it('includes GitHub’s message in errors', async () => {
    fakeGitHub([], { installationsStatus: 401 });
    expect((await syncRepos(asD1(db), cfg, 'manual')).error).toBe('GitHub 401 for /app/installations: Bad credentials');
  });

  it('reports errors without a message, or that aren’t JSON', async () => {
    vi.stubGlobal('fetch', async () => Response.json({}, { status: 502 }));
    expect((await syncRepos(asD1(db), cfg, 'manual')).error).toBe('GitHub 502 for /app');
  });

  it('syncs only the app owner’s account until you include another', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T00:00:00Z') });
    const installs = [
      { id: 1, login: 'me', type: 'User' as const, repos: [ghRepo('A')] },
      { id: 2, login: 'org', type: 'Organization' as const, repos: [ghRepo('D', 'org')] },
      { id: 3, login: 'stranger', type: 'User' as const, repos: [ghRepo('S', 'stranger')] },
      { id: 4, login: null, repos: [ghRepo('N', 'nobody')] },
    ];
    const gh = fakeGitHub(installs);

    let result = await syncRepos(asD1(db), cfg, 'manual');
    expect(result).toMatchObject({ ok: true, repoCount: 1, accounts: ['me'], user: 'me', pending: ['org', 'stranger'] });
    expect(repoRows().map((r) => r.node_id)).toEqual(['A']);
    expect(accountRows()).toEqual([
      { login: 'org', type: 'Organization', status: 'pending' },
      { login: 'stranger', type: 'User', status: 'pending' },
    ]);
    // No token is ever made for an account that isn't included.
    expect(gh.requests.filter((r) => r.path.endsWith('/access_tokens')).map((r) => r.path)).toEqual([
      '/app/installations/1/access_tokens',
    ]);

    db.exec(`UPDATE accounts SET status = 'included' WHERE login = 'org'`);
    db.exec(`UPDATE accounts SET status = 'ignored' WHERE login = 'stranger'`);
    vi.setSystemTime(Date.now() + 60_000);
    result = await syncRepos(asD1(db), cfg, 'manual');
    expect(result).toMatchObject({ ok: true, repoCount: 2, accounts: ['me', 'org'], pending: [] });
    expect(repoRows().map((r) => r.node_id)).toEqual(['A', 'D']);

    // Ignoring an account later hides its repos; a pending one that uninstalls is forgotten.
    db.exec(`UPDATE accounts SET status = 'ignored' WHERE login = 'org'`);
    db.exec(`INSERT INTO accounts (login, status, seen_at) VALUES ('gone', 'pending', '2026-01-01')`);
    vi.setSystemTime(Date.now() + 60_000);
    fakeGitHub(installs);
    result = await syncRepos(asD1(db), cfg, 'manual');
    expect(result).toMatchObject({ ok: true, repoCount: 1, goneCount: 1 });
    expect(repoRows().find((r) => r.node_id === 'D')?.gone_at).not.toBeNull();
    expect(accountRows().map((a) => a.login)).toEqual(['org', 'stranger']);
  });

  it('names the personal account when the app is owned by an org', async () => {
    include('me');
    fakeGitHub(
      [
        { id: 1, login: 'my-org', type: 'Organization', repos: [ghRepo('O', 'my-org')] },
        { id: 2, login: 'me', type: 'User', repos: [ghRepo('A')] },
      ],
      { owner: 'my-org' },
    );
    expect(await syncRepos(asD1(db), cfg, 'cron')).toMatchObject({ accounts: ['me', 'my-org'], user: 'me' });
    expect(runs()[0]).toMatchObject({ user: 'me', accounts: '["me","my-org"]' });
  });

  it('trusts no account when GitHub reports no app owner', async () => {
    fakeGitHub([{ id: 1, login: 'me', repos: [ghRepo('A')] }], { owner: null });
    expect(await syncRepos(asD1(db), cfg, 'manual')).toMatchObject({
      ok: false,
      repoCount: 0,
      pending: ['me'],
      error: 'No account is included yet. Include one below to sync its repos.',
    });
  });

  it('stores archived repos, forks and missing star counts', async () => {
    fakeGitHub([
      { id: 1, login: 'me', repos: [ghRepo('A', 'me', { archived: true, fork: true, stargazers_count: undefined as unknown as number })] },
    ]);
    await syncRepos(asD1(db), cfg, 'manual');
    expect(db.query('SELECT archived, fork, stars FROM repos')).toEqual([{ archived: 1, fork: 1, stars: 0 }]);
  });

  it('fails when the app isn’t installed anywhere', async () => {
    fakeGitHub([]);
    const result = await syncRepos(asD1(db), cfg, 'manual');
    expect(result).toMatchObject({ ok: false, repoCount: 0, error: expect.stringMatching(/isn’t installed/) });
  });

  it('hides nothing when GitHub returns no repos at all', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T00:00:00Z') });
    fakeGitHub([{ id: 1, login: 'me', repos: [ghRepo('A')] }]);
    await syncRepos(asD1(db), cfg, 'manual');
    vi.setSystemTime(Date.now() + 60_000);

    fakeGitHub([{ id: 1, login: 'me', repos: [] }]);
    const result = await syncRepos(asD1(db), cfg, 'manual');
    expect(result).toMatchObject({ ok: false, repoCount: 0, error: expect.stringMatching(/no repos/) });
    expect(repoRows()[0].gone_at).toBeNull();
  });

  it('writes repos in chunks', async () => {
    const many = Array.from({ length: 320 }, (_, i) => ghRepo(`R${String(i).padStart(3, '0')}`));
    fakeGitHub([{ id: 1, login: 'me', repos: many }]);
    const batch = vi.spyOn(db, 'batch');
    const result = await syncRepos(asD1(db), cfg, 'manual');
    expect(result.repoCount).toBe(320);
    expect(db.query('SELECT count(*) AS n FROM repos')[0]).toEqual({ n: 320 });

    // D1 limits statement size, so 320 repos go in three upserts of at most 150.
    const upserts = batch.mock.calls[0][0].filter((stmt) => stmt.sql.trimStart().startsWith('INSERT INTO repos'));
    const sizes = upserts.map((stmt) => JSON.parse(stmt.params[1] as string).length);
    expect(sizes).toEqual([150, 150, 20]);
  });
});
