// The webhook route and the cron trigger, which both start a sync in the background.
import { createHmac } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../../src/worker/index';
import { createDb, type TestD1 } from '../helpers/d1';
import { API, fakeGitHub, ghRepo } from '../helpers/github';
import { pkcs8Pem, rsaKeyPair } from '../helpers/keys';
import { testWorker } from '../helpers/worker';

const SECRET = 'hook-secret';
let vars: Record<string, string>;
let db: TestD1;

beforeAll(async () => {
  const keys = await rsaKeyPair();
  vars = {
    GITHUB_APP_ID: '1',
    GITHUB_APP_PRIVATE_KEY: await pkcs8Pem(keys.privateKey),
    GITHUB_API: API,
    GITHUB_WEBHOOK_SECRET: SECRET,
  };
});

beforeEach(() => {
  db = createDb();
});

function deliver(w: ReturnType<typeof testWorker>, event: string, body = '{"action":"created"}', secret = SECRET) {
  const signature = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
  return w.request('POST', '/webhook', body, { headers: { 'x-github-event': event, 'x-hub-signature-256': signature } });
}

describe('POST /webhook', () => {
  it('syncs in the background after a repository event and clears the public cache', async () => {
    fakeGitHub([{ id: 1, login: 'me', repos: [ghRepo('A')] }]);
    const cache = { delete: vi.fn(async () => true) };
    vi.stubGlobal('caches', { default: cache });
    const w = testWorker(db, vars);

    const res = await deliver(w, 'repository');
    expect(res).toMatchObject({ status: 200, data: { message: 'Syncing after repository event.' } });
    await w.settle();
    expect(db.query('SELECT node_id FROM repos')).toEqual([{ node_id: 'A' }]);
    expect(db.query('SELECT trigger, ok FROM sync_runs')).toEqual([{ trigger: 'webhook', ok: 1 }]);
    expect(cache.delete).toHaveBeenCalledWith('http://localhost/api/public/state');
  });

  it('logs a failed background sync', async () => {
    fakeGitHub([]);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const w = testWorker(db, vars);
    await deliver(w, 'installation');
    await w.settle();
    expect(log).toHaveBeenCalledWith('Webhook sync failed:', expect.stringMatching(/isn’t installed/));
  });

  it('does not sync for other events, or without GitHub credentials', async () => {
    const gh = fakeGitHub([]);
    const w = testWorker(db, vars);
    expect((await deliver(w, 'push')).data).toEqual({ message: 'Ignored push event.' });
    const noApp = testWorker(db, { GITHUB_WEBHOOK_SECRET: SECRET });
    expect((await deliver(noApp, 'repository')).status).toBe(200);
    await w.settle();
    await noApp.settle();
    expect(gh.handler).not.toHaveBeenCalled();
  });

  it('rejects bad signatures and an unconfigured secret', async () => {
    expect((await deliver(testWorker(db, vars), 'repository', '{}', 'wrong')).status).toBe(401);
    expect((await deliver(testWorker(db), 'repository')).status).toBe(503);
  });
});

describe('scheduled', () => {
  it('syncs on the cron trigger', async () => {
    fakeGitHub([{ id: 1, login: 'me', repos: [ghRepo('A'), ghRepo('B')] }]);
    const w = testWorker(db, vars);
    await worker.scheduled!({} as ScheduledController, w.env, w.ctx);
    await w.settle();
    expect(db.query('SELECT trigger, ok, repo_count FROM sync_runs')).toEqual([{ trigger: 'cron', ok: 1, repo_count: 2 }]);
  });

  it('logs a failed scheduled sync', async () => {
    fakeGitHub([]);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const w = testWorker(db, vars);
    await worker.scheduled!({} as ScheduledController, w.env, w.ctx);
    await w.settle();
    expect(log).toHaveBeenCalledWith('Scheduled sync failed:', expect.any(String));
  });

  it('does nothing until GitHub is connected', async () => {
    const w = testWorker(db);
    await worker.scheduled!({} as ScheduledController, w.env, w.ctx);
    await w.settle();
    expect(db.query('SELECT * FROM sync_runs')).toEqual([]);
  });
});
