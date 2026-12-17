import { createHash, createHmac, createPublicKey, createVerify, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Cookie } from '@builder.io/qwik-city';
import { ensureSchema } from './db';

const TX_COOKIE_NAME = 'hb_oidc_tx';

interface OidcTxPayload {
  state: string;
  nonce: string;
  verifier: string;
  returnTo?: string;
  exp: number;
}

export function sanitizeReturnTo(raw?: string | null): string {
  const val = (raw || '').trim();
  if (!val.startsWith('/') || val.startsWith('//') || val.startsWith('/api/')) {
    return '/';
  }
  return val;
}

interface JwkKey {
  kty: string;
  kid?: string;
  alg?: string;
  n: string;
  e: string;
}

let cachedJwks: { keys: JwkKey[]; fetchedAt: number } | null = null;

export function getXeonConfig() {
  const baseUrl = (process.env.XEON_BASE_URL || 'https://xeon.wharton-aldrick.com').replace(/\/+$/, '');
  const internalUrl = (process.env.XEON_INTERNAL_URL || baseUrl).replace(/\/+$/, '');
  const clientId = process.env.XEON_CLIENT_ID || '';
  const clientSecret = process.env.XEON_CLIENT_SECRET || '';
  const redirectUri = process.env.XEON_REDIRECT_URI || '';
  return { baseUrl, internalUrl, clientId, clientSecret, redirectUri };
}

function getTxSigningKey(): string {
  return process.env.XEON_CLIENT_SECRET || process.env.JWT_SECRET || 'honeybudget-oidc-fallback';
}

function b64url(buf: Buffer): string {
  return buf.toString('base64url');
}

function signPayload(payload: OidcTxPayload): string {
  const body = b64url(Buffer.from(JSON.stringify(payload), 'utf8'));
  const sig = b64url(createHmac('sha256', getTxSigningKey()).update(body).digest());
  return `${body}.${sig}`;
}

function verifyPayload(raw: string): OidcTxPayload | null {
  const parts = raw.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = b64url(createHmac('sha256', getTxSigningKey()).update(body).digest());
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as OidcTxPayload;
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function createAuthorizeRedirect(
  cookie: Cookie,
  isHttps: boolean,
  origin: string,
  returnTo = '/'
): string {
  const cfg = getXeonConfig();
  if (!cfg.clientId) {
    throw new Error('oidc_not_configured');
  }
  const redirectUri = cfg.redirectUri || `${origin}/api/auth/oidc/callback`;
  const state = b64url(randomBytes(16));
  const nonce = b64url(randomBytes(16));
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash('sha256').update(verifier).digest());

  const txValue = signPayload({
    state,
    nonce,
    verifier,
    returnTo: sanitizeReturnTo(returnTo),
    exp: Date.now() + 5 * 60 * 1000,
  });

  cookie.set(TX_COOKIE_NAME, txValue, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: isHttps,
    maxAge: 300,
  });

  const authUrl = new URL(`${cfg.baseUrl}/oauth/authorize`);
  authUrl.searchParams.set('client_id', cfg.clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'openid profile email');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('nonce', nonce);
  authUrl.searchParams.set('code_challenge', challenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  return authUrl.toString();
}

export function readAndClearTxCookie(cookie: Cookie): OidcTxPayload | null {
  const raw = cookie.get(TX_COOKIE_NAME)?.value;
  cookie.delete(TX_COOKIE_NAME, { path: '/' });
  if (!raw) return null;
  return verifyPayload(raw);
}

async function fetchJwks(baseUrl: string, force = false): Promise<JwkKey[]> {
  if (!force && cachedJwks && Date.now() - cachedJwks.fetchedAt < 5 * 60 * 1000) {
    return cachedJwks.keys;
  }
  const res = await fetch(`${baseUrl}/oauth/jwks.json`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`JWKS fetch failed (${res.status})`);
  const data = (await res.json()) as { keys?: JwkKey[] };
  const keys = Array.isArray(data.keys) ? data.keys : [];
  cachedJwks = { keys, fetchedAt: Date.now() };
  return keys;
}

export async function verifyIdToken(
  idToken: string,
  expectedIssuer: string,
  expectedAudience: string,
  expectedNonce: string,
  jwksBaseUrl = expectedIssuer
): Promise<{ sub: string; email: string; email_verified?: boolean; name?: string; role?: string }> {
  const segments = idToken.split('.');
  if (segments.length !== 3) throw new Error('Malformed id_token');
  const [headerB64, payloadB64, sigB64] = segments;
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as { alg?: string; kid?: string };
  if (header.alg !== 'RS256') throw new Error('Unsupported id_token algorithm');

  let keys = await fetchJwks(jwksBaseUrl);
  let jwk = keys.find((k) => k.kty === 'RSA' && (!header.kid || k.kid === header.kid));
  if (!jwk) {
    keys = await fetchJwks(jwksBaseUrl, true);
    jwk = keys.find((k) => k.kty === 'RSA' && (!header.kid || k.kid === header.kid));
  }
  if (!jwk) throw new Error('No matching JWKS key found');

  const pubKey = createPublicKey({ key: jwk as any, format: 'jwk' });
  const verifier = createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  const ok = verifier.verify(pubKey, Buffer.from(sigB64, 'base64url'));
  if (!ok) throw new Error('Invalid id_token signature');

  const claims = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
    iss?: string;
    aud?: string | string[];
    exp?: number;
    nonce?: string;
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    role?: string;
  };

  if (claims.iss !== expectedIssuer) throw new Error('Invalid issuer');
  const audOk = Array.isArray(claims.aud) ? claims.aud.includes(expectedAudience) : claims.aud === expectedAudience;
  if (!audOk) throw new Error('Invalid audience');
  if (!claims.exp || Math.floor(Date.now() / 1000) >= claims.exp) throw new Error('Expired id_token');
  if (expectedNonce && claims.nonce !== expectedNonce) throw new Error('Invalid nonce');
  if (!claims.sub || !claims.email) throw new Error('Missing sub or email claim');

  return {
    sub: claims.sub,
    email: claims.email.trim().toLowerCase(),
    email_verified: claims.email_verified,
    name: claims.name,
    role: claims.role,
  };
}

export async function upsertUserFromXeon(sub: string, email: string): Promise<{ id: string; email: string }> {
  const pool = await ensureSchema();
  const normalizedEmail = email.trim().toLowerCase();

  const bySub = await pool.query<{ id: string; email: string }>(
    'SELECT id, email FROM users WHERE xeon_sub = $1',
    [sub]
  );
  if (bySub.rows[0]) {
    if (bySub.rows[0].email !== normalizedEmail) {
      await pool.query('UPDATE users SET email = $1 WHERE id = $2', [normalizedEmail, bySub.rows[0].id]);
    }
    return { id: bySub.rows[0].id, email: normalizedEmail };
  }

  const byEmail = await pool.query<{ id: string; email: string }>(
    'SELECT id, email FROM users WHERE LOWER(email) = $1',
    [normalizedEmail]
  );
  if (byEmail.rows[0]) {
    await pool.query('UPDATE users SET xeon_sub = $1 WHERE id = $2', [sub, byEmail.rows[0].id]);
    return { id: byEmail.rows[0].id, email: byEmail.rows[0].email };
  }

  const id = randomUUID();
  await pool.query(
    'INSERT INTO users (id, email, xeon_sub) VALUES ($1, $2, $3)',
    [id, normalizedEmail, sub]
  );
  return { id, email: normalizedEmail };
}
