import type { ChangeSummary, RepoAction, State } from '../shared/types';

/** The admin page lives at /admin (behind Cloudflare Access); everything else is public. */
export const isAdminPage = () => location.pathname.replace(/\/+$/, '') === '/admin';

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const base = isAdminPage() ? '/api/admin' : '/api/public';
  const res = await fetch(`${base}${path}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data as T;
}

export const api = {
  state: () => call<State>('GET', '/state'),
  changes: () => call<ChangeSummary[]>('GET', '/changes'),
  createGroup: (name: string, parentId: number | null) =>
    call<{ id: number }>('POST', '/groups', { name, parentId }),
  updateGroup: (id: number, patch: { name?: string; description?: string | null; icon?: string | null; hidden?: boolean }) =>
    call('PATCH', `/groups/${id}`, patch),
  moveGroup: (id: number, parentId: number | null, beforeId: number | null) =>
    call('POST', `/groups/${id}/move`, { parentId, beforeId }),
  deleteGroup: (id: number) => call('DELETE', `/groups/${id}`),
  /** `count` is how many repos actually changed, which can be fewer than were sent. */
  repos: (action: RepoAction) => call<{ changed: boolean; count: number }>('POST', '/memberships', action),
  undo: () => call<{ label: string }>('POST', '/undo'),
  sync: () =>
    call<{ ok: boolean; repoCount: number; accounts: string[]; goneCount: number; error: string | null }>('POST', '/sync'),
  setAccount: (login: string, status: 'included' | 'ignored') => call('PUT', `/accounts/${encodeURIComponent(login)}`, { status }),
};
