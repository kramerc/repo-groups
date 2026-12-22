// Receives GitHub App webhooks so new, renamed, deleted or re-scoped repos show
// up right away instead of at the next scheduled sync.
//
// Every delivery is checked against GITHUB_WEBHOOK_SECRET (the X-Hub-Signature-256
// header). This route is outside Cloudflare Access on purpose: GitHub can't sign in.

const encoder = new TextEncoder();

/** Events that can change which repos exist or what they look like. */
const SYNC_EVENTS = new Set([
  'repository', // created, deleted, renamed, transferred, archived, publicized, privatized, edited
  'installation_repositories', // repos added to or removed from the installation
  'installation', // installed, uninstalled, suspended, permissions accepted
]);

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Constant-time check of GitHub's HMAC-SHA256 signature over the raw body. */
export async function verifySignature(secret: string, body: ArrayBuffer, header: string | null): Promise<boolean> {
  if (!secret || !header?.startsWith('sha256=')) return false;
  const sig = hexToBytes(header.slice('sha256='.length));
  if (!sig || sig.length !== 32) return false;
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, sig, body);
}

export type WebhookOutcome =
  | { status: 401 | 503; message: string }
  | { status: 200; message: string; sync: boolean };

export async function handleWebhook(req: Request, secret: string | undefined): Promise<WebhookOutcome> {
  if (!secret) return { status: 503, message: 'Webhook secret not configured.' };
  const body = await req.arrayBuffer();
  if (!(await verifySignature(secret, body, req.headers.get('x-hub-signature-256')))) {
    return { status: 401, message: 'Bad signature.' };
  }
  const event = req.headers.get('x-github-event') ?? '';
  if (event === 'ping') return { status: 200, message: 'pong', sync: false };
  if (SYNC_EVENTS.has(event)) return { status: 200, message: `Syncing after ${event} event.`, sync: true };
  return { status: 200, message: `Ignored ${event} event.`, sync: false };
}
