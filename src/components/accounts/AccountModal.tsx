import { component$, useStore, $, useVisibleTask$, type PropFunction } from '@builder.io/qwik';
import { useI18n, t } from '../../i18n/context';
import type { Translations } from '../../i18n/types';
import { SvgIcon, type IconName } from '../icons/SvgIcon';
import { db, type Account, type AccountType, getAccountTypes } from '../../db';
import {
  SUPPORTED_CURRENCIES,
  convertCurrency,
  getCurrencyDecimals,
} from '../../services/currency/ratesService';

interface AccountModalProps {
  isOpen: boolean;
  onClose$: PropFunction<() => void>;
  onSaved$: PropFunction<() => void>;
  editAccount?: Account | null;
}

const PASTEL_COLORS = [
  { hex: '#F59E0B', name: 'Miel' },
  { hex: '#10B981', name: 'Menthe' },
  { hex: '#3B82F6', name: 'Ciel' },
  { hex: '#EC4899', name: 'Pêche rose' },
  { hex: '#8B5CF6', name: 'Lavande' },
  { hex: '#F43F5E', name: 'Fraise' },
  { hex: '#06B6D4', name: 'Turquoise' },
];

const ACCOUNT_ICONS: IconName[] = [
  'wallet',
  'smartphone',
  'bank',
  'crypto',
  'coin',
  'vault',
  'piggy',
  'honey-pot',
];

interface AccountTypeOption {
  type: AccountType;
  labelKey: keyof Translations;
  icon: IconName;
}

const ACCOUNT_TYPE_OPTIONS: AccountTypeOption[] = [
  { type: 'checking', labelKey: 'accounts.type.checking', icon: 'coin' },
  { type: 'savings', labelKey: 'accounts.type.savings', icon: 'piggy' },
  { type: 'cash', labelKey: 'accounts.type.cash', icon: 'wallet' },
  { type: 'mobile_money', labelKey: 'accounts.type.mobile_money', icon: 'smartphone' },
  { type: 'bank', labelKey: 'accounts.type.bank', icon: 'bank' },
  { type: 'crypto', labelKey: 'accounts.type.crypto', icon: 'crypto' },
];

