// Reads repos from GitHub as a GitHub App and stores them in the repos table.
//
// The app needs only the default "Metadata: read-only" permission. It sees every
// repo in each account where it is installed: your user, and any orgs you
// install it on. Since anyone can install an app that isn't limited to its own
// account, only the app owner's account is synced right away; any other
// account waits in the accounts table until you include it in admin.

const API_VERSION = '2022-11-28';
const USER_AGENT = 'repo-groups';
const CHUNK = 150; // repos per upsert statement, well under D1's statement size limit

export interface GitHubConfig {
  appId: string;
  /** PKCS#8 private key: base64 DER, or PEM with -----BEGIN PRIVATE KEY----- */
  privateKey: string;
  apiBase: string;
}

export function githubConfig(env: Env): GitHubConfig | null {
  const e = env as unknown as Record<string, string | undefined>;
  if (!e.GITHUB_APP_ID || !e.GITHUB_APP_PRIVATE_KEY) return null;
  return {
    appId: e.GITHUB_APP_ID.trim(),
    privateKey: e.GITHUB_APP_PRIVATE_KEY,
    apiBase: (e.GITHUB_API || 'https://api.github.com').replace(/\/+$/, ''),
  };
}

// ---------------------------------------------------------------- auth

const encoder = new TextEncoder();

function b64url(data: string | ArrayBuffer): string {
  const bytes = typeof data === 'string' ? encoder.encode(data) : new Uint8Array(data);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function pkcs8Der(key: string): Uint8Array<ArrayBuffer> {
  if (key.includes('BEGIN RSA PRIVATE KEY')) {
    throw new Error('The private key is in the old PKCS#1 format. Run `npm run setup:github` to convert it.');
  }
  const body = key.replace(/-----[^-]+-----/g, '').replace(/\\n|\s/g, '');
  return Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
}

/** A short-lived JWT that identifies the app itself (not an installation). */
async function appJwt(cfg: GitHubConfig): Promise<string> {
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pkcs8Der(cfg.privateKey),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const now = Math.floor(Date.now() / 1000);
  // iat is backdated to allow for clock drift; GitHub caps exp at 10 minutes.
  const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: cfg.appId }))}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(unsigned));
  return `${unsigned}.${b64url(sig)}`;
}

// ---------------------------------------------------------------- requests

async function gh(url: string, token: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'user-agent': USER_AGENT,
      'x-github-api-version': API_VERSION,
      ...init.headers,
    },
  });
  if (!res.ok) {
    let detail = '';
    try {
      detail = ((await res.json()) as { message?: string }).message ?? '';
    } catch {
      /* not JSON */
    }
    throw new Error(`GitHub ${res.status} for ${new URL(url).pathname}${detail ? `: ${detail}` : ''}`);
  }
  return res;
}

function nextLink(res: Response): string | null {
  const link = res.headers.get('link');
  return link?.match(/<([^>]+)>;\s*rel="next"/)?.[1] ?? null;
}

async function paged<T>(url: string, token: string, pick: (body: any) => T[]): Promise<T[]> {
  const out: T[] = [];
  for (let next: string | null = url; next; ) {
    const res = await gh(next, token);
    out.push(...pick(await res.json()));
    next = nextLink(res);
  }
  return out;
}

// ---------------------------------------------------------------- sync

interface GhApp {
  owner: { login: string } | null;
}

interface GhInstallation {
  id: number;
  account: { login: string; type?: string } | null;
  suspended_at: string | null;
}

interface GhRepo {
  node_id: string;
  name: string;
  owner: { login: string };
  private: boolean;
  archived: boolean;
  fork: boolean;
  description: string | null;
  language: string | null;
  topics?: string[];
  stargazers_count: number;
  pushed_at: string | null;
  html_url: string;
}

export interface SyncResult {
  ok: boolean;
  repoCount: number;
  /** Logins synced, your personal account first. */
  accounts: string[];
  /** The personal account (not an org) the app is installed on, if any. */
  user: string | null;
  /** Accounts the app is installed on that wait for you to include or ignore them. */
  pending: string[];
  goneCount: number;
  error: string | null;
}

/** Puts the personal account first, so it titles the site. */
function userFirst(accounts: string[], user: string | null): string[] {
  return user && accounts.includes(user) ? [user, ...accounts.filter((a) => a !== user)] : accounts;
}

