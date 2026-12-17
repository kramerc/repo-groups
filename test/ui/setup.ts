// Renders the real App in happy-dom, with fetch routed straight into the real
// Worker over an in-memory database, so UI tests exercise the whole stack.
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { h } from 'preact';
import { afterEach, expect, vi } from 'vitest';
import { App } from '../../src/client/App';
import { createDb, type TestD1 } from '../helpers/d1';
import { testWorker } from '../helpers/worker';

afterEach(() => {
  cleanup();
  localStorage.clear();
  history.replaceState(null, '', '/');
});

export async function renderApp({ path = '/admin', hash = '', db = createDb({ seed: true }), vars = {} as Record<string, string> } = {}) {
  history.replaceState(null, '', path + hash);
  const w = testWorker(db, vars);
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await w.request(init?.method ?? 'GET', String(input), init?.body ?? undefined);
    return new Response(typeof res.data === 'string' ? res.data : JSON.stringify(res.data), { status: res.status });
  });
  vi.stubGlobal('fetch', fetchMock);
  const view = render(h(App, {}));
  await screen.findByRole('navigation', { name: 'Groups' });
  await flush();
  return { ...view, db, fetchMock, worker: w };
}

/** Navigates by hash, as clicking a link would. */
export async function go(hash: string) {
  location.hash = hash;
  await waitFor(() => expect(location.hash).toBe(hash));
  await flush();
}

/** Lets pending effects run: Preact runs them after paint, outside act(). */
export const flush = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

export const groupNames = (db: TestD1) => db.query<{ name: string }>('SELECT name FROM groups ORDER BY id').map((g) => g.name);

/** The non-GET requests the app has sent, as "METHOD /path". */
export const mutations = (fetchMock: { mock: { calls: unknown[][] } }) =>
  fetchMock.mock.calls
    .map(([url, init]) => `${(init as RequestInit | undefined)?.method ?? 'GET'} ${String(url)}`)
    .filter((call) => !call.startsWith('GET '));

/** A stand-in DataTransfer for drag events. */
export function dataTransfer() {
  const data = new Map<string, string>();
  return {
    effectAllowed: '',
    dropEffect: '',
    setData: (k: string, v: string) => void data.set(k, v),
    getData: (k: string) => data.get(k) ?? '',
    setDragImage: vi.fn(),
  };
}

type DragType = 'dragStart' | 'dragOver' | 'dragLeave' | 'drop' | 'dragEnd';

/**
 * Fires a drag event with extra properties such as clientY or relatedTarget,
 * which happy-dom's DragEvent leaves out of its init.
 */
export function drag(el: Element, type: DragType, dt: object, props: Record<string, unknown> = {}) {
  const ev = createEvent[type](el, { dataTransfer: dt });
  for (const [key, value] of Object.entries(props)) Object.defineProperty(ev, key, { value });
  fireEvent(el, ev);
}
