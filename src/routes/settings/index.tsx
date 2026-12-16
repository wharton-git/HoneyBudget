import { component$, useStore, useVisibleTask$, $ } from '@builder.io/qwik';
import type { DocumentHead } from '@builder.io/qwik-city';
import { useI18n, t, translate } from '../../i18n/context';
import { SvgIcon } from '../../components/icons/SvgIcon';
import { HoneyMascotSvg } from '../../components/illustrations/HoneyMascotSvg';
import { db, initDatabase } from '../../db';

import {
  SUPPORTED_CURRENCIES,
  fetchLiveRates,
  convertCurrency,
  getCurrencyDecimals,
} from '../../services/currency/ratesService';
import {
  exportLocalBackup,
  restoreBackupData,
  decryptData,
} from '../../services/backup/driveSync';
import {
  getCurrentUser,
  signInWithEmail,
  signUpWithEmail,
  signOutUser,
  subscribeToAuthChanges,
} from '../../services/api/auth';
import {
  syncWithServer,
  pushLocalToServer,
  pullRemoteFromServer,
  getLastSyncTime,
} from '../../services/api/sync';

export default component$(() => {
  const { lang, setLang$ } = useI18n();

  const state = useStore({
    lang,
    baseCurrency: 'MGA',
    previousBaseCurrency: 'MGA',
    rates: {} as Record<string, number>,
    lastRatesUpdate: '',
    passphrase: '',
    statusMessage: '',
    statusType: 'success' as 'success' | 'error',
    isUpdatingRates: false,
    restorePassphrase: '',
    showRestorePassModal: false,
    showResetModal: false,
    pendingEncryptedContent: '',
    userId: '',
    userEmail: '',
    authEmail: '',
    authPassword: '',
    authMode: 'signin' as 'signin' | 'signup',
    isAuthLoading: false,
    isSyncing: false,
    lastSyncTime: '',
  });

  const loadSettings$ = $(async () => {
    const currentSettings = await db.settings.get('current');
    if (currentSettings) {
      const cur = currentSettings.baseCurrency || 'MGA';
      state.baseCurrency = cur;
      state.previousBaseCurrency = cur;
      state.rates = currentSettings.rates || {};
      state.lastRatesUpdate = currentSettings.lastRatesUpdate || '';
    }
  });

  const checkAuth$ = $(async () => {
    const user = await getCurrentUser();
    if (user) {
      state.userId = user.id;
      state.userEmail = user.email || '';
    } else {
      state.userId = '';
      state.userEmail = '';
    }
    state.lastSyncTime = getLastSyncTime() || '';
  });

  // eslint-disable-next-line qwik/no-use-visible-task
  useVisibleTask$(async ({ cleanup }) => {
    state.lang = lang;
    await loadSettings$();
    await checkAuth$();

    const sub = subscribeToAuthChanges((user) => {
      if (user) {
        state.userId = user.id;
        state.userEmail = user.email || '';
      } else {
        state.userId = '';
        state.userEmail = '';
      }
    });

    cleanup(() => {
      sub.unsubscribe();
    });
  });

  const handleBaseCurrencyChange$ = $(async (newCur: string) => {
    state.previousBaseCurrency = state.baseCurrency;
    state.baseCurrency = newCur;
    await db.settings.update('current', { baseCurrency: newCur });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('honey_currency_changed', { detail: { baseCurrency: newCur } })
      );
    }
    state.statusMessage = `${translate(state.lang, 'currency.base_currency')} : ${newCur}`;
    state.statusType = 'success';
  });

  const handleConvertBudgets$ = $(async () => {
    const sourceCurrency = state.previousBaseCurrency || 'MGA';
    const cats = await db.categories.toArray();
    for (const cat of cats) {
      if (cat.budgetLimit > 0) {
        const converted = convertCurrency(
          cat.budgetLimit,
          sourceCurrency,
          state.baseCurrency,
          state.rates
        );
        const decimals = getCurrencyDecimals(state.baseCurrency);
        const rounded =
          decimals === 0 ? Math.round(converted) : Math.round(converted * 100) / 100;
        await db.categories.update(cat.id!, { budgetLimit: rounded });
      }
    }
    state.previousBaseCurrency = state.baseCurrency;
    state.statusMessage = translate(state.lang, 'settings.budgets_converted_success');
    state.statusType = 'success';
  });

  const handleRefreshRates$ = $(async () => {
    state.isUpdatingRates = true;
    state.statusMessage = '';
    try {
      const liveRates = await fetchLiveRates();
      if (liveRates) {
        state.rates = liveRates;
        const now = new Date().toISOString();
        state.lastRatesUpdate = now;
        await db.settings.update('current', {
          rates: liveRates,
          lastRatesUpdate: now,
        });
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('honey_currency_changed', {
              detail: { baseCurrency: state.baseCurrency },
            })
          );
        }
        state.statusMessage = translate(state.lang, 'settings.rates_refresh_success');
        state.statusType = 'success';
      } else {
        state.statusMessage = translate(state.lang, 'settings.rates_offline_warning');
        state.statusType = 'error';
      }
    } catch (e) {
      console.error(e);
      state.statusMessage = translate(state.lang, 'settings.rates_fetch_error');
      state.statusType = 'error';
    } finally {
      state.isUpdatingRates = false;
    }
  });

  const handleConfirmResetAppData$ = $(async () => {
    await initDatabase(true);
    await loadSettings$();
    state.showResetModal = false;
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('honey_currency_changed', {
          detail: { baseCurrency: state.baseCurrency },
        })
      );
    }
    state.statusMessage = translate(state.lang, 'settings.reset_success');
    state.statusType = 'success';
  });

  const handleSignIn$ = $(async () => {
    if (!state.authEmail || !state.authPassword) {
      state.statusMessage = translate(state.lang, 'settings.auth_credentials_required');
      state.statusType = 'error';
      return;
    }
    state.isAuthLoading = true;
    state.statusMessage = '';
    try {
      const res = await signInWithEmail(state.authEmail, state.authPassword);
      if (res.user) {
        state.userId = res.user.id;
        state.userEmail = res.user.email || '';
        state.statusMessage = `${translate(state.lang, 'settings.signed_in_as')} ${res.user.email}`;
        state.statusType = 'success';
        state.isSyncing = true;
        try {
          const syncRes = await syncWithServer();
          state.lastSyncTime = syncRes.timestamp;
          state.statusMessage = translate(state.lang, 'settings.login_success');
          await loadSettings$();
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('honey_currency_changed', {
                detail: { baseCurrency: state.baseCurrency },
              })
            );
          }
        } catch (syncErr: any) {
          console.warn('Sync warning:', syncErr);
        } finally {
          state.isSyncing = false;
        }
      }
    } catch (e: any) {
      console.error(e);
      state.statusMessage = e.message || translate(state.lang, 'settings.login_error');
      state.statusType = 'error';
    } finally {
      state.isAuthLoading = false;
    }
  });

  const handleSignUp$ = $(async () => {
    if (!state.authEmail || !state.authPassword) {
      state.statusMessage = translate(state.lang, 'settings.auth_credentials_required');
      state.statusType = 'error';
      return;
    }
    state.isAuthLoading = true;
    state.statusMessage = '';
    try {
      const res = await signUpWithEmail(state.authEmail, state.authPassword);
      if (res.user) {
        state.userId = res.user.id;
        state.userEmail = res.user.email || '';
        state.statusMessage = translate(state.lang, 'settings.signup_init');
        state.statusType = 'success';
        state.isSyncing = true;
        try {
          const syncRes = await pushLocalToServer(false);
          const now = new Date().toISOString();
          localStorage.setItem('honeybudget_last_sync', now);
          state.lastSyncTime = now;
          state.statusMessage = `${translate(state.lang, 'settings.signup_success')} (${syncRes.transactions})`;
        } catch (syncErr: any) {
          console.warn('Initial push error:', syncErr);
        } finally {
          state.isSyncing = false;
        }
      }
    } catch (e: any) {
      console.error(e);
      state.statusMessage = e.message || translate(state.lang, 'settings.signup_error');
      state.statusType = 'error';
    } finally {
      state.isAuthLoading = false;
    }
  });

  const handleSignOut$ = $(async () => {
    state.isAuthLoading = true;
    state.statusMessage = '';
    try {
      await signOutUser();
      state.userId = '';
      state.userEmail = '';
      state.statusMessage = translate(state.lang, 'settings.signout_success');
      state.statusType = 'success';
    } catch (e: any) {
      console.error(e);
      state.statusMessage = e.message || translate(state.lang, 'settings.signout_error');
      state.statusType = 'error';
    } finally {
      state.isAuthLoading = false;
    }
  });

  const handleSyncNow$ = $(async () => {
    if (!state.userId) return;
    state.isSyncing = true;
    state.statusMessage = '';
    try {
      const res = await syncWithServer();
      state.lastSyncTime = res.timestamp;
      state.statusMessage = translate(state.lang, 'sync.success');
      state.statusType = 'success';
      await loadSettings$();
    } catch (e: any) {
      console.error(e);
      state.statusMessage = e.message || translate(state.lang, 'sync.error');
      state.statusType = 'error';
    } finally {
      state.isSyncing = false;
    }
  });

  const handlePushCloud$ = $(async () => {
    if (!state.userId) return;
    state.isSyncing = true;
    state.statusMessage = '';
    try {
      const res = await pushLocalToServer(false);
      const now = new Date().toISOString();
      localStorage.setItem('honeybudget_last_sync', now);
      state.lastSyncTime = now;
      state.statusMessage = `${res.transactions} ${translate(state.lang, 'settings.sync_push_success')}`;
      state.statusType = 'success';
    } catch (e: any) {
      console.error(e);
      state.statusMessage = e.message || translate(state.lang, 'settings.sync_push_error');
      state.statusType = 'error';
    } finally {
      state.isSyncing = false;
    }
  });

  const handlePullCloud$ = $(async () => {
    if (!state.userId) return;
    state.isSyncing = true;
    state.statusMessage = '';
    try {
      const res = await pullRemoteFromServer();
      const now = new Date().toISOString();
      localStorage.setItem('honeybudget_last_sync', now);
      state.lastSyncTime = now;
      state.statusMessage = `${res.transactions} ${translate(state.lang, 'settings.sync_pull_success')}`;
      state.statusType = 'success';
      await loadSettings$();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('honey_currency_changed', {
            detail: { baseCurrency: state.baseCurrency },
          })
        );
      }
    } catch (e: any) {
      console.error(e);
      state.statusMessage = e.message || translate(state.lang, 'settings.sync_pull_error');
      state.statusType = 'error';
    } finally {
      state.isSyncing = false;
    }
  });

  const handleExportLocal$ = $(async () => {
    state.statusMessage = '';
    try {
      const res = await exportLocalBackup(state.passphrase);
      if (res.success) {
        state.statusMessage = translate(state.lang, 'backup.success');
        state.statusType = 'success';
      }
    } catch (e: any) {
      state.statusMessage = e.message || translate(state.lang, 'common.error');
      state.statusType = 'error';
    }
  });

  const handleRestoreFileSelected$ = $(async (e: any) => {
    const file = e.target.files?.[0];
    if (!file) return;

    state.statusMessage = '';
    try {
      const text = await file.text();
      if (text.startsWith('HONEY_ENC:')) {
        state.pendingEncryptedContent = text;
        state.showRestorePassModal = true;
        return;
      }

      const json = JSON.parse(text);
      await restoreBackupData(json);
      state.statusMessage = translate(state.lang, 'backup.restore_success');
      state.statusType = 'success';
      await loadSettings$();
    } catch (err: any) {
      console.error(err);
      state.statusMessage = translate(state.lang, 'backup.invalid_file');
      state.statusType = 'error';
    }
  });

  const handleConfirmDecryptRestore$ = $(async () => {
    try {
      const decryptedText = await decryptData(
        state.pendingEncryptedContent,
        state.restorePassphrase
      );
      const json = JSON.parse(decryptedText);
      await restoreBackupData(json);
      state.showRestorePassModal = false;
      state.pendingEncryptedContent = '';
      state.restorePassphrase = '';
      state.statusMessage = translate(state.lang, 'backup.restore_success');
      state.statusType = 'success';
      await loadSettings$();
    } catch (err) {
      console.error(err);
      state.statusMessage =
        state.lang === 'fr'
          ? 'Mot de passe incorrect ou fichier endommagé.'
          : 'Incorrect password or corrupted file.';
      state.statusType = 'error';
    }
  });

  return (
    <div class="space-y-6">
      <div class="flex items-center justify-between gap-3">
        <h1 class="text-xl font-extrabold text-amber-950 flex items-center gap-2">
          <SvgIcon name="settings" size={22} class="text-amber-700" />
          <span>{t(lang, 'settings.title')}</span>
        </h1>
        <a
          href="/accounts/"
          class="min-h-11 px-3.5 py-2 rounded-2xl border border-[#8C735B] bg-white hover:bg-amber-50 text-amber-950 font-bold text-xs flex items-center gap-1.5 transition-colors"
        >
          <SvgIcon name="wallet" size={15} class="text-amber-700" />
          <span>{t(lang, 'nav.accounts')}</span>
        </a>
      </div>

      {/* Live Region Status Banner */}
      <div
        role={state.statusType === 'error' ? 'alert' : 'status'}
        aria-live="polite"
        class={state.statusMessage ? 'block' : 'sr-only'}
      >
        {state.statusMessage && (
          <div
            class={`p-4 rounded-2xl text-sm font-semibold flex items-center gap-2 border ${
              state.statusType === 'success'
                ? 'bg-emerald-50 border-emerald-400 text-emerald-950'
                : 'bg-rose-50 border-rose-400 text-rose-950'
            }`}
          >
            <SvgIcon name={state.statusType === 'success' ? 'check' : 'info'} size={18} />
            <span>{state.statusMessage}</span>
          </div>
        )}
      </div>

      {/* 1. Language section */}
      <section
        aria-labelledby="settings-lang-title"
        class="bg-white rounded-3xl p-5 border border-amber-200/80 shadow-[0_4px_20px_rgba(120,53,15,0.05)] space-y-3"
      >
        <h2
          id="settings-lang-title"
          class="text-base font-bold text-amber-950 flex items-center gap-2"
        >
          <SvgIcon name="globe" size={18} class="text-amber-700" />
          <span>{t(lang, 'settings.language')}</span>
        </h2>

        <div class="grid grid-cols-2 gap-3 pt-1">
          <button
            type="button"
            aria-pressed={lang === 'fr'}
            onClick$={() => setLang$('fr')}
            class={`min-h-11 py-2.5 px-4 rounded-2xl border text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
              lang === 'fr'
                ? 'border-amber-600 bg-amber-100 text-amber-950'
                : 'border-[#8C735B] bg-white text-[#5C4938] hover:bg-amber-50'
            }`}
          >
            <span>Français</span>
            {lang === 'fr' && <SvgIcon name="check" size={15} />}
          </button>

          <button
            type="button"
            aria-pressed={lang === 'en'}
            onClick$={() => setLang$('en')}
            class={`min-h-11 py-2.5 px-4 rounded-2xl border text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
              lang === 'en'
                ? 'border-amber-600 bg-amber-100 text-amber-950'
                : 'border-[#8C735B] bg-white text-[#5C4938] hover:bg-amber-50'
            }`}
          >
            <span>English</span>
            {lang === 'en' && <SvgIcon name="check" size={15} />}
          </button>
        </div>
      </section>

      {/* 2. Base Currency & Exchange Rates */}
      <section
        aria-labelledby="settings-currency-title"
        class="bg-white rounded-3xl p-5 border border-amber-200/80 shadow-[0_4px_20px_rgba(120,53,15,0.05)] space-y-4"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="settings-currency-title"
            class="text-base font-bold text-amber-950 flex items-center gap-2"
          >
            <SvgIcon name="coin" size={18} class="text-amber-700" />
            <span>{t(lang, 'settings.currency_settings')}</span>
          </h2>

          <button
            type="button"
            onClick$={handleRefreshRates$}
            disabled={state.isUpdatingRates}
            class="min-h-11 flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-amber-100 hover:bg-amber-200 border border-amber-300 text-amber-950 font-bold text-xs transition-colors cursor-pointer disabled:opacity-60"
          >
            <SvgIcon
              name="refresh"
              size={14}
              class={state.isUpdatingRates ? 'motion-safe:animate-spin' : ''}
            />
            <span>
              {state.isUpdatingRates ? t(lang, 'common.loading') : t(lang, 'currency.refresh_rates')}
            </span>
          </button>
        </div>

        <div>
          <label
            for="settings-base-currency"
            class="block text-xs font-bold text-amber-950 mb-1.5"
          >
            {t(lang, 'currency.base_currency')}
          </label>
          <select
            id="settings-base-currency"
            value={state.baseCurrency}
            onChange$={(e: any) => handleBaseCurrencyChange$(e.target.value)}
            class="w-full min-h-11 text-base sm:text-sm font-semibold text-[#3B230E] px-4 py-2.5 rounded-2xl border border-[#8C735B] bg-white"
          >
            {SUPPORTED_CURRENCIES.map((c) => (
              <option key={c.code} value={c.code}>
                {`${c.code} (${c.symbol}) - ${c.name}`}
              </option>
            ))}
          </select>
        </div>

        {state.lastRatesUpdate && (
          <p class="text-xs text-[#5C4938]">
            {t(lang, 'currency.last_updated')} :{' '}
            <span class="font-semibold tabular-nums">
              {new Date(state.lastRatesUpdate).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US')}
            </span>
          </p>
        )}

        <div class="pt-1">
          <button
            type="button"
            onClick$={handleConvertBudgets$}
            class="min-h-11 flex items-center gap-1.5 px-4 py-2 rounded-2xl border border-[#8C735B] hover:bg-amber-50 text-amber-950 font-bold text-xs transition-colors cursor-pointer"
          >
            <SvgIcon name="pie-chart" size={15} class="text-amber-700" />
            <span>{t(lang, 'settings.convert_budgets')}</span>
          </button>
        </div>
      </section>

      {/* 3. Account & Self-hosted Sync */}
      <section
        id="sync"
        aria-labelledby="settings-sync-title"
        class="bg-white rounded-3xl p-5 border border-amber-200/80 shadow-[0_4px_20px_rgba(120,53,15,0.05)] space-y-4"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="settings-sync-title"
            class="text-base font-bold text-amber-950 flex items-center gap-2"
          >
            <SvgIcon name="cloud" size={18} class="text-amber-700" />
            <span>{t(lang, 'sync.title')}</span>
          </h2>
          <span class="text-xs font-bold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-900 flex items-center gap-1">
            <SvgIcon name="shield" size={12} />
            <span>{t(lang, 'sync.supabase_badge')}</span>
          </span>
        </div>

        <p class="text-xs text-[#5C4938] leading-relaxed">{t(lang, 'sync.offline_note')}</p>

        {state.userId ? (
          <div class="space-y-4 pt-1">
            <div class="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div class="flex items-center gap-2.5">
                <div class="w-9 h-9 rounded-full bg-amber-200 flex items-center justify-center text-amber-950 shrink-0">
                  <SvgIcon name="user" size={16} />
                </div>
                <div>
                  <div class="text-sm font-bold text-amber-950">{state.userEmail}</div>
                  <div class="text-xs font-semibold text-emerald-800 flex items-center gap-1.5">
                    <span class="w-2 h-2 rounded-full bg-emerald-600 inline-block" aria-hidden="true" />
                    <span>{t(lang, 'settings.rls_active')}</span>
                  </div>
                </div>
              </div>

              <div class="sm:text-right">
                <span class="text-xs text-[#5C4938] block">{t(lang, 'sync.last_sync')} :</span>
                <span class="text-xs font-bold text-amber-950 tabular-nums">
                  {state.lastSyncTime
                    ? new Date(state.lastSyncTime).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US')
                    : t(lang, 'sync.never')}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick$={handleSyncNow$}
              disabled={state.isSyncing}
              class="w-full min-h-11 flex items-center justify-center gap-2 py-3 px-4 rounded-2xl bg-amber-400 hover:bg-amber-500 text-amber-950 font-extrabold text-sm shadow-sm transition-colors cursor-pointer disabled:opacity-50"
            >
              <SvgIcon
                name="refresh"
                size={16}
                class={state.isSyncing ? 'motion-safe:animate-spin' : ''}
              />
              <span>{state.isSyncing ? t(lang, 'sync.syncing') : t(lang, 'sync.sync_now')}</span>
            </button>

            <details class="rounded-2xl border border-amber-200/80 bg-amber-50/30 p-3">
              <summary class="text-xs font-bold text-amber-950 cursor-pointer py-1">
                {lang === 'fr' ? 'Options avancées' : 'Advanced options'}
              </summary>
              <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-3">
                <button
                  type="button"
                  onClick$={handlePushCloud$}
                  disabled={state.isSyncing}
                  class="min-h-11 flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-[#8C735B] bg-white hover:bg-amber-50 text-amber-950 font-bold text-xs transition-colors cursor-pointer"
                >
                  <SvgIcon name="arrow-up" size={14} class="text-amber-700" />
                  <span>{t(lang, 'sync.push_cloud')}</span>
                </button>

                <button
                  type="button"
                  onClick$={handlePullCloud$}
                  disabled={state.isSyncing}
                  class="min-h-11 flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-[#8C735B] bg-white hover:bg-amber-50 text-amber-950 font-bold text-xs transition-colors cursor-pointer"
                >
                  <SvgIcon name="arrow-down" size={14} class="text-amber-700" />
                  <span>{t(lang, 'sync.pull_cloud')}</span>
                </button>

                <button
                  type="button"
                  onClick$={handleSignOut$}
                  disabled={state.isAuthLoading}
                  class="min-h-11 flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-rose-400 bg-white hover:bg-rose-50 text-rose-900 font-bold text-xs transition-colors cursor-pointer"
                >
                  <SvgIcon name="x" size={14} />
                  <span>{t(lang, 'sync.signout')}</span>
                </button>
              </div>
            </details>
          </div>
        ) : (
          <form
            noValidate
            preventdefault:submit
            onSubmit$={state.authMode === 'signin' ? handleSignIn$ : handleSignUp$}
            class="space-y-3.5 pt-1"
          >
            <div class="flex items-center bg-amber-50 p-1 rounded-2xl border border-amber-200 text-xs font-bold">
              <button
                type="button"
                aria-pressed={state.authMode === 'signin'}
                onClick$={() => (state.authMode = 'signin')}
                class={`flex-1 min-h-11 py-2 rounded-xl transition-colors cursor-pointer ${
                  state.authMode === 'signin'
                    ? 'bg-amber-400 text-amber-950 shadow-xs'
                    : 'text-[#5C4938] hover:text-amber-950'
                }`}
              >
                {t(lang, 'sync.signin')}
              </button>
              <button
                type="button"
                aria-pressed={state.authMode === 'signup'}
                onClick$={() => (state.authMode = 'signup')}
                class={`flex-1 min-h-11 py-2 rounded-xl transition-colors cursor-pointer ${
                  state.authMode === 'signup'
                    ? 'bg-amber-400 text-amber-950 shadow-xs'
                    : 'text-[#5C4938] hover:text-amber-950'
                }`}
              >
                {t(lang, 'sync.signup')}
              </button>
            </div>

            <div class="space-y-3">
              <div>
                <label
                  for="auth-email"
                  class="block text-xs font-bold text-amber-950 mb-1"
                >
                  {t(lang, 'sync.email')}
                </label>
                <input
                  id="auth-email"
                  type="email"
                  autocomplete="email"
                  required
                  value={state.authEmail}
                  onInput$={(e: any) => (state.authEmail = e.target.value)}
                  placeholder="nom@exemple.com"
                  class="w-full min-h-11 text-base sm:text-sm font-semibold text-[#3B230E] px-3.5 py-2.5 rounded-2xl border border-[#8C735B] bg-white"
                />
              </div>

              <div>
                <label
                  for="auth-password"
                  class="block text-xs font-bold text-amber-950 mb-1"
                >
                  {t(lang, 'sync.password')}
                </label>
                <input
                  id="auth-password"
                  type="password"
                  autocomplete={
                    state.authMode === 'signin' ? 'current-password' : 'new-password'
                  }
                  required
                  value={state.authPassword}
                  onInput$={(e: any) => (state.authPassword = e.target.value)}
                  placeholder={lang === 'fr' ? 'Minimum 6 caractères' : 'Minimum 6 characters'}
                  class="w-full min-h-11 text-base sm:text-sm font-semibold text-[#3B230E] px-3.5 py-2.5 rounded-2xl border border-[#8C735B] bg-white"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={state.isAuthLoading}
              class="w-full min-h-11 flex items-center justify-center gap-2 py-3 px-4 rounded-2xl bg-amber-400 hover:bg-amber-500 text-amber-950 font-extrabold text-sm shadow-sm transition-colors cursor-pointer disabled:opacity-50"
            >
              <SvgIcon name="cloud" size={16} />
              <span>
                {state.isAuthLoading
                  ? t(lang, 'common.loading')
                  : state.authMode === 'signin'
                  ? t(lang, 'sync.signin')
                  : t(lang, 'sync.signup')}
              </span>
            </button>
          </form>
        )}
      </section>

      {/* 4. Local Backup (JSON) */}
      <section
        aria-labelledby="settings-backup-title"
        class="bg-white rounded-3xl p-5 border border-amber-200/80 shadow-[0_4px_20px_rgba(120,53,15,0.05)] space-y-4"
      >
        <div class="flex items-center justify-between gap-2">
          <h2
            id="settings-backup-title"
            class="text-base font-bold text-amber-950 flex items-center gap-2"
          >
            <SvgIcon name="download" size={18} class="text-amber-700" />
            <span>{t(lang, 'settings.local_backup_json')}</span>
          </h2>
          <span class="text-xs font-bold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-950">
            Export / Import
          </span>
        </div>

        <div class="space-y-1.5">
          <label for="backup-passphrase" class="block text-xs font-bold text-amber-950">
            {t(lang, 'backup.passphrase')}
          </label>
          <input
            id="backup-passphrase"
            type="password"
            autocomplete="off"
            value={state.passphrase}
            onInput$={(e: any) => (state.passphrase = e.target.value)}
            placeholder={t(lang, 'backup.passphrase_placeholder')}
            class="w-full min-h-11 text-base sm:text-sm font-semibold text-[#3B230E] px-3.5 py-2.5 rounded-2xl border border-[#8C735B] bg-white"
          />
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <button
            type="button"
            onClick$={handleExportLocal$}
            class="min-h-11 flex items-center justify-center gap-2 py-3 px-4 rounded-2xl bg-amber-400 hover:bg-amber-500 text-amber-950 font-extrabold text-xs shadow-sm transition-colors cursor-pointer"
          >
            <SvgIcon name="download" size={16} />
            <span>{t(lang, 'backup.export_now')}</span>
          </button>

          <label
            for="backup-import-file"
            class="min-h-11 flex items-center justify-center gap-2 py-3 px-4 rounded-2xl border border-[#8C735B] hover:bg-amber-50 text-amber-950 font-extrabold text-xs cursor-pointer transition-colors text-center"
          >
            <SvgIcon name="upload" size={16} />
            <span>{t(lang, 'backup.import_now')}</span>
            <input
              id="backup-import-file"
              type="file"
              accept=".json,.enc"
              onChange$={handleRestoreFileSelected$}
              class="sr-only"
            />
          </label>
        </div>
      </section>

      {/* 5. Danger Zone (Reset local) */}
      <section
        aria-labelledby="settings-danger-title"
        class="bg-rose-50/40 rounded-3xl p-5 border border-rose-200 flex flex-wrap items-center justify-between gap-3"
      >
        <div>
          <h2 id="settings-danger-title" class="text-sm font-bold text-rose-950">
            {t(lang, 'settings.reset_title')}
          </h2>
          <p class="text-xs text-[#5C4938]">
            {lang === 'fr'
              ? 'Réinitialise uniquement les données locales sur cet appareil.'
              : 'Resets local data on this device only.'}
          </p>
        </div>
        <button
          type="button"
          onClick$={() => (state.showResetModal = true)}
          class="min-h-11 px-4 py-2 rounded-2xl bg-rose-100 hover:bg-rose-200 border border-rose-300 text-rose-950 font-bold text-xs transition-colors cursor-pointer flex items-center gap-1.5"
        >
          <SvgIcon name="refresh" size={14} />
          <span>{t(lang, 'settings.reset_button')}</span>
        </button>
      </section>

      {/* 6. About */}
      <div class="bg-amber-50/60 rounded-3xl p-4 border border-amber-200/70 flex items-center gap-3">
        <HoneyMascotSvg size={36} decorative class="shrink-0" />
        <div class="text-xs font-bold text-amber-950">{t(lang, 'settings.about_footer')}</div>
      </div>

      {/* Decrypt backup dialog */}
      {state.showRestorePassModal && (
        <div
          class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-amber-950/45 backdrop-blur-xs"
          onKeyDown$={(e: KeyboardEvent) => {
            if (e.key === 'Escape') state.showRestorePassModal = false;
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="decrypt-modal-title"
            class="bg-white rounded-3xl border border-amber-300 shadow-2xl max-w-sm w-full max-h-[90dvh] overflow-y-auto overscroll-contain p-6 space-y-4"
          >
            <div class="flex items-center justify-between pb-2 border-b border-amber-100">
              <h3
                id="decrypt-modal-title"
                class="text-base font-extrabold text-amber-950 flex items-center gap-1.5"
              >
                <SvgIcon name="shield" size={16} class="text-amber-700" />
                <span>{t(lang, 'settings.encrypted_backup')}</span>
              </h3>
              <button
                type="button"
                aria-label={t(lang, 'common.cancel')}
                onClick$={() => (state.showRestorePassModal = false)}
                class="min-h-11 min-w-11 flex items-center justify-center rounded-full text-amber-900 hover:bg-amber-100 cursor-pointer"
              >
                <SvgIcon name="x" size={18} />
              </button>
            </div>

            <p class="text-xs font-semibold text-[#5C4938]">{t(lang, 'settings.decrypt_prompt')}</p>

            <div>
              <label for="decrypt-passphrase" class="sr-only">
                {t(lang, 'settings.decrypt_placeholder')}
              </label>
              <input
                id="decrypt-passphrase"
                type="password"
                autofocus
                value={state.restorePassphrase}
                onInput$={(e: any) => (state.restorePassphrase = e.target.value)}
                placeholder={t(lang, 'settings.decrypt_placeholder')}
                class="w-full min-h-11 text-base sm:text-sm font-semibold text-[#3B230E] px-3.5 py-2.5 rounded-2xl border border-[#8C735B] bg-white"
              />
            </div>

            <div class="flex items-center justify-end gap-2 pt-2 border-t border-amber-100">
              <button
                type="button"
                onClick$={() => (state.showRestorePassModal = false)}
                class="min-h-11 px-4 py-2 text-xs font-bold rounded-2xl text-amber-950 hover:bg-amber-100 cursor-pointer"
              >
                {t(lang, 'common.cancel')}
              </button>
              <button
                type="button"
                onClick$={handleConfirmDecryptRestore$}
                class="min-h-11 px-5 py-2 text-xs font-extrabold rounded-2xl bg-amber-400 hover:bg-amber-500 text-amber-950 shadow-sm cursor-pointer"
              >
                {t(lang, 'settings.restore_button')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset confirmation dialog */}
      {state.showResetModal && (
        <div
          class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-amber-950/45 backdrop-blur-xs"
          onKeyDown$={(e: KeyboardEvent) => {
            if (e.key === 'Escape') state.showResetModal = false;
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="reset-modal-title"
            class="bg-white rounded-3xl border border-rose-300 shadow-2xl max-w-sm w-full max-h-[90dvh] overflow-y-auto overscroll-contain p-6 space-y-4"
          >
            <h3 id="reset-modal-title" class="text-base font-extrabold text-rose-950">
              {t(lang, 'settings.reset_title')}
            </h3>
            <p class="text-sm text-[#5C4938]">{t(lang, 'settings.reset_confirm')}</p>
            <div class="flex items-center justify-end gap-2 pt-2 border-t border-rose-100">
              <button
                type="button"
                autofocus
                onClick$={() => (state.showResetModal = false)}
                class="min-h-11 px-4 py-2 text-xs font-bold rounded-2xl text-amber-950 hover:bg-amber-100 cursor-pointer"
              >
                {t(lang, 'common.cancel')}
              </button>
              <button
                type="button"
                onClick$={handleConfirmResetAppData$}
                class="min-h-11 px-5 py-2 text-xs font-extrabold rounded-2xl bg-rose-700 hover:bg-rose-800 text-white shadow-sm cursor-pointer"
              >
                {t(lang, 'settings.reset_button')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

export const head: DocumentHead = {
  title: 'Réglages - HoneyBudget',
};