export const AccountModal = component$<AccountModalProps>(
  ({ isOpen, onClose$, onSaved$, editAccount }) => {
    const { lang } = useI18n();

    const state = useStore({
      name: '',
      types: ['checking'] as AccountType[],
      currencyCode: 'MGA',
      balance: '',
      color: '#F59E0B',
      iconSvg: 'wallet',
      loading: false,
      errorMsg: '',
      rates: {} as Record<string, number>,
    });

    // eslint-disable-next-line qwik/no-use-visible-task
    useVisibleTask$(async ({ track }) => {
      track(() => isOpen);
      if (!isOpen) return;

      state.errorMsg = '';
      const settings = await db.settings.get('current');
      state.rates = settings?.rates || {};

      if (editAccount) {
        state.name = editAccount.name;
        state.types = JSON.parse(JSON.stringify(getAccountTypes(editAccount)));
        state.currencyCode = editAccount.currencyCode;
        state.balance = String(editAccount.balance);
        state.color = editAccount.color || '#F59E0B';
        state.iconSvg = editAccount.iconSvg || 'wallet';
      } else {
        state.name = '';
        state.types = ['checking'];
        state.currencyCode = settings?.baseCurrency || 'MGA';
        state.balance = '0';
        state.color = '#F59E0B';
        state.iconSvg = 'wallet';
      }
    });

    const handleToggleType$ = $((tType: AccountType) => {
      const exists = state.types.includes(tType);
      if (exists) {
        if (state.types.length > 1) {
          state.types = state.types.filter((item) => item !== tType);
        }
      } else {
        state.types = [...state.types, tType];
      }
    });

    const handleCurrencyChange$ = $((newCode: string) => {
      const currentVal = parseFloat(state.balance);
      if (!isNaN(currentVal) && currentVal !== 0 && state.currencyCode !== newCode) {
        const converted = convertCurrency(currentVal, state.currencyCode, newCode, state.rates);
        const decimals = getCurrencyDecimals(newCode);
        state.balance = decimals === 0 ? String(Math.round(converted)) : converted.toFixed(decimals);
      }
      state.currencyCode = newCode;
    });

    const handleSubmit$ = $(async () => {
      state.errorMsg = '';
      const val = parseFloat(state.balance);
      if (!state.name.trim()) {
        state.errorMsg =
          lang === 'fr' ? 'Veuillez saisir un nom de compte.' : 'Please enter an account name.';
        return;
      }
      if (isNaN(val)) {
        state.errorMsg =
          lang === 'fr' ? 'Veuillez saisir un solde valide.' : 'Please enter a valid balance.';
        return;
      }

      state.loading = true;

      const cleanTypes: AccountType[] = JSON.parse(JSON.stringify(state.types));
      const primaryType = cleanTypes.length > 0 ? cleanTypes[0] : 'checking';

      try {
        if (editAccount) {
          if (state.currencyCode !== editAccount.currencyCode) {
            const txs = await db.transactions
              .where('accountId')
              .equals(editAccount.id!)
              .toArray();
            const decimals = getCurrencyDecimals(state.currencyCode);
            for (const tx of txs) {
              const convertedAmt = convertCurrency(
                tx.amount,
                editAccount.currencyCode,
                state.currencyCode,
                state.rates
              );
              const roundedAmt =
                decimals === 0
                  ? Math.round(convertedAmt)
                  : Math.round(convertedAmt * 100) / 100;
              await db.transactions.update(tx.id!, {
                amount: roundedAmt,
              });
            }
          }

          await db.accounts.update(editAccount.id!, {
            name: state.name.trim(),
            type: primaryType,
            types: cleanTypes,
            currencyCode: state.currencyCode,
            balance: val,
            color: state.color,
            iconSvg: state.iconSvg,
          });
        } else {
          await db.accounts.add({
            name: state.name.trim(),
            type: primaryType,
            types: cleanTypes,
            currencyCode: state.currencyCode,
            balance: val,
            color: state.color,
            iconSvg: state.iconSvg,
          });
        }

        await onSaved$();
        await onClose$();
      } catch (e) {
        console.error(e);
        state.errorMsg = t(lang, 'common.error');
      } finally {
        state.loading = false;
      }
    });

    if (!isOpen) return null;

    return (
      <div
        class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-amber-950/45 backdrop-blur-xs"
        onKeyDown$={(e: KeyboardEvent) => {
          if (e.key === 'Escape') onClose$();
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="account-modal-title"
          class="bg-white rounded-3xl border border-amber-300 shadow-2xl max-w-md w-full max-h-[90dvh] overflow-y-auto overscroll-contain p-6"
        >
          {/* Header */}
          <div class="flex items-center justify-between pb-3 border-b border-amber-100">
            <div class="flex items-center gap-2.5">
              <div
                aria-hidden="true"
                class="w-10 h-10 rounded-2xl flex items-center justify-center text-[#3B230E] border border-amber-200"
                style={{ backgroundColor: `${state.color}28` }}
              >
                <SvgIcon name={state.iconSvg} size={20} />
              </div>
              <h2 id="account-modal-title" class="text-lg font-extrabold text-amber-950">
                {editAccount ? t(lang, 'accounts.edit_account') : t(lang, 'accounts.new_account')}
              </h2>
            </div>
            <button
              type="button"
              aria-label={t(lang, 'common.cancel')}
              onClick$={onClose$}
              class="min-h-11 min-w-11 flex items-center justify-center rounded-full hover:bg-amber-100 text-amber-950 transition-colors cursor-pointer"
            >
              <SvgIcon name="x" size={18} />
            </button>
          </div>

          {state.errorMsg && (
            <div
              role="alert"
              class="mt-4 p-3 rounded-2xl bg-rose-50 border border-rose-300 text-rose-950 text-xs font-bold flex items-center gap-2"
            >
              <SvgIcon name="info" size={15} />
              <span>{state.errorMsg}</span>
            </div>
          )}

          {/* Form */}
          <form
            noValidate
            preventdefault:submit
            onSubmit$={handleSubmit$}
            class="space-y-4 mt-4"
          >
            {/* Name */}
            <div>
              <label for="account-name" class="block text-xs font-bold text-amber-950 mb-1">
                {t(lang, 'accounts.name')}
              </label>
              <input
                id="account-name"
                type="text"
                autofocus
                required
                aria-invalid={Boolean(state.errorMsg && !state.name.trim())}
                value={state.name}
                onInput$={(e: any) => (state.name = e.target.value)}
                placeholder={t(lang, 'accounts.name_placeholder')}
                class="w-full min-h-11 text-base sm:text-sm font-semibold text-[#3B230E] px-4 py-2.5 rounded-2xl border border-[#8C735B] bg-white"
              />
            </div>

            {/* Types */}
            <div>
              <div class="flex items-center justify-between mb-1.5">
                <span class="block text-xs font-bold text-amber-950">
                  {t(lang, 'accounts.types_label')}
                </span>
                <span class="text-xs text-[#5C4938]">{t(lang, 'accounts.types_hint')}</span>
              </div>
              <div class="grid grid-cols-2 gap-2">
                {ACCOUNT_TYPE_OPTIONS.map((opt) => {
                  const isSelected = state.types.includes(opt.type);
                  return (
                    <button
                      type="button"
                      key={opt.type}
                      aria-pressed={isSelected}
                      onClick$={() => handleToggleType$(opt.type)}
                      class={`min-h-11 relative flex items-center gap-2 p-2.5 rounded-2xl border text-left transition-colors cursor-pointer ${
                        isSelected
                          ? 'border-amber-600 bg-amber-100 text-amber-950 font-bold'
                          : 'border-amber-200 bg-white text-[#5C4938] hover:bg-amber-50/60'
                      }`}
                    >
                      <div
                        aria-hidden="true"
                        class={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                          isSelected ? 'bg-amber-400 text-amber-950' : 'bg-amber-50 text-amber-800'
                        }`}
                      >
                        <SvgIcon name={opt.icon} size={14} />
                      </div>
                      <span class="flex-1 min-w-0 text-xs font-bold truncate leading-tight">
                        {t(lang, opt.labelKey)}
                      </span>
                      {isSelected && (
                        <SvgIcon name="check" size={14} class="text-amber-950 shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Currency & Balance */}
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  for="account-currency"
                  class="block text-xs font-bold text-amber-950 mb-1"
                >
                  {t(lang, 'accounts.currency')}
                </label>
                <select
                  id="account-currency"
                  value={state.currencyCode}
                  onChange$={(e: any) => handleCurrencyChange$(e.target.value)}
                  class="w-full min-h-11 text-base sm:text-sm font-semibold text-[#3B230E] px-3 py-2.5 rounded-2xl border border-[#8C735B] bg-white"
                >
                  {SUPPORTED_CURRENCIES.map((cur) => (
                    <option key={cur.code} value={cur.code}>
                      {`${cur.code} (${cur.symbol}) - ${cur.name}`}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  for="account-balance"
                  class="block text-xs font-bold text-amber-950 mb-1"
                >
                  {t(lang, 'accounts.current_balance')}
                </label>
                <input
                  id="account-balance"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  value={state.balance}
                  onInput$={(e: any) => (state.balance = e.target.value)}
                  placeholder="0.00"
                  class="w-full min-h-11 text-base sm:text-sm font-bold text-[#3B230E] tabular-nums px-3 py-2.5 rounded-2xl border border-[#8C735B] bg-white"
                />
              </div>

              {editAccount && state.currencyCode !== editAccount.currencyCode && (
                <div class="sm:col-span-2 bg-amber-50 rounded-2xl p-3 border border-amber-300 text-xs font-semibold text-amber-950 flex items-center gap-2">
                  <SvgIcon name="info" size={16} class="text-amber-700 shrink-0" />
                  <span>{t(lang, 'accounts.convert_transactions_tip')}</span>
                </div>
              )}
            </div>

            {/* Color Picker */}
            <div>
              <span class="block text-xs font-bold text-amber-950 mb-1.5">
                {t(lang, 'common.color')}
              </span>
              <div class="flex flex-wrap items-center gap-2">
                {PASTEL_COLORS.map((c) => {
                  const selected = state.color === c.hex;
                  return (
                    <button
                      type="button"
                      key={c.hex}
                      aria-label={`${t(lang, 'common.color')} ${c.name}`}
                      aria-pressed={selected}
                      onClick$={() => (state.color = c.hex)}
                      class={`min-h-11 min-w-11 rounded-full flex items-center justify-center border-2 transition-colors cursor-pointer ${
                        selected ? 'border-amber-950 ring-2 ring-amber-400' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: c.hex }}
                    >
                      {selected && <SvgIcon name="check" size={16} class="text-amber-950" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* SVG Icon Picker */}
            <div>
              <span class="block text-xs font-bold text-amber-950 mb-1.5">
                {t(lang, 'common.icon')}
              </span>
              <div class="flex flex-wrap items-center gap-2">
                {ACCOUNT_ICONS.map((ic) => {
                  const selected = state.iconSvg === ic;
                  return (
                    <button
                      type="button"
                      key={ic}
                      aria-label={`${t(lang, 'common.icon')} ${ic}`}
                      aria-pressed={selected}
                      onClick$={() => (state.iconSvg = ic)}
                      class={`min-h-11 min-w-11 rounded-2xl flex items-center justify-center border transition-colors cursor-pointer ${
                        selected
                          ? 'border-amber-600 bg-amber-100 text-amber-950 font-bold'
                          : 'border-amber-200 bg-white text-[#5C4938] hover:bg-amber-50'
                      }`}
                    >
                      <SvgIcon name={ic} size={18} />
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Actions */}
            <div class="flex items-center justify-end gap-2 pt-3 border-t border-amber-100">
              <button
                type="button"
                onClick$={onClose$}
                class="min-h-11 px-4 py-2 text-xs font-bold rounded-2xl text-amber-950 hover:bg-amber-100 transition-colors cursor-pointer"
              >
                {t(lang, 'common.cancel')}
              </button>
              <button
                type="submit"
                disabled={state.loading}
                class="min-h-11 px-5 py-2.5 text-xs font-extrabold rounded-2xl bg-amber-400 hover:bg-amber-500 text-amber-950 shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <SvgIcon name="check" size={14} />
                <span>{t(lang, 'common.save')}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }
);
