import type { RequestHandler } from '@builder.io/qwik-city';
import { createAuthorizeRedirect } from '../../../../../server/oidc';

export const onGet: RequestHandler = async ({ request, cookie, url, redirect, json }) => {
  const isHttps =
    url.protocol === 'https:' ||
    request.headers.get('x-forwarded-proto') === 'https';

  const host = request.headers.get('x-forwarded-host') || request.headers.get('host') || url.host;
  const proto = isHttps ? 'https' : 'http';
  const origin = `${proto}://${host}`;

  try {
    const target = createAuthorizeRedirect(cookie, isHttps, origin);
    throw redirect(302, target);
  } catch (err: any) {
    if (err?.status === 302) throw err;
    json(500, { error: err?.message || 'OIDC configuration error' });
  }
};
