// RSA keys and JWTs made on the fly, so no key material is checked in.

const rsa = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } as const;

export async function rsaKeyPair(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(
    { ...rsa, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) },
    true,
    ['sign', 'verify'],
  ) as Promise<CryptoKeyPair>;
}

const b64 = (bytes: ArrayBuffer | Uint8Array) => Buffer.from(bytes as ArrayBuffer).toString('base64');
export const b64url = (data: string | ArrayBuffer | Uint8Array) =>
  (typeof data === 'string' ? Buffer.from(data) : Buffer.from(data as ArrayBuffer)).toString('base64url');

/** The private key as a PKCS#8 PEM, as `npm run setup:github` stores it. */
export async function pkcs8Pem(key: CryptoKey): Promise<string> {
  const body = b64(await crypto.subtle.exportKey('pkcs8', key)).replace(/.{64}/g, '$&\n');
  return `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----\n`;
}

export async function signJwt(header: object, payload: object, key: CryptoKey): Promise<string> {
  const unsigned = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const sig = await crypto.subtle.sign(rsa.name, key, new TextEncoder().encode(unsigned));
  return `${unsigned}.${b64url(sig)}`;
}

export function decodeJwt(token: string): { header: any; payload: any } {
  const [h, p] = token.split('.');
  return {
    header: JSON.parse(Buffer.from(h, 'base64url').toString()),
    payload: JSON.parse(Buffer.from(p, 'base64url').toString()),
  };
}

export async function verifyJwt(token: string, key: CryptoKey): Promise<boolean> {
  const [h, p, s] = token.split('.');
  return crypto.subtle.verify(rsa.name, key, Buffer.from(s, 'base64url'), new TextEncoder().encode(`${h}.${p}`));
}
