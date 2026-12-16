import { component$, useStore, useVisibleTask$, $ } from '@builder.io/qwik';
import type { DocumentHead } from '@builder.io/qwik-city';
import { useI18n, t } from '../../i18n/context';
import { SvgIcon } from '../../components/icons/SvgIcon';
import { AccountModal } from '../../components/accounts/AccountModal';
import { db, type Account, type AccountType, getAccountTypes } from '../../db';
import { formatMoney, convertCurrency } from '../../services/currency/ratesService';

const getAccountTypeLabel = (accountType: AccountType, lang: any) => {
  switch (accountType) {
    case 'checking':
      return t(lang, 'accounts.type.checking');
    case 'savings':
      return t(lang, 'accounts.type.savings');
    case 'cash':
      return t(lang, 'accounts.type.cash');
    case 'bank':
      return t(lang, 'accounts.type.bank');
    case 'mobile_money':
      return t(lang, 'accounts.type.mobile_money');
    case 'crypto':
      return t(lang, 'accounts.type.crypto');
    default:
      return accountType;
  }
};

export default component$(() => {
  const { lang } = useI18n();

  const state = useStore({
    accounts: [] as Account[],
    baseCurrency: 'MGA',
    rates: {} as Record<string, number>,
    isAccountModalOpen: false,
    editingAccount: null as Account | null,
    deleteCandidate: null as Account | null,
  });

  const loadAccounts$ = $(async () => {
    const settings = await db.settings.get('current');
    state.baseCurrency = settings?.baseCurrency || 'MGA';
    state.rates = settings?.rates || {};
    state.accounts = await db.accounts.toArray();
  });

  // eslint-disable-next-line qwik/no-use-visible-task
  useVisibleTask$(({ cleanup }) => {
    loadAccounts$();

    const onCurrencyChanged = () => {
      loadAccounts$();
    };
    window.addEventListener('honey_currency_changed', onCurrencyChanged);
    cleanup(() => {
      window.removeEventListener('honey_currency_changed', onCurrencyChanged);
    });
  });

  const handleConfirmDelete$ = $(async () => {
    if (!state.deleteCandidate?.id) return;
    await db.accounts.delete(state.deleteCandidate.id);
    state.deleteCandidate = null;
    await loadAccounts$();
  });

  return (
    <div class="space-y-6">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h1 class="text-xl font-extrabold text-amber-950 flex items-center gap-2">
          <SvgIcon name="wallet" size={22} class="text-amber-700" />
          <span>{t(lang, 'accounts.title')}</span>
        </h1>

        <button
          type="button"
          onClick$={() => {
            state.editingAccount = null;
            state.isAccountModalOpen = true;
          }}
          class="min-h-11 flex items-center gap-1.5 px-4 py-2 rounded-full bg-amber-400 hover:bg-amber-500 text-amber-950 font-extrabold text-xs shadow-xs transition-colors cursor-pointer"
        >
          <SvgIcon name="plus" size={15} />
          <span>{t(lang, 'accounts.new_account')}</span>
        </button>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        {state.accounts.map((acc) => {
          const isDifferent = acc.currencyCode !== state.baseCurrency;
          const converted = convertCurrency(
            acc.balance,
            acc.currencyCode,
            state.baseCurrency,
            state.rates
          );

          return (
            <div
              key={acc.id}
              class="bg-white rounded-3xl p-5 border border-amber-200/80 hover:border-amber-400 shadow-[0_4px_20px_rgba(120,53,15,0.05)] transition-colors space-y-4"
            >
              <div class="flex items-start justify-between gap-2">
                <div class="flex items-center gap-3 min-w-0">
                  <div
                    aria-hidden="true"
                    class="w-12 h-12 rounded-2xl flex items-center justify-center text-[#3B230E] border border-amber-200/80 shrink-0"
                    style={{ backgroundColor: `${acc.color}28` }}
                  >
                    <SvgIcon name={acc.iconSvg} size={24} />
                  </div>
                  <div class="min-w-0">
                    <h2 class="text-base font-bold text-amber-950 truncate">{acc.name}</h2>
                    <div class="flex flex-wrap items-center gap-1.5 mt-1">
                      {getAccountTypes(acc).map((typeKey) => (
                        <span
                          key={typeKey}
                          class="text-xs font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-950 border border-amber-200"
                        >
                          {getAccountTypeLabel(typeKey, lang)}
                        </span>
                      ))}
                      <span class="text-xs font-semibold px-2 py-0.5 rounded-full bg-stone-100 text-stone-800">
                        {acc.currencyCode}
                      </span>
                    </div>
                  </div>
                </div>

                <div class="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-label={`${t(lang, 'common.edit')} ${acc.name}`}
                    onClick$={() => {
                      state.editingAccount = acc;
                      state.isAccountModalOpen = true;
                    }}
                    class="min-h-11 min-w-11 flex items-center justify-center rounded-full hover:bg-amber-100 text-amber-950 transition-colors cursor-pointer"
                    title={t(lang, 'common.edit')}
                  >
                    <SvgIcon name="edit" size={16} />
                  </button>
                  <button
                    type="button"
                    aria-label={`${t(lang, 'common.delete')} ${acc.name}`}
                    onClick$={() => (state.deleteCandidate = acc)}
                    class="min-h-11 min-w-11 flex items-center justify-center rounded-full hover:bg-rose-100 text-rose-800 transition-colors cursor-pointer"
                    title={t(lang, 'common.delete')}
                  >
                    <SvgIcon name="trash" size={16} />
                  </button>
                </div>
              </div>

              <div class="pt-3 border-t border-amber-100 flex items-baseline justify-between gap-2">
                <div>
                  <div class="text-xs font-semibold text-[#5C4938]">
                    {t(lang, 'accounts.current_balance')}
                  </div>
                  <div class="text-2xl font-black text-amber-950 tabular-nums">
                    {formatMoney(acc.balance, acc.currencyCode, lang === 'en' ? 'en-US' : 'fr-FR')}
                  </div>
                </div>

                {isDifferent && (
                  <div class="text-right">
                    <div class="text-xs font-semibold text-[#5C4938]">
                      {t(lang, 'accounts.converted_in')} {state.baseCurrency}
                    </div>
                    <div class="text-sm font-bold text-amber-900 tabular-nums">
                      ≈ {formatMoney(converted, state.baseCurrency, lang === 'en' ? 'en-US' : 'fr-FR')}
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <AccountModal
        isOpen={state.isAccountModalOpen}
        editAccount={state.editingAccount}
        onClose$={$(() => (state.isAccountModalOpen = false))}
        onSaved$={loadAccounts$}
      />

      {state.deleteCandidate && (
        <div
          class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-amber-950/45 backdrop-blur-xs"
          onKeyDown$={(e: KeyboardEvent) => {
            if (e.key === 'Escape') state.deleteCandidate = null;
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-account-title"
            class="bg-white rounded-3xl border border-rose-300 shadow-2xl max-w-sm w-full p-6 space-y-4"
          >
            <h2 id="delete-account-title" class="text-base font-extrabold text-rose-950">
              {state.deleteCandidate.name}
            </h2>
            <p class="text-sm text-[#5C4938]">{t(lang, 'accounts.delete_confirm')}</p>
            <div class="flex items-center justify-end gap-2 pt-2 border-t border-rose-100">
              <button
                type="button"
                autofocus
                onClick$={() => (state.deleteCandidate = null)}
                class="min-h-11 px-4 py-2 text-xs font-bold rounded-2xl text-amber-950 hover:bg-amber-100 cursor-pointer"
              >
                {t(lang, 'common.cancel')}
              </button>
              <button
                type="button"
                onClick$={handleConfirmDelete$}
                class="min-h-11 px-5 py-2 text-xs font-extrabold rounded-2xl bg-rose-700 hover:bg-rose-800 text-white cursor-pointer"
              >
                {t(lang, 'common.delete')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

export const head: DocumentHead = {
  title: 'Comptes - HoneyBudget',
};
