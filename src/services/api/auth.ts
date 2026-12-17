export interface ApiUser {
  id: string;
  email: string;
  xeon_sub?: string | null;
  expiresAt?: string;
}

const CACHED_USER_KEY = 'honeybudget_cached_user';
const AUTH_EVENT = 'honey_auth_changed';

const isSessionExpired = (user: ApiUser | null): boolean => {
  if (!user || !user.expiresAt) return true;
  const expMs = Date.parse(user.expiresAt);
  return Number.isNaN(expMs) || Date.now() >= expMs;
};

const setCachedUser = (user: ApiUser | null) => {
  if (typeof window === 'undefined') return;
  if (user && !isSessionExpired(user)) {
    localStorage.setItem(CACHED_USER_KEY, JSON.stringify(user));
  } else {
    localStorage.removeItem(CACHED_USER_KEY);
  }
  window.dispatchEvent(new CustomEvent(AUTH_EVENT, { detail: { user } }));
};

export const getCachedUser = (): ApiUser | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(CACHED_USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ApiUser;
    if (isSessionExpired(parsed)) {
      localStorage.removeItem(CACHED_USER_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
};

export const formatOidcError = (code: string, lang: 'fr' | 'en' = 'fr'): string => {
  switch (code) {
    case 'account_banned':
      return lang === 'fr'
        ? 'Votre compte Xeon est suspendu.'
        : 'Your Xeon account is suspended.';
    case 'app_banned':
      return lang === 'fr'
        ? 'Votre accès à HoneyBudget a été restreint par un administrateur Xeon.'
        : 'Your access to HoneyBudget has been restricted by a Xeon administrator.';
    case 'invalid_state':
      return lang === 'fr'
        ? 'Session de connexion expirée. Veuillez réessayer.'
        : 'Login session expired. Please try again.';
    default:
      return lang === 'fr'
        ? 'Impossible de finaliser la connexion via Xeon.'
        : 'Unable to complete Xeon login.';
  }
};

export const signOutUser = async () => {
  let logoutUrl = 'https://xeon.wharton-aldrick.com/oauth/logout';
  try {
    const res = await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    if (res.ok) {
      const data = (await res.json().catch(() => ({}))) as { logoutUrl?: string };
      if (data.logoutUrl) logoutUrl = data.logoutUrl;
    }
  } catch {
    // Offline signout clears local cached session gracefully
  }
  try {
    const { clearLocalUserData } = await import('../../db');
    await clearLocalUserData();
  } catch {
    // ignore indexeddb cleanup errors
  }
  setCachedUser(null);
  if (typeof window !== 'undefined' && navigator.onLine) {
    (window.top || window).location.href = logoutUrl;
  }
};

export const getCurrentUser = async (): Promise<ApiUser | null> => {
  if (typeof window === 'undefined') return null;
  if (!navigator.onLine) {
    return getCachedUser();
  }
  try {
    const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
    if (!res.ok) return getCachedUser();
    const data = await res.json();
    const user = (data.user as ApiUser | null) ?? null;
    if (user && !isSessionExpired(user)) {
      localStorage.setItem(CACHED_USER_KEY, JSON.stringify(user));
      return user;
    }
    localStorage.removeItem(CACHED_USER_KEY);
    return null;
  } catch {
    return getCachedUser();
  }
};

export const subscribeToAuthChanges = (
  callback: (user: ApiUser | null) => void
) => {
  if (typeof window === 'undefined') return { unsubscribe: () => {} };
  const handler = (e: Event) => {
    const custom = e as CustomEvent<{ user: ApiUser | null }>;
    callback(custom.detail?.user ?? null);
  };
  window.addEventListener(AUTH_EVENT, handler);
  return {
    unsubscribe: () => window.removeEventListener(AUTH_EVENT, handler),
  };
};
