import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { isAuthorizedAdmin, verifyAccessToken } from '../../src/worker/access';
import { rsaKeyPair, signJwt } from '../helpers/keys';

const AUD = 'test-aud';
let keys: CryptoKeyPair;
let otherKeys: CryptoKeyPair;
let jwk: JsonWebKey & { kid: string };
const fetchMock = vi.fn<typeof fetch>();

// The Worker caches signing keys per team domain, so each test uses its own.
let n = 0;
let team: string;

beforeAll(async () => {
  [keys, otherKeys] = await Promise.all([rsaKeyPair(), rsaKeyPair()]);
  jwk = { ...(await crypto.subtle.exportKey('jwk', keys.publicKey)), kid: 'k1' };
});

beforeEach(() => {
  team = `team${++n}.cloudflareaccess.com`;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => Response.json({ keys: [jwk] }));
  vi.stubGlobal('fetch', fetchMock);
});

const now = () => Math.floor(Date.now() / 1000);
const token = (payload: object = {}, header: object = {}, key = keys.privateKey) =>
  signJwt(
    { alg: 'RS256', kid: 'k1', ...header },
    { iss: `https://${team}`, aud: [AUD], exp: now() + 300, ...payload },
    key,
  );

describe('verifyAccessToken', () => {
  it('accepts a valid token', async () => {
    expect(await verifyAccessToken(await token(), team, AUD)).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(`https://${team}/cdn-cgi/access/certs`);
  });

  it('accepts a single audience string', async () => {
    expect(await verifyAccessToken(await token({ aud: AUD }), team, AUD)).toBe(true);
  });

  it('caches the signing keys', async () => {
    await verifyAccessToken(await token(), team, AUD);
    await verifyAccessToken(await token(), team, AUD);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refetches the keys after an hour', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      await verifyAccessToken(await token(), team, AUD);
      vi.setSystemTime(Date.now() + 61 * 60 * 1000);
      expect(await verifyAccessToken(await token(), team, AUD)).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refetches the keys for an unknown key id, as after a rotation', async () => {
    await verifyAccessToken(await token(), team, AUD);
    expect(await verifyAccessToken(await token({}, { kid: 'k2' }), team, AUD)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps using cached keys when the refetch fails', async () => {
    await verifyAccessToken(await token(), team, AUD);
    fetchMock.mockResolvedValue(new Response('down', { status: 500 }));
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 61 * 60 * 1000);
      expect(await verifyAccessToken(await token(), team, AUD)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects when the keys can’t be fetched at all', async () => {
    fetchMock.mockResolvedValue(new Response('down', { status: 500 }));
    expect(await verifyAccessToken(await token(), team, AUD)).toBe(false);
  });

  it.each([
    ['the wrong issuer', { iss: 'https://evil.cloudflareaccess.com' }, {}],
    ['the wrong audience', { aud: ['other'] }, {}],
    ['an expired token', { exp: now() - 10 }, {}],
    ['no expiry', { exp: undefined }, {}],
    ['a token not valid yet', { nbf: now() + 3600 }, {}],
    ['another algorithm', {}, { alg: 'HS256' }],
    ['no key id', {}, { kid: undefined }],
  ])('rejects %s', async (_what, payload, header) => {
    expect(await verifyAccessToken(await token(payload, header), team, AUD)).toBe(false);
  });

  it('allows a little clock skew on nbf', async () => {
    expect(await verifyAccessToken(await token({ nbf: now() + 30 }), team, AUD)).toBe(true);
  });

  it('rejects a token signed with another key', async () => {
    expect(await verifyAccessToken(await token({}, {}, otherKeys.privateKey), team, AUD)).toBe(false);
  });

  it('rejects malformed tokens', async () => {
    expect(await verifyAccessToken('not-a-jwt', team, AUD)).toBe(false);
    expect(await verifyAccessToken('a.b.c', team, AUD)).toBe(false);
  });
});

describe('isAuthorizedAdmin', () => {
  const env = (vars: Record<string, string> = {}) => vars as unknown as Env;
  const req = (url: string, headers: Record<string, string> = {}) => new Request(url, { headers });

  it('allows only localhost when Access isn’t configured', async () => {
    expect(await isAuthorizedAdmin(req('http://localhost:5173/api/admin/state'), env())).toBe(true);
    expect(await isAuthorizedAdmin(req('http://127.0.0.1/api/admin/state'), env())).toBe(true);
    expect(await isAuthorizedAdmin(req('http://[::1]/api/admin/state'), env())).toBe(true);
    expect(await isAuthorizedAdmin(req('https://repos.example.com/api/admin/state'), env())).toBe(false);
    // Half-configured counts as not configured.
    expect(await isAuthorizedAdmin(req('https://repos.example.com/'), env({ ACCESS_TEAM_DOMAIN: team }))).toBe(false);
  });

  it('requires a valid token once configured, even on localhost', async () => {
    const configured = env({ ACCESS_TEAM_DOMAIN: ` https://${team}/ `, ACCESS_AUD: ` ${AUD} ` });
    expect(await isAuthorizedAdmin(req('http://localhost/api/admin/state'), configured)).toBe(false);
    const ok = req('https://repos.example.com/api/admin/state', { 'cf-access-jwt-assertion': await token() });
    expect(await isAuthorizedAdmin(ok, configured)).toBe(true);
    const bad = req('https://repos.example.com/api/admin/state', { 'cf-access-jwt-assertion': 'x.y.z' });
    expect(await isAuthorizedAdmin(bad, configured)).toBe(false);
  });
});
