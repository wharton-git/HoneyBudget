import type { RequestHandler } from '@builder.io/qwik-city';
import { randomUUID } from 'node:crypto';
import { ensureSchema } from '../../../../server/db';
import { createSession, hashPassword } from '../../../../server/auth';

export const onPost: RequestHandler = async ({ request, cookie, url, json }) => {
  try {
    const body = (await request.json()) as { email?: string; password?: string };
    const email = (body.email || '').trim().toLowerCase();
    const password = body.password || '';

    if (!email || !email.includes('@')) {
      json(400, { error: 'Adresse email invalide.' });
      return;
    }
    if (password.length < 6) {
      json(400, { error: 'Le mot de passe doit contenir au moins 6 caractères.' });
      return;
    }

    const pool = await ensureSchema();
    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows.length > 0) {
      json(409, { error: 'Un compte existe déjà avec cet email.' });
      return;
    }

    const userId = randomUUID();
    const pwHash = hashPassword(password);
    await pool.query(
      'INSERT INTO users (id, email, password_hash) VALUES ($1, $2, $3)',
      [userId, email, pwHash]
    );

    const isHttps =
      url.protocol === 'https:' ||
      request.headers.get('x-forwarded-proto') === 'https';
    await createSession(userId, cookie, isHttps);

    json(201, { user: { id: userId, email } });
  } catch (err: any) {
    json(500, { error: err?.message || 'Erreur serveur lors de la création du compte.' });
  }
};
