import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, isAdminPage } from '../../src/client/api';

const fetchMock = vi.fn<typeof fetch>();

function at(pathname: string) {
  vi.stubGlobal('location', { pathname });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  at('/');
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('isAdminPage', () => {
  it.each([
    ['/admin', true],
    ['/admin/', true],
    ['/', false],
    ['/administrator', false],
  ])('%s → %s', (path, expected) => {
    at(path);
    expect(isAdminPage()).toBe(expected);
  });
});

describe('api', () => {
  it('reads the public state on the public page', async () => {
    fetchMock.mockResolvedValue(json({ mode: 'public' }));
    await expect(api.state()).resolves.toEqual({ mode: 'public' });
    expect(fetchMock).toHaveBeenCalledWith('/api/public/state', { method: 'GET', headers: undefined, body: undefined });
  });

  it('sends JSON to the admin API on the admin page', async () => {
    at('/admin');
    fetchMock.mockResolvedValue(json({ id: 7 }, 201));
    await expect(api.createGroup('New', null)).resolves.toEqual({ id: 7 });
    expect(fetchMock).toHaveBeenCalledWith('/api/admin/groups', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'New', parentId: null }),
    });
  });

  it.each([
    ['changes', 'GET', '/changes', () => api.changes(), undefined],
    ['updateGroup', 'PATCH', '/groups/3', () => api.updateGroup(3, { name: 'X' }), { name: 'X' }],
    ['moveGroup', 'POST', '/groups/3/move', () => api.moveGroup(3, 1, null), { parentId: 1, beforeId: null }],
    ['deleteGroup', 'DELETE', '/groups/3', () => api.deleteGroup(3), undefined],
    [
      'repos',
      'POST',
      '/memberships',
      () => api.repos({ action: 'add', repoIds: ['r'], groupId: 1 }),
      { action: 'add', repoIds: ['r'], groupId: 1 },
    ],
    ['undo', 'POST', '/undo', () => api.undo(), undefined],
    ['sync', 'POST', '/sync', () => api.sync(), undefined],
  ])('%s calls %s %s', async (_name, method, path, run, body) => {
    at('/admin');
    fetchMock.mockResolvedValue(json({}));
    await run();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`/api/admin${path}`);
    expect(init?.method).toBe(method);
    expect(init?.body).toBe(body === undefined ? undefined : JSON.stringify(body));
  });

  it('throws the server’s error message', async () => {
    fetchMock.mockResolvedValue(json({ error: 'Nope.' }, 400));
    await expect(api.state()).rejects.toThrow('Nope.');
  });

  it('throws a generic error when the response isn’t JSON', async () => {
    fetchMock.mockResolvedValue(new Response('<html>', { status: 502 }));
    await expect(api.state()).rejects.toThrow('Request failed (502)');
  });
});
