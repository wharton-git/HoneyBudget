import type { RequestHandler } from '@builder.io/qwik-city';
import { clearSession } from '../../../../server/auth';

export const onPost: RequestHandler = async ({ cookie, json }) => {
  await clearSession(cookie);
  json(200, { ok: true });
};
