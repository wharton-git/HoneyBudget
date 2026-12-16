import type { RequestHandler } from '@builder.io/qwik-city';
import { getSessionUser } from '../../../../server/auth';

export const onGet: RequestHandler = async ({ cookie, json }) => {
  try {
    const user = await getSessionUser(cookie);
    json(200, { user });
  } catch {
    json(200, { user: null });
  }
};