export async function syncRepos(db: D1Database, cfg: GitHubConfig, trigger: 'manual' | 'cron' | 'webhook'): Promise<SyncResult> {
  const startedAt = new Date().toISOString();
  const run = await db
    .prepare('INSERT INTO sync_runs (started_at, trigger) VALUES (?, ?) RETURNING id')
    .bind(startedAt, trigger)
    .first<{ id: number }>();

  const accounts: string[] = [];
  let user: string | null = null;
  const pending: string[] = [];
  const seen: { login: string; type: string | null }[] = [];
  const failures: string[] = [];
  const repos = new Map<string, GhRepo>();

  try {
    const jwt = await appJwt(cfg);
    const appOwner = ((await (await gh(`${cfg.apiBase}/app`, jwt)).json()) as GhApp).owner?.login ?? null;
    const statuses = new Map(
      (await db.prepare('SELECT login, status FROM accounts').all<{ login: string; status: string }>()).results.map((a) => [
        a.login,
        a.status,
      ]),
    );
    const installations = await paged<GhInstallation>(`${cfg.apiBase}/app/installations?per_page=100`, jwt, (b) => b);
    if (!installations.length) throw new Error('The GitHub App isn’t installed on any account yet.');

    for (const inst of installations) {
      // Never sync an account you haven't included: anyone can install the app.
      if (!inst.account) continue;
      const login = inst.account.login;
      if (login !== appOwner) {
        seen.push({ login, type: inst.account.type ?? null });
        const status = statuses.get(login) ?? 'pending';
        if (status === 'pending') pending.push(login);
        if (status !== 'included') continue;
      }
      if (inst.account.type === 'User' && !user) user = login;
      if (inst.suspended_at) {
        failures.push(`${login}: installation is suspended`);
        continue;
      }
      try {
        const tokenRes = await gh(`${cfg.apiBase}/app/installations/${inst.id}/access_tokens`, jwt, { method: 'POST' });
        const { token } = (await tokenRes.json()) as { token: string };
        const list = await paged<GhRepo>(`${cfg.apiBase}/installation/repositories?per_page=100`, token, (b) => b.repositories);
        for (const r of list) repos.set(r.node_id, r);
        accounts.push(login);
      } catch (e) {
        failures.push(`${login}: ${(e as Error).message}`);
      }
    }

    // Seeing no repos at all almost always means the installation has no
    // repository access, not that every repo was deleted. Don't hide anything.
    if (!repos.size && !failures.length) {
      failures.push(
        !accounts.length && pending.length
          ? 'No account is included yet. Include one below to sync its repos.'
          : 'GitHub returned no repos. Check the installation has “All repositories” access and the Metadata permission.',
      );
    }

    const now = new Date().toISOString();
    const rows = [...repos.values()].map((r) => ({
      node_id: r.node_id,
      owner: r.owner.login,
      name: r.name,
      private: r.private ? 1 : 0,
      archived: r.archived ? 1 : 0,
      fork: r.fork ? 1 : 0,
      description: r.description,
      language: r.language,
      topics: JSON.stringify(r.topics ?? []),
      stars: r.stargazers_count ?? 0,
      pushed_at: r.pushed_at,
      html_url: r.html_url,
    }));

    const stmts: D1PreparedStatement[] = [
      db
        .prepare(
          `INSERT INTO accounts (login, type, seen_at)
           SELECT value ->> '$.login', value ->> '$.type', ?1 FROM json_each(?2) WHERE true
           ON CONFLICT (login) DO UPDATE SET type = excluded.type, seen_at = excluded.seen_at`,
        )
        .bind(now, JSON.stringify(seen)),
      // An account that uninstalled the app before you decided no longer asks.
      db.prepare(`DELETE FROM accounts WHERE status = 'pending' AND seen_at < ?`).bind(now),
    ];
    for (let i = 0; i < rows.length; i += CHUNK) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO repos (node_id, owner, name, private, archived, fork, description, language, topics, stars, pushed_at, html_url, synced_at, gone_at)
             SELECT value ->> '$.node_id', value ->> '$.owner', value ->> '$.name', value ->> '$.private', value ->> '$.archived',
                    value ->> '$.fork', value ->> '$.description', value ->> '$.language', value ->> '$.topics', value ->> '$.stars',
                    value ->> '$.pushed_at', value ->> '$.html_url', ?1, NULL
             FROM json_each(?2) WHERE true
             ON CONFLICT (node_id) DO UPDATE SET
               owner = excluded.owner, name = excluded.name, private = excluded.private, archived = excluded.archived,
               fork = excluded.fork, description = excluded.description, language = excluded.language, topics = excluded.topics,
               stars = excluded.stars, pushed_at = excluded.pushed_at, html_url = excluded.html_url,
               synced_at = excluded.synced_at, gone_at = NULL`,
          )
          .bind(now, JSON.stringify(rows.slice(i, i + CHUNK))),
      );
    }

    // Only hide repos that went missing when every account synced cleanly, so a
    // failed or suspended installation never makes its repos vanish.
    let goneCount = 0;
    if (!failures.length) {
      stmts.push(
        db
          .prepare('UPDATE repos SET gone_at = ?1 WHERE gone_at IS NULL AND (synced_at IS NULL OR synced_at < ?1)')
          .bind(now),
      );
    }
    const results = await db.batch(stmts);
    // D1 always reports changes, but a runtime that left it out would otherwise
    // fail the whole sync when its result is saved.
    /* v8 ignore next -- @preserve */
    if (!failures.length) goneCount = results[results.length - 1].meta.changes ?? 0;

    const result: SyncResult = {
      ok: !failures.length,
      repoCount: repos.size,
      accounts: userFirst(accounts, user),
      user,
      pending,
      goneCount,
      error: failures.length ? failures.join('; ') : null,
    };
    await finishRun(db, run!.id, result);
    return result;
  } catch (e) {
    const result: SyncResult = {
      ok: false,
      repoCount: repos.size,
      accounts: userFirst(accounts, user),
      user,
      pending,
      goneCount: 0,
      error: (e as Error).message,
    };
    await finishRun(db, run!.id, result);
    return result;
  }
}

async function finishRun(db: D1Database, id: number, r: SyncResult) {
  await db
    .prepare('UPDATE sync_runs SET finished_at = ?, ok = ?, repo_count = ?, accounts = ?, user = ?, gone_count = ?, error = ? WHERE id = ?')
    .bind(new Date().toISOString(), r.ok ? 1 : 0, r.repoCount, JSON.stringify(r.accounts), r.user, r.goneCount, r.error, id)
    .run();
}
