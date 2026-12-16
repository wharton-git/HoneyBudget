export interface ApiUser {
  id: string;
  email: string;
}

const CACHED_USER_KEY = 'honeybudget_cached_user';
const AUTH_EVENT = 'honey_auth_changed';

const setCachedUser = (user: ApiUser | null) => {
  if (typeof window === 'undefined') return;
  if (user) {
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
    return raw ? (JSON.parse(raw) as ApiUser) : null;
  } catch {
    return null;
  }
};

export const signUpWithEmail = async (email: string, password: string) => {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Inscription impossible.');
  }
  setCachedUser(data.user);
  return data;
};

export const signInWithEmail = async (email: string, password: string) => {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Connexion impossible.');
  }
  setCachedUser(data.user);
  return data;
};

export const signOutUser = async () => {
  try {
    await fetch('/api/auth/logout', { method: 'POST' });
  } catch {
    // Offline signout clears local cached session gracefully
  }
  setCachedUser(null);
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
    if (user) {
      localStorage.setItem(CACHED_USER_KEY, JSON.stringify(user));
    } else {
      localStorage.removeItem(CACHED_USER_KEY);
    }
    return user;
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
