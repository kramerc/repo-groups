// Calls the Worker's fetch and scheduled handlers the way the runtime would.
import worker from '../../src/worker/index';
import { asD1, type TestD1 } from './d1';

export function testWorker(db: TestD1, vars: Record<string, string> = {}) {
  const env = { DB: asD1(db), ...vars } as unknown as Env;
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => void pending.push(p),
    passThroughOnException: () => {},
    props: {},
  } as unknown as ExecutionContext;

  async function request(method: string, path: string, body?: unknown, { origin = 'http://localhost', headers = {} as Record<string, string> } = {}) {
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      init.body = typeof body === 'string' ? body : JSON.stringify(body);
      init.headers = { 'content-type': 'application/json', ...headers };
    }
    const res = await worker.fetch!(new Request(origin + path, init) as any, env, ctx);
    const text = await res.text();
    let data: any;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    return { status: res.status, headers: res.headers, data };
  }

  const admin = {
    get: (path: string) => request('GET', `/api/admin${path}`),
    post: (path: string, body?: unknown) => request('POST', `/api/admin${path}`, body),
    patch: (path: string, body?: unknown) => request('PATCH', `/api/admin${path}`, body),
    delete: (path: string) => request('DELETE', `/api/admin${path}`),
  };

  /** Waits for everything passed to ctx.waitUntil so far. */
  const settle = async () => {
    while (pending.length) await pending.shift();
  };

  return { env, ctx, request, admin, settle };
}
