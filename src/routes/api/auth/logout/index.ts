import type { RequestHandler } from '@builder.io/qwik-city';
import { clearSession } from '../../../../server/auth';

export const onPost: RequestHandler = async ({ cookie, json }) => {
  await clearSession(cookie);
  const baseUrl = (process.env.XEON_BASE_URL || 'https://xeon.wharton-aldrick.com').replace(/\/+$/, '');
  json(200, { ok: true, logoutUrl: `${baseUrl}/oauth/logout` });
};
