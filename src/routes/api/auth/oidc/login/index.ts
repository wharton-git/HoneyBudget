import type { RequestHandler } from '@builder.io/qwik-city';
import { createAuthorizeRedirect } from '../../../../../server/oidc';

export const onGet: RequestHandler = async ({ request, cookie, url, redirect, json }) => {
  const isHttps =
    url.protocol === 'https:' ||
    request.headers.get('x-forwarded-proto') === 'https';

  const host = request.headers.get('x-forwarded-host') || request.headers.get('host') || url.host;
  const proto = isHttps ? 'https' : 'http';
  const origin = `${proto}://${host}`;

  const returnTo = url.searchParams.get('return_to') || '/';
  let target = '';
  try {
    target = createAuthorizeRedirect(cookie, isHttps, origin, returnTo);
  } catch (err: any) {
    json(500, { error: err?.message || 'OIDC configuration error' });
    return;
  }
  throw redirect(302, target);
};
