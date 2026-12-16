import type { RequestHandler } from '@builder.io/qwik-city';
import { ensureSchema } from '../../../server/db';

export const onGet: RequestHandler = async ({ json }) => {
  try {
    const pool = await ensureSchema();
    await pool.query('SELECT 1');
    json(200, { ok: true, db: 'connected' });
  } catch (err: any) {
    json(500, { ok: false, error: err?.message || 'Database error' });
  }
};
