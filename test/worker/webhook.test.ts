import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { handleWebhook, verifySignature } from '../../src/worker/webhook';

const SECRET = 'shh';
const sign = (body: string, secret = SECRET) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
const buf = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;

function delivery(event: string, body = '{}', signature: string | null = sign(body)) {
  const headers: Record<string, string> = { 'x-github-event': event };
  if (signature !== null) headers['x-hub-signature-256'] = signature;
  return new Request('https://repos.example.com/webhook', { method: 'POST', headers, body });
}

describe('verifySignature', () => {
  it('accepts GitHub’s signature', async () => {
    expect(await verifySignature(SECRET, buf('hello'), sign('hello'))).toBe(true);
  });

  it.each([
    ['a missing header', null],
    ['another scheme', 'sha1=abc'],
    ['non-hex', 'sha256=zz'],
    ['an odd length', 'sha256=abc'],
    ['the wrong length', 'sha256=abcd'],
    ['another secret', sign('hello', 'other')],
    ['another body', sign('goodbye')],
  ])('rejects %s', async (_what, header) => {
    expect(await verifySignature(SECRET, buf('hello'), header)).toBe(false);
  });

  it('rejects everything with no secret', async () => {
    expect(await verifySignature('', buf('hello'), sign('hello', ''))).toBe(false);
  });
});

describe('handleWebhook', () => {
  it('refuses deliveries until a secret is set', async () => {
    expect(await handleWebhook(delivery('ping'), undefined)).toEqual({ status: 503, message: 'Webhook secret not configured.' });
  });

  it('refuses unsigned or badly signed deliveries', async () => {
    expect((await handleWebhook(delivery('repository', '{}', null), SECRET)).status).toBe(401);
    expect((await handleWebhook(delivery('repository', '{}', sign('{}', 'x')), SECRET)).status).toBe(401);
  });

  it('answers pings', async () => {
    expect(await handleWebhook(delivery('ping'), SECRET)).toEqual({ status: 200, message: 'pong', sync: false });
  });

  it.each(['repository', 'installation_repositories', 'installation'])('syncs after %s events', async (event) => {
    expect(await handleWebhook(delivery(event), SECRET)).toMatchObject({ status: 200, sync: true });
  });

  it('ignores other events', async () => {
    expect(await handleWebhook(delivery('push'), SECRET)).toEqual({ status: 200, message: 'Ignored push event.', sync: false });
  });

  it('ignores a delivery with no event name', async () => {
    const req = new Request('https://repos.example.com/webhook', {
      method: 'POST',
      headers: { 'x-hub-signature-256': sign('{}') },
      body: '{}',
    });
    expect(await handleWebhook(req, SECRET)).toEqual({ status: 200, message: 'Ignored  event.', sync: false });
  });
});
