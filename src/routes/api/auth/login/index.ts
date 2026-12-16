import type { RequestHandler } from '@builder.io/qwik-city';
import { ensureSchema } from '../../../../server/db';
import { createSession, verifyPassword } from '../../../../server/auth';

export const onPost: RequestHandler = async ({ request, cookie, url, json }) => {
  try {
    const body = (await request.json()) as { email?: string; password?: string };
    const email = (body.email || '').trim().toLowerCase();
    const password = body.password || '';

    if (!email || !password) {
      json(400, { error: 'Email et mot de passe requis.' });
      return;
    }

    const pool = await ensureSchema();
    const res = await pool.query<{ id: string; email: string; password_hash: string }>(
      'SELECT id, email, password_hash FROM users WHERE email = $1',
      [email]
    );

    const user = res.rows[0];
    if (!user || !verifyPassword(password, user.password_hash)) {
      json(401, { error: 'Email ou mot de passe incorrect.' });
      return;
    }

    const isHttps =
      url.protocol === 'https:' ||
      request.headers.get('x-forwarded-proto') === 'https';
    await createSession(user.id, cookie, isHttps);

    json(200, { user: { id: user.id, email: user.email } });
  } catch (err: any) {
    json(500, { error: err?.message || 'Erreur serveur lors de la connexion.' });
  }
};
