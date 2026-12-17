import type { RequestHandler } from '@builder.io/qwik-city';
import { clearSession, createSession } from '../../../../../server/auth';
import {
  getXeonConfig,
  readAndClearTxCookie,
  sanitizeReturnTo,
  upsertUserFromXeon,
  verifyIdToken,
} from '../../../../../server/oidc';

export const onGet: RequestHandler = async ({ request, cookie, url, redirect }) => {
  const isHttps =
    url.protocol === 'https:' ||
    request.headers.get('x-forwarded-proto') === 'https';
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host') || url.host;
  const origin = `${isHttps ? 'https' : 'http'}://${host}`;

  const failRedirect = (reason: string) => {
    throw redirect(302, `/?oidc_error=${encodeURIComponent(reason)}`);
  };

  const errParam = url.searchParams.get('error');
  if (errParam) {
    const desc = url.searchParams.get('error_description') || errParam;
    failRedirect(desc);
  }

  const code = url.searchParams.get('code') || '';
  const state = url.searchParams.get('state') || '';
  const tx = readAndClearTxCookie(cookie);
  if (!tx || !code || !state || tx.state !== state) {
    failRedirect('invalid_state');
  }

  const cfg = getXeonConfig();
  const redirectUri = cfg.redirectUri || `${origin}/api/auth/oidc/callback`;

  const safeReturnTo = sanitizeReturnTo(tx!.returnTo);
  const appendOidcOk = (path: string) => (path.includes('?') ? `${path}&oidc=ok` : `${path}?oidc=ok`);
  let redirectTarget = appendOidcOk(safeReturnTo);
  try {
    const form = new URLSearchParams();
    form.set('grant_type', 'authorization_code');
    form.set('code', code);
    form.set('redirect_uri', redirectUri);
    form.set('client_id', cfg.clientId);
    if (cfg.clientSecret) form.set('client_secret', cfg.clientSecret);
    form.set('code_verifier', tx!.verifier);

    const tokenRes = await fetch(`${cfg.internalUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(8000),
    });

    const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
      id_token?: string;
      error?: string;
      error_description?: string;
    };

    if (!tokenRes.ok || !tokenJson.id_token) {
      redirectTarget = `/?oidc_error=${encodeURIComponent(tokenJson.error || 'token_exchange_failed')}`;
    } else {
      const claims = await verifyIdToken(
        tokenJson.id_token,
        cfg.baseUrl,
        cfg.clientId,
        tx!.nonce,
        cfg.internalUrl
      );

      const localUser = await upsertUserFromXeon(claims.sub, claims.email);
      await clearSession(cookie);
      await createSession(localUser.id, cookie, isHttps);
    }
  } catch (err: any) {
    console.error('[HoneyBudget] OIDC callback error:', err);
    redirectTarget = '/?oidc_error=oidc_failed';
  }
  throw redirect(302, redirectTarget);
};
