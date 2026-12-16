import { component$, useStore, useVisibleTask$, $ } from '@builder.io/qwik';
import type { DocumentHead } from '@builder.io/qwik-city';
import { useI18n, t } from '../i18n/context';
import { SvgIcon } from '../components/icons/SvgIcon';
import { HoneyMascotSvg } from '../components/illustrations/HoneyMascotSvg';
import { db, type Account, type Category, type Transaction } from '../db';
import { formatMoney, convertCurrency } from '../services/currency/ratesService';

const formatLocalTime = (timeStr: string, lang: 'fr' | 'en') => {
  if (!timeStr) return '';
  if (lang === 'fr') return timeStr;
  const [hStr, mStr] = timeStr.split(':');
  const h = parseInt(hStr, 10);
  if (isNaN(h)) return timeStr;
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return `${h12}:${mStr || '00'} ${period}`;
};

export default component$(() => {
  const { lang } = useI18n();

  const state = useStore({
    accounts: [] as Account[],
    categories: [] as Category[],
    recentTransactions: [] as Transaction[],
    baseCurrency: 'MGA',
    rates: {} as Record<string, number>,
    totalConsolidatedBalance: 0,
    monthlyIncome: 0,
    monthlyExpense: 0,
    categoryExpenses: [] as { category: Category; amount: number; percentage: number }[],
  });

  const loadDashboardData$ = $(async () => {
    const settings = await db.settings.get('current');
    const baseCur = settings?.baseCurrency || 'MGA';
    const ratesMap = settings?.rates || {};

    state.baseCurrency = baseCur;
    state.rates = ratesMap;

    const accounts = await db.accounts.toArray();
    state.accounts = accounts;

    const categories = await db.categories.toArray();
    state.categories = categories;

    let totalNet = 0;
    accounts.forEach((acc) => {
      totalNet += convertCurrency(acc.balance, acc.currencyCode, baseCur, ratesMap);
    });
    state.totalConsolidatedBalance = totalNet;

    const now = new Date();
    const curYearMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    const allTx = await db.transactions.toArray();
    allTx.sort((a, b) => b.date.localeCompare(a.date) || (b.id || 0) - (a.id || 0));

    state.recentTransactions = allTx.slice(0, 5);

    let income = 0;
    let expense = 0;
    const catMap: Record<number, number> = {};

    allTx.forEach((tx) => {
      if (tx.date.startsWith(curYearMonth)) {
        const acc = accounts.find((a) => a.id === tx.accountId);
        const accCur = acc?.currencyCode || baseCur;
        const inBase = convertCurrency(tx.amount, accCur, baseCur, ratesMap);

        if (tx.type === 'income') {
          income += inBase;
        } else if (tx.type === 'expense') {
          expense += inBase;
          catMap[tx.categoryId] = (catMap[tx.categoryId] || 0) + inBase;
        }
      }
    });

    state.monthlyIncome = income;
    state.monthlyExpense = expense;

    const catBreakdown: { category: Category; amount: number; percentage: number }[] = [];
    Object.entries(catMap).forEach(([catIdStr, amt]) => {
      const cat = categories.find((c) => c.id === parseInt(catIdStr, 10));
      if (cat) {
        catBreakdown.push({
          category: cat,
          amount: amt,
          percentage: expense > 0 ? Math.round((amt / expense) * 100) : 0,
        });
      }
    });

    catBreakdown.sort((a, b) => b.amount - a.amount);
    state.categoryExpenses = catBreakdown;
  });

  // eslint-disable-next-line qwik/no-use-visible-task
  useVisibleTask$(({ cleanup }) => {
    loadDashboardData$();

    const onCurrencyChanged = () => {
      loadDashboardData$();
    };
    window.addEventListener('honey_currency_changed', onCurrencyChanged);
    cleanup(() => {
      window.removeEventListener('honey_currency_changed', onCurrencyChanged);
    });
  });

  const getAccount = (id: number) => state.accounts.find((a) => a.id === id);
  const getCategory = (id: number) => state.categories.find((c) => c.id === id);
  const locale = lang === 'en' ? 'en-US' : 'fr-FR';

  return (
    <div class="space-y-6">
      {/* Greeting Header */}
      <div class="flex items-center justify-between px-1">
        <h1 class="text-2xl font-extrabold text-amber-950 tracking-tight">
          {t(lang, 'dashboard.greeting')}
        </h1>
        <HoneyMascotSvg size={44} decorative class="motion-safe:hover:scale-105 transition-transform" />
      </div>

      {/* Main Consolidated Balance Card */}
      <section
        aria-label={t(lang, 'dashboard.total_balance')}
        class="bg-linear-to-br from-amber-300 via-amber-400 to-amber-400 rounded-3xl p-6 text-amber-950 shadow-[0_12px_28px_rgba(245,158,11,0.22)] border border-amber-300"
      >
        <div class="flex items-center justify-between">
          <span class="text-xs sm:text-sm font-bold uppercase tracking-wider text-amber-950/90">
            {t(lang, 'dashboard.total_balance')}
          </span>
          <div class="flex items-center gap-1 bg-white/60 px-2.5 py-1 rounded-full text-xs font-extrabold text-amber-950">
            <SvgIcon name="globe" size={13} />
            <span>{state.baseCurrency}</span>
          </div>
        </div>

        <div class="mt-2">
          <div class="text-3xl sm:text-4xl font-black tracking-tight text-amber-950 tabular-nums">
            {formatMoney(state.totalConsolidatedBalance, state.baseCurrency, locale)}
          </div>
        </div>

        {/* Mini stats pill bar */}
        <div class="grid grid-cols-1 min-[380px]:grid-cols-3 gap-2 mt-5 pt-4 border-t border-amber-600/25">
          <div class="bg-white/75 rounded-2xl p-2.5 text-center">
            <div class="text-xs font-bold text-amber-950">
              {t(lang, 'dashboard.monthly_income')}
            </div>
            <div class="text-xs sm:text-sm font-extrabold text-emerald-900 mt-0.5 tabular-nums">
              +{formatMoney(state.monthlyIncome, state.baseCurrency, locale)}
            </div>
          </div>

          <div class="bg-white/75 rounded-2xl p-2.5 text-center">
            <div class="text-xs font-bold text-amber-950">
              {t(lang, 'dashboard.monthly_expense')}
            </div>
            <div class="text-xs sm:text-sm font-extrabold text-rose-900 mt-0.5 tabular-nums">
              -{formatMoney(state.monthlyExpense, state.baseCurrency, locale)}
            </div>
          </div>

          <div class="bg-white/75 rounded-2xl p-2.5 text-center">
            <div class="text-xs font-bold text-amber-950">
              {t(lang, 'dashboard.monthly_savings')}
            </div>
            <div
              class={`text-xs sm:text-sm font-extrabold mt-0.5 tabular-nums ${
                state.monthlyIncome >= state.monthlyExpense ? 'text-amber-950' : 'text-rose-900'
              }`}
            >
              {formatMoney(state.monthlyIncome - state.monthlyExpense, state.baseCurrency, locale)}
            </div>
          </div>
        </div>
      </section>

      {/* Accounts Preview */}
      <section aria-labelledby="dash-accounts-title" class="space-y-3">
        <div class="flex items-center justify-between">
          <h2
            id="dash-accounts-title"
            class="text-base font-extrabold text-amber-950 flex items-center gap-2"
          >
            <SvgIcon name="wallet" size={18} class="text-amber-700" />
            <span>{t(lang, 'dashboard.my_accounts')}</span>
          </h2>
          <a
            href="/accounts/"
            class="min-h-11 inline-flex items-center px-2 text-xs font-bold text-amber-900 hover:text-amber-950 underline decoration-amber-400 underline-offset-4"
          >
            {t(lang, 'dashboard.view_all')}
          </a>
        </div>

        <div class="flex overflow-x-auto snap-x gap-3 pb-1 sm:grid sm:grid-cols-3 sm:overflow-visible">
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
                class="min-w-[72%] snap-start sm:min-w-0 bg-white rounded-3xl p-4 border border-amber-200/80 shadow-[0_4px_20px_rgba(120,53,15,0.05)] hover:border-amber-400 transition-colors flex flex-col justify-between"
              >
                <div class="flex items-center justify-between">
                  <div
                    aria-hidden="true"
                    class="w-9 h-9 rounded-2xl flex items-center justify-center text-[#3B230E] border border-amber-200/70"
                    style={{ backgroundColor: `${acc.color}28` }}
                  >
                    <SvgIcon name={acc.iconSvg} size={18} />
                  </div>
                  <span class="text-xs font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-950 border border-amber-200">
                    {acc.currencyCode}
                  </span>
                </div>

                <div class="mt-3">
                  <div class="text-xs font-semibold text-[#5C4938] truncate">{acc.name}</div>
                  <div class="text-lg font-extrabold text-amber-950 mt-0.5 tabular-nums">
                    {formatMoney(acc.balance, acc.currencyCode, locale)}
                  </div>
                  {isDifferent && (
                    <div class="text-xs font-semibold text-amber-900 mt-0.5 tabular-nums">
                      ≈ {formatMoney(converted, state.baseCurrency, locale)}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Expenses Breakdown */}
      {state.categoryExpenses.length > 0 && (
        <section
          aria-labelledby="dash-breakdown-title"
          class="bg-white rounded-3xl p-5 border border-amber-200/80 shadow-[0_4px_20px_rgba(120,53,15,0.05)] space-y-4"
        >
          <div class="flex items-center justify-between">
            <h2
              id="dash-breakdown-title"
              class="text-base font-extrabold text-amber-950 flex items-center gap-2"
            >
              <SvgIcon name="pie-chart" size={18} class="text-amber-700" />
              <span>{t(lang, 'dashboard.expense_by_category')}</span>
            </h2>
            <a
              href="/reports/"
              class="min-h-11 inline-flex items-center px-2 text-xs font-bold text-amber-900 hover:text-amber-950 underline decoration-amber-400 underline-offset-4"
            >
              {t(lang, 'nav.reports')}
            </a>
          </div>

          <div class="space-y-3">
            {state.categoryExpenses.slice(0, 5).map((item) => (
              <div key={item.category.id} class="space-y-1">
                <div class="flex items-center justify-between text-xs font-bold gap-2">
                  <span class="flex items-center gap-2 text-[#3B230E] min-w-0">
                    <div
                      aria-hidden="true"
                      class="w-6 h-6 rounded-lg flex items-center justify-center text-[#3B230E] shrink-0"
                      style={{ backgroundColor: `${item.category.color}28` }}
                    >
                      <SvgIcon name={item.category.iconSvg} size={13} />
                    </div>
                    <span class="truncate">
                      {t(lang, item.category.nameKey as any) || item.category.nameKey}
                    </span>
                  </span>
                  <span class="text-amber-950 font-bold tabular-nums shrink-0">
                    {formatMoney(item.amount, state.baseCurrency, locale)} ({item.percentage}%)
                  </span>
                </div>
                <div class="w-full h-2.5 rounded-full bg-amber-100/70 overflow-hidden">
                  <div
                    class="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${item.percentage}%`,
                      backgroundColor: item.category.color,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Recent Transactions List */}
      <section aria-labelledby="dash-recent-title" class="space-y-3">
        <div class="flex items-center justify-between">
          <h2
            id="dash-recent-title"
            class="text-base font-extrabold text-amber-950 flex items-center gap-2"
          >
            <SvgIcon name="calendar" size={18} class="text-amber-700" />
            <span>{t(lang, 'dashboard.recent_transactions')}</span>
          </h2>
          <a
            href="/transactions/"
            class="min-h-11 inline-flex items-center px-2 text-xs font-bold text-amber-900 hover:text-amber-950 underline decoration-amber-400 underline-offset-4"
          >
            {t(lang, 'dashboard.view_all')}
          </a>
        </div>

        {state.recentTransactions.length === 0 ? (
          <div class="bg-white rounded-3xl p-8 border border-amber-200/80 text-center space-y-2">
            <SvgIcon name="honey-pot" size={32} class="mx-auto text-amber-500" />
            <p class="text-xs font-semibold text-[#5C4938]">
              {t(lang, 'dashboard.no_transactions')}
            </p>
          </div>
        ) : (
          <div class="space-y-2">
            {state.recentTransactions.map((tx) => {
              const acc = getAccount(tx.accountId);
              const cat = getCategory(tx.categoryId);
              const isIncome = tx.type === 'income';
              const isTransfer = tx.type === 'transfer';

              return (
                <a
                  key={tx.id}
                  href={`/transactions/new/?id=${tx.id}`}
                  class="bg-white rounded-2xl p-3.5 border border-amber-200/70 hover:border-amber-400 shadow-[0_2px_10px_rgba(120,53,15,0.04)] flex items-center justify-between gap-3 transition-colors"
                >
                  <div class="flex items-center gap-3 min-w-0">
                    <div
                      aria-hidden="true"
                      class="w-10 h-10 rounded-2xl flex items-center justify-center text-[#3B230E] shrink-0 border border-amber-200/70"
                      style={{ backgroundColor: `${cat?.color || '#F59E0B'}28` }}
                    >
                      <SvgIcon name={tx.isGroup ? 'tag' : cat?.iconSvg || 'tag'} size={18} />
                    </div>
                    <div class="min-w-0">
                      <div class="flex items-center gap-1.5 flex-wrap">
                        <span class="text-sm font-bold text-[#3B230E] truncate max-w-[160px] sm:max-w-xs">
                          {tx.label}
                        </span>
                        {tx.isGroup && tx.items && tx.items.length > 0 && (
                          <span class="px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-950 text-xs font-bold">
                            {tx.items.length} {t(lang, 'tx.articles_short')}
                          </span>
                        )}
                      </div>
                      <div class="text-xs font-semibold text-[#5C4938] flex items-center flex-wrap gap-1.5 mt-0.5">
                        <span>{tx.date.split(' ')[0]}</span>
                        {tx.date.includes(' ') && (
                          <span class="px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-950 font-bold text-xs tabular-nums">
                            {formatLocalTime(tx.date.split(' ')[1], lang)}
                          </span>
                        )}
                        <span aria-hidden="true">•</span>
                        <span class="text-amber-900 font-bold">{acc?.name}</span>
                      </div>
                    </div>
                  </div>

                  <div class="text-right shrink-0">
                    <div
                      class={`text-sm font-extrabold tabular-nums ${
                        isIncome
                          ? 'text-emerald-800'
                          : isTransfer
                          ? 'text-sky-800'
                          : 'text-rose-800'
                      }`}
                    >
                      {isIncome ? '+' : isTransfer ? '' : '-'}
                      {formatMoney(tx.amount, acc?.currencyCode || state.baseCurrency, locale)}
                    </div>
                    {tx.fee && tx.fee > 0 && (
                      <div class="text-xs font-bold text-amber-950 bg-amber-100 px-1.5 py-0.5 rounded-md inline-block mt-0.5 tabular-nums">
                        + {t(lang, 'tx.fees_badge')} :{' '}
                        {formatMoney(tx.fee, acc?.currencyCode || state.baseCurrency, locale)}
                      </div>
                    )}
                    {acc && acc.currencyCode !== state.baseCurrency && (
                      <div class="text-xs font-semibold text-[#5C4938] mt-0.5 tabular-nums">
                        ≈ {isIncome ? '+' : isTransfer ? '' : '-'}
                        {formatMoney(
                          convertCurrency(tx.amount, acc.currencyCode, state.baseCurrency, state.rates),
                          state.baseCurrency,
                          locale
                        )}
                      </div>
                    )}
                  </div>
                </a>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
});

export const head: DocumentHead = {
  title: 'HoneyBudget - Gestion de Budget Mignonne',
  meta: [
    {
      name: 'description',
      content: 'HoneyBudget : PWA de gestion de budget personnelle hors-ligne et synchronisée',
    },
  ],
};
