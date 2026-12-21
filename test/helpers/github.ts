// A fake GitHub REST API, installed as the global fetch, for sync tests.
import { vi } from 'vitest';

export const API = 'https://gh.test';

export interface FakeRepo {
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

export function ghRepo(id: string, owner = 'me', extra: Partial<FakeRepo> = {}): FakeRepo {
  return {
    node_id: id,
    name: id.toLowerCase(),
    owner: { login: owner },
    private: false,
    archived: false,
    fork: false,
    description: `About ${id}`,
    language: 'TypeScript',
    topics: ['t'],
    stargazers_count: 1,
    pushed_at: '2026-12-01T00:00:00Z',
    html_url: `https://github.com/${owner}/${id.toLowerCase()}`,
    ...extra,
  };
}

export interface FakeInstallation {
  id: number;
  login: string | null;
  /** GitHub's account type; left out, as in old payloads, when not given. */
  type?: 'User' | 'Organization';
  suspended?: boolean;
  repos: FakeRepo[];
  /** Makes the access-token request fail with this status. */
  tokenStatus?: number;
}

/**
 * Serves /app (owned by `owner`), /app/installations, /app/installations/:id/access_tokens and
 * /installation/repositories, paging every list `pageSize` items at a time.
 */
export function fakeGitHub(installations: FakeInstallation[], { pageSize = 100, installationsStatus = 200, owner = 'me' as string | null } = {}) {
  const requests: { method: string; path: string; auth: string | null }[] = [];

  const page = (url: URL, items: unknown[], wrap: (items: unknown[]) => unknown) => {
    const n = Number(url.searchParams.get('page') ?? '1');
    const slice = items.slice((n - 1) * pageSize, n * pageSize);
    const headers = new Headers();
    if (n * pageSize < items.length) {
      const next = new URL(url);
      next.searchParams.set('page', String(n + 1));
      headers.set('link', `<${next}>; rel="next", <${url}>; rel="first"`);
    }
    return Response.json(wrap(slice), { headers });
  };

  const handler = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const auth = new Headers(init?.headers).get('authorization');
    requests.push({ method, path: url.pathname, auth });

    if (url.pathname === '/app') return Response.json({ id: 1, slug: 'repo-groups', owner: owner === null ? null : { login: owner } });
    if (url.pathname === '/app/installations') {
      if (installationsStatus !== 200) return Response.json({ message: 'Bad credentials' }, { status: installationsStatus });
      return page(url, installations.map((i) => ({
        id: i.id,
        account: i.login === null ? null : { login: i.login, type: i.type },
        suspended_at: i.suspended ? '2026-01-01T00:00:00Z' : null,
      })), (x) => x);
    }
    const token = url.pathname.match(/^\/app\/installations\/(\d+)\/access_tokens$/);
    if (token && method === 'POST') {
      const inst = installations.find((i) => i.id === Number(token[1]))!;
      if (inst.tokenStatus) return new Response('not json', { status: inst.tokenStatus });
      return Response.json({ token: `token-${inst.id}` });
    }
    if (url.pathname === '/installation/repositories') {
      const inst = installations.find((i) => auth === `Bearer token-${i.id}`)!;
      return page(url, inst.repos, (repositories) => ({ total_count: inst.repos.length, repositories }));
    }
    return Response.json({ message: 'Not Found' }, { status: 404 });
  });

  vi.stubGlobal('fetch', handler);
  return { requests, handler };
}
