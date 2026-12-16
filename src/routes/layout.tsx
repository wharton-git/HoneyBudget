import { component$, Slot, useContextProvider, useStore, useVisibleTask$ } from '@builder.io/qwik';
import { Header } from '../components/layout/Header';
import { Navbar } from '../components/layout/Navbar';
import { I18nContext, type I18nStore, t } from '../i18n/context';
import { db, initDatabase } from '../db';
import type { Language } from '../i18n/types';

export default component$(() => {
  const i18nStore = useStore<I18nStore>({
    lang: 'fr',
  });

  useContextProvider(I18nContext, i18nStore);

  const state = useStore({
    baseCurrency: 'MGA',
    ready: false,
    isOnline: true,
    isAuthenticated: false,
    hasPendingSync: false,
    isAutoSyncing: false,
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

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch((err) => {
        console.warn('Service worker registration failed:', err);
      });
    }

    await initDatabase();

    const runAutoSync = async () => {
      if (!navigator.onLine) return;
      try {
        const { getCurrentUser } = await import('../services/api/auth');
        const user = await getCurrentUser();
        state.isAuthenticated = Boolean(user);
        if (!user) return;

        const { hasPendingSync, syncWithServer, pullRemoteFromServer } = await import(
          '../services/api/sync'
        );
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
      } catch (e) {
        console.warn('Auto-sync check:', e);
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
        <Slot />
      </main>
      <Navbar />
    </div>
  );
});
