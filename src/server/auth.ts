import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Cookie } from '@builder.io/qwik-city';
import { ensureSchema } from './db';

export const SESSION_COOKIE_NAME = 'hb_session';
const SESSION_DAYS = 30;

export interface SessionUser {
  id: string;
  email: string;
  xeon_sub: string | null;
  expiresAt: string;
}

export const hashPassword = (password: string): string => {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
};

export const verifyPassword = (password: string, storedHash: string): boolean => {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return timingSafeEqual(derived, storedBuf);
};

export const createSession = async (
  userId: string,
  cookie: Cookie,
  isHttps: boolean
): Promise<string> => {
  const pool = await ensureSchema();
  const token = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);

  await pool.query(
    'INSERT INTO sessions (token, user_id, expires_at) VALUES ($1, $2, $3)',
    [token, userId, expiresAt.toISOString()]
  );

  cookie.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: isHttps,
    expires: expiresAt,
  });

  return token;
};

export const getSessionUser = async (cookie: Cookie): Promise<SessionUser | null> => {
  const token = cookie.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;

  const pool = await ensureSchema();
  const res = await pool.query<{ id: string; email: string; xeon_sub: string | null; expires_at: Date }>(
    `SELECT u.id, u.email, u.xeon_sub, s.expires_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token = $1 AND s.expires_at > NOW()`,
    [token]
  );

  const row = res.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    xeon_sub: row.xeon_sub,
    expiresAt: new Date(row.expires_at).toISOString(),
  };
};

export const clearSession = async (cookie: Cookie): Promise<void> => {
  const token = cookie.get(SESSION_COOKIE_NAME)?.value;
  if (token) {
    const pool = await ensureSchema();
    await pool.query('DELETE FROM sessions WHERE token = $1', [token]);
  }
  cookie.delete(SESSION_COOKIE_NAME, { path: '/' });
};
