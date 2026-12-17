import type { RequestHandler } from '@builder.io/qwik-city';
import { clearSession, getSessionUser } from '../../../../server/auth';

export const onGet: RequestHandler = async ({ request, url, cookie, headers, json }) => {
  headers.set('Cache-Control', 'no-store');
  try {
    const user = await getSessionUser(cookie);
    if (!user) {
      json(200, { user: null });
      return;
    }

    const host = (request.headers.get('x-forwarded-host') || request.headers.get('host') || url.hostname)
      .split(':')[0]
      .toLowerCase();
    if (host.endsWith('.wharton-aldrick.com') && user.xeon_sub) {
      const xeonUid = cookie.get('xeon_uid')?.value || '';
      if (!xeonUid || xeonUid !== user.xeon_sub) {
        await clearSession(cookie);
        json(200, { user: null, sessionChanged: true });
        return;
      }
    }

    json(200, { user });
  } catch {
    json(200, { user: null });
  }
};
