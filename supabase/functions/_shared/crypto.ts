// Ambiguity-free 32-character alphabet (omits 0/O and 1/I/L).
// Final production alphabet and numeric rate limits remain configurable until owner sign-off.
export const ACCESS_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const ACCESS_CODE_LENGTH = 8;

const CODE_PBKDF2_ITERATIONS = 100_000;
const encoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function getAccessCodePepper(): string {
  const pepper = Deno.env.get('ACCESS_CODE_PEPPER')?.trim();
  if (!pepper || pepper.length < 16) {
    throw new Error('Server secret ACCESS_CODE_PEPPER must be configured (min 16 characters)');
  }
  return pepper;
}

export function generateSharedAccessCode(): string {
  const alphabetLen = ACCESS_CODE_ALPHABET.length; // 32
  const maxValidByte = Math.floor(256 / alphabetLen) * alphabetLen; // 256 (exact multiple)
  const chars: string[] = [];
  const buf = new Uint8Array(16);

  while (chars.length < ACCESS_CODE_LENGTH) {
    crypto.getRandomValues(buf);
    for (const byte of buf) {
      if (byte < maxValidByte) {
        chars.push(ACCESS_CODE_ALPHABET[byte % alphabetLen]);
        if (chars.length === ACCESS_CODE_LENGTH) {
          break;
        }
      }
    }
  }

  return chars.join('');
}

export function normalizeSharedAccessCode(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const normalized = raw.trim().toUpperCase();
  if (normalized.length !== ACCESS_CODE_LENGTH) {
    return null;
  }
  for (const ch of normalized) {
    if (!ACCESS_CODE_ALPHABET.includes(ch)) {
      return null;
    }
  }
  return normalized;
}

async function hmacSha256(keyString: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(keyString),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return new Uint8Array(sig);
}

export async function hashSharedAccessCode(normalizedCode: string): Promise<string> {
  const pepper = getAccessCodePepper();
  const salt = await hmacSha256(pepper, `mystery-rooms-code-v1:${normalizedCode}`);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(normalizedCode),
    { name: 'PBKDF2' },
    false,
    ['deriveBits'],
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt,
      iterations: CODE_PBKDF2_ITERATIONS,
    },
    keyMaterial,
    256,
  );
  return `v1$pbkdf2-sha256$${CODE_PBKDF2_ITERATIONS}$${toHex(new Uint8Array(derived))}`;
}

export function generateClaimSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

export async function hashClaimSecret(claimSecret: string): Promise<string> {
  const pepper = getAccessCodePepper();
  const mac = await hmacSha256(pepper, `mystery-rooms-claim-v1:${claimSecret}`);
  return `v1$hmac-sha256$${toHex(mac)}`;
}

export async function hashClientIp(req: Request): Promise<string> {
  const pepper = getAccessCodePepper();
  const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const realIp = req.headers.get('cf-connecting-ip') ?? req.headers.get('x-real-ip') ?? forwarded ?? 'unknown';
  const mac = await hmacSha256(pepper, `mystery-rooms-ip-v1:${realIp}`);
  return toHex(mac).slice(0, 32);
}

export function isUuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  );
}
