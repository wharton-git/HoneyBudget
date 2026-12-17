import { timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from '@builder.io/qwik-city';
import { ensureSchema } from '../../../../../server/db';

export const onPost: RequestHandler = async ({ request, json }) => {
  const expected = (process.env.XEON_SLO_SECRET || '').trim();
  const got = (request.headers.get('x-xeon-slo-secret') || '').trim();
  if (!expected || !got) {
    json(401, { error: 'unauthorized' });
    return;
  }
  const a = Buffer.from(got);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    json(401, { error: 'unauthorized' });
    return;
  }

  let body: { xeon_sub?: string } = {};
  try {
    body = (await request.json()) as { xeon_sub?: string };
  } catch {
    json(400, { error: 'invalid_json' });
    return;
  }

  const xeonSub = (body.xeon_sub || '').trim();
  if (!xeonSub) {
    json(400, { error: 'missing_xeon_sub' });
    return;
  }

  const pool = await ensureSchema();
  await pool.query(
    `DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE xeon_sub = $1)`,
    [xeonSub]
  );
  json(200, { ok: true });
};
