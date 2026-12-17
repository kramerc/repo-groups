// Checks that an admin request was signed in through Cloudflare Access.
//
// Access already blocks /admin and /api/admin at Cloudflare's edge. This is a
// second lock: if the Access rule were ever removed or mistyped, the Worker
// still refuses admin requests that don't carry a valid Access token.
//
// Settings (see cloudflare.config.ts):
//   ACCESS_TEAM_DOMAIN  e.g. "yourteam.cloudflareaccess.com"
//   ACCESS_AUD          the Access application's "Application Audience (AUD) tag"
// Without them, admin requests are allowed only from this machine (localhost).

interface Jwk extends JsonWebKey {
  kid: string;
}

const keyCache = new Map<string, { keys: Map<string, CryptoKey>; fetchedAt: number }>();
const KEY_TTL_MS = 60 * 60 * 1000;

function b64urlDecode(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

const decodeJson = (s: string) => JSON.parse(new TextDecoder().decode(b64urlDecode(s)));

async function signingKey(team: string, kid: string): Promise<CryptoKey | null> {
  let entry = keyCache.get(team);
  const stale = !entry || Date.now() - entry.fetchedAt > KEY_TTL_MS;
  // Refetch when stale, or when the key id is unknown (Access rotates keys).
  if (stale || !entry!.keys.has(kid)) {
    const res = await fetch(`https://${team}/cdn-cgi/access/certs`);
    if (!res.ok) return entry?.keys.get(kid) ?? null;
    const { keys } = (await res.json()) as { keys: Jwk[] };
    const imported = new Map<string, CryptoKey>();
    for (const jwk of keys) {
      imported.set(
        jwk.kid,
        await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']),
      );
    }
    entry = { keys: imported, fetchedAt: Date.now() };
    keyCache.set(team, entry);
  }
  return entry!.keys.get(kid) ?? null;
}

export async function verifyAccessToken(token: string, team: string, aud: string): Promise<boolean> {
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    const header = decodeJson(parts[0]) as { alg?: string; kid?: string };
    const payload = decodeJson(parts[1]) as { iss?: string; aud?: string | string[]; exp?: number; nbf?: number };
    if (header.alg !== 'RS256' || !header.kid) return false;

    const now = Math.floor(Date.now() / 1000);
    const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (payload.iss !== `https://${team}`) return false;
    if (!audiences.includes(aud)) return false;
    if (!payload.exp || payload.exp < now) return false;
    if (payload.nbf && payload.nbf > now + 60) return false;

    const key = await signingKey(team, header.kid);
    if (!key) return false;
    return await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      b64urlDecode(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
    );
  } catch {
    return false;
  }
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export async function isAuthorizedAdmin(req: Request, env: Env): Promise<boolean> {
  const e = env as unknown as Record<string, string | undefined>;
  const team = e.ACCESS_TEAM_DOMAIN?.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const aud = e.ACCESS_AUD?.trim();

  if (!team || !aud) {
    // Not configured: fail closed everywhere except local development.
    return LOCAL_HOSTS.has(new URL(req.url).hostname);
  }
  const token = req.headers.get('cf-access-jwt-assertion');
  return !!token && verifyAccessToken(token, team, aud);
}
