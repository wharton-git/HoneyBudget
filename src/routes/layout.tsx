import { component$, Slot, useContextProvider, useStore, useVisibleTask$ } from '@builder.io/qwik';
import { Header } from '../components/layout/Header';
import { Navbar } from '../components/layout/Navbar';
import { SvgIcon } from '../components/icons/SvgIcon';
import { HoneyMascotSvg } from '../components/illustrations/HoneyMascotSvg';
import { I18nContext, type I18nStore, t } from '../i18n/context';
import { db, initDatabase } from '../db';
import { formatOidcError, getCachedUser, getCurrentUser } from '../services/api/auth';
import type { Language } from '../i18n/types';

export default component$(() => {
  const i18nStore = useStore<I18nStore>({
    lang: 'fr',
  });

  useContextProvider(I18nContext, i18nStore);

  const state = useStore({
    baseCurrency: 'MGA',
    ready: false,
    authChecked: false,
    isOnline: true,
    isAuthenticated: false,
    hasPendingSync: false,
    isAutoSyncing: false,
    oidcError: '',
  });

  // Client-side initialization: SW, language, IndexedDB, offline sync
  // eslint-disable-next-line qwik/no-use-visible-task
  useVisibleTask$(async ({ cleanup }) => {
    const savedLang = localStorage.getItem('honey_lang') as Language;
    if (savedLang && (savedLang === 'fr' || savedLang === 'en')) {
      i18nStore.lang = savedLang;
    }
    document.documentElement.lang = i18nStore.lang;

    state.isOnline = navigator.onLine;
    state.hasPendingSync = localStorage.getItem('honeybudget_pending_sync') === '1';

    const params = new URLSearchParams(window.location.search);
    const errParam = params.get('oidc_error');
    const oidcOk = params.get('oidc') === 'ok';
    if (errParam) {
      state.oidcError = formatOidcError(errParam, i18nStore.lang);
      params.delete('oidc_error');
    }
    if (oidcOk) {
      params.delete('oidc');
    }
    if (errParam || oidcOk) {
      const cleanQs = params.toString();
      const nextUrl = window.location.pathname + (cleanQs ? `?${cleanQs}` : '');
      window.history.replaceState({}, '', nextUrl);
    }

    const cachedUser = getCachedUser();
    if (cachedUser) {
      state.isAuthenticated = true;
    }

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch((err) => {
        console.warn('Service worker registration failed:', err);
      });
    }

    await initDatabase();

    const runAutoSync = async () => {
      if (!navigator.onLine) {
        state.isAuthenticated = Boolean(getCachedUser());
        state.authChecked = true;
        return;
      }
      try {
        const user = await getCurrentUser();
        if (!user) {
          state.isAuthenticated = false;
          if (!state.oidcError) {
            const returnTo = window.location.pathname + window.location.search;
            window.location.replace(`/api/auth/oidc/login?return_to=${encodeURIComponent(returnTo)}`);
            return;
          }
          state.authChecked = true;
          return;
        }
        state.isAuthenticated = true;
        state.authChecked = true;

        const { hasPendingSync, syncWithServer, pullRemoteFromServer } = await import(
          '../services/api/sync'
        );
        const { clearLocalUserData } = await import('../db');
        const prevOwner = localStorage.getItem('honeybudget_owner_id');
        if (prevOwner && prevOwner !== user.id) {
          state.isAutoSyncing = true;
          await clearLocalUserData();
          localStorage.setItem('honeybudget_owner_id', user.id);
          await pullRemoteFromServer();
          state.hasPendingSync = hasPendingSync();
        } else {
          if (!prevOwner) {
            localStorage.setItem('honeybudget_owner_id', user.id);
          }
          const txCount = await db.transactions.count();
          if (hasPendingSync() || txCount === 0) {
            state.isAutoSyncing = true;
            if (txCount === 0) {
              await pullRemoteFromServer();
            } else {
              await syncWithServer();
            }
            state.hasPendingSync = hasPendingSync();
          }
        }
      } catch (e) {
        console.warn('Auto-sync check:', e);
        state.authChecked = true;
      } finally {
        state.isAutoSyncing = false;
      }
    };

    await runAutoSync();

    const currentSettings = await db.settings.get('current');
    if (currentSettings) {
      state.baseCurrency = currentSettings.baseCurrency || 'MGA';
      if (!savedLang && currentSettings.language) {
        i18nStore.lang = currentSettings.language;
        document.documentElement.lang = currentSettings.language;
      }
    }

    state.ready = true;

    const onCurrencyChanged = (e: any) => {
      if (e.detail?.baseCurrency) {
        state.baseCurrency = e.detail.baseCurrency;
      }
    };
    const onOnline = () => {
      state.isOnline = true;
      void runAutoSync();
    };
    const onOffline = () => {
      state.isOnline = false;
    };
    const onSyncStatus = () => {
      state.hasPendingSync = localStorage.getItem('honeybudget_pending_sync') === '1';
    };
    const onAuthChanged = (e: any) => {
      state.isAuthenticated = Boolean(e.detail?.user);
    };

    window.addEventListener('honey_currency_changed', onCurrencyChanged);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('honey_sync_status_changed', onSyncStatus);
    window.addEventListener('honey_auth_changed', onAuthChanged);

    cleanup(() => {
      window.removeEventListener('honey_currency_changed', onCurrencyChanged);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('honey_sync_status_changed', onSyncStatus);
      window.removeEventListener('honey_auth_changed', onAuthChanged);
    });
  });

  return (
    <div class="min-h-screen bg-[#FFFDF7] text-[#3B230E] flex flex-col font-sans selection:bg-amber-200 selection:text-amber-950 pb-28">
      <a href="#main-content" class="skip-link">
        {i18nStore.lang === 'fr' ? 'Aller au contenu principal' : 'Skip to main content'}
      </a>
      <Header
        isOnline={state.isOnline}
        isAuthenticated={state.isAuthenticated}
        hasPendingSync={state.hasPendingSync}
        isAutoSyncing={state.isAutoSyncing}
      />
      {!state.isOnline && (
        <div
          role="status"
          class="bg-amber-100 border-b border-amber-300 text-amber-950 text-xs font-semibold px-4 py-1.5 text-center"
        >
          {t(i18nStore.lang, 'currency.offline_warning')}
        </div>
      )}
      <main id="main-content" tabIndex={-1} class="flex-1 max-w-4xl w-full mx-auto p-4 md:p-6 outline-none">
        {!state.authChecked ? (
          <div class="min-h-[60vh] flex items-center justify-center text-sm font-semibold text-[#5C4938]">
            {i18nStore.lang === 'fr' ? 'Vérification de session…' : 'Checking session…'}
          </div>
        ) : state.isAuthenticated ? (
          <Slot />
        ) : (
          <section class="max-w-md mx-auto my-8 bg-white rounded-3xl p-6 border border-amber-200/80 shadow-[0_6px_28px_rgba(120,53,15,0.08)] text-center space-y-5">
            <div class="flex justify-center">
              <HoneyMascotSvg class="w-16 h-16" />
            </div>
            <div class="space-y-1.5">
              <h1 class="text-xl font-extrabold text-amber-950">HoneyBudget</h1>
              <p class="text-xs text-[#5C4938] leading-relaxed">
                {state.isOnline
                  ? i18nStore.lang === 'fr'
                    ? 'Connectez-vous avec votre compte Xeon pour accéder à vos budgets et synchroniser vos données.'
                    : 'Sign in with your Xeon account to access your budgets and sync your data.'
                  : i18nStore.lang === 'fr'
                    ? 'Votre session hors ligne est expirée ou absente. Connectez-vous à Internet pour vous authentifier via Xeon.'
                    : 'Your offline session has expired or is missing. Connect to the Internet to sign in via Xeon.'}
              </p>
            </div>

            {state.oidcError && (
              <div
                role="alert"
                class="rounded-2xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-900"
              >
                {state.oidcError}
              </div>
            )}

            {state.isOnline ? (
              <a
                href={`/api/auth/oidc/login?return_to=${encodeURIComponent(typeof window !== 'undefined' ? window.location.pathname + window.location.search : '/')}`}
                class="w-full min-h-11 inline-flex items-center justify-center gap-2 py-3 px-4 rounded-2xl bg-amber-400 hover:bg-amber-500 text-amber-950 font-extrabold text-sm shadow-sm transition-colors"
              >
                <SvgIcon name="refresh" size={16} />
                <span>
                  {i18nStore.lang === 'fr' ? 'Réessayer' : 'Retry'}
                </span>
              </a>
            ) : (
              <button
                type="button"
                onClick$={() => window.location.reload()}
                class="w-full min-h-11 inline-flex items-center justify-center gap-2 py-3 px-4 rounded-2xl border border-[#8C735B] bg-white hover:bg-amber-50 text-amber-950 font-bold text-sm transition-colors cursor-pointer"
              >
                <SvgIcon name="refresh" size={16} />
                <span>{i18nStore.lang === 'fr' ? 'Réessayer' : 'Retry'}</span>
              </button>
            )}
          </section>
        )}
      </main>
      {state.isAuthenticated && <Navbar />}
    </div>
  );
});
