import { component$, useStore, useVisibleTask$, $ } from '@builder.io/qwik';
import type { DocumentHead } from '@builder.io/qwik-city';
import { useI18n, t } from '../../i18n/context';
import { SvgIcon, type IconName } from '../../components/icons/SvgIcon';
import { db, type Account, type Budget, type Category, type Transaction } from '../../db';
import { formatMoney, convertCurrency } from '../../services/currency/ratesService';

const COLORS = [
  { hex: '#F59E0B', name: 'Miel' },
  { hex: '#10B981', name: 'Menthe' },
  { hex: '#3B82F6', name: 'Ciel' },
  { hex: '#EC4899', name: 'Rose' },
  { hex: '#8B5CF6', name: 'Lavande' },
  { hex: '#F97316', name: 'Mandarine' },
];

const ICONS: IconName[] = [
  'pie-chart',
  'apple',
  'home',
  'bus',
  'game',
  'heart',
  'gift',
  'coffee',
  'tag',
  'wallet',
];

export default component$(() => {
  const { lang } = useI18n();

  const state = useStore({
    activeTab: 'budgets' as 'budgets' | 'categories',
    budgets: [] as Budget[],
    categories: [] as Category[],
    accounts: [] as Account[],
    transactions: [] as Transaction[],
    baseCurrency: 'MGA',
    rates: {} as Record<string, number>,
    selectedMonth: '',
    availableMonths: [] as string[],
    catFilterType: 'all' as 'all' | 'expense' | 'income',

    // Budget modal
    isBudgetModalOpen: false,
    editingBudget: null as Budget | null,
    budgetName: '',
    budgetAmount: '',
    budgetPeriod: 'monthly' as 'monthly' | 'custom',
    budgetStartDate: '',
    budgetEndDate: '',
    budgetCategoryIds: [] as number[],
    budgetColor: '#F59E0B',
    budgetIcon: 'pie-chart',
    budgetError: '',
    deleteBudgetCandidate: null as Budget | null,

    // Category modal
    isCatModalOpen: false,
    editingCat: null as Category | null,
    catName: '',
    catType: 'expense' as 'expense' | 'income',
    catColor: '#F59E0B',
    catIcon: 'tag',
    catError: '',
    deleteCatCandidate: null as Category | null,
  });

  const loadData$ = $(async () => {
    const settings = await db.settings.get('current');
    state.baseCurrency = settings?.baseCurrency || 'MGA';
    state.rates = settings?.rates || {};

    const [budgets, categories, accounts, txs] = await Promise.all([
      db.budgets.toArray(),
      db.categories.toArray(),
      db.accounts.toArray(),
      db.transactions.toArray(),
    ]);

    state.budgets = budgets;
    state.categories = categories;
    state.accounts = accounts;
    state.transactions = txs;

    const now = new Date();
    const curYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const months = new Set<string>([curYm]);
    txs.forEach((tx) => {
      if (tx.date && tx.date.length >= 7) {
        months.add(tx.date.substring(0, 7));
      }
    });
    const sortedMonths = Array.from(months).sort().reverse();
    state.availableMonths = sortedMonths;
    if (!state.selectedMonth || !sortedMonths.includes(state.selectedMonth)) {
      state.selectedMonth = curYm;
    }
  });

  // eslint-disable-next-line qwik/no-use-visible-task
  useVisibleTask$(({ cleanup }) => {
    loadData$();

    const onCurrencyChanged = () => {
      loadData$();
    };
    window.addEventListener('honey_currency_changed', onCurrencyChanged);
    cleanup(() => {
      window.removeEventListener('honey_currency_changed', onCurrencyChanged);
    });
  });

  const computeBudgetSpent = (b: Budget): number => {
    const catSet = new Set(b.categoryIds || []);
    if (catSet.size === 0) return 0;

    let total = 0;
    for (const tx of state.transactions) {
      if (tx.type !== 'expense') continue;
      if (!catSet.has(tx.categoryId)) continue;

      const txDateOnly = tx.date.split(' ')[0];
      if (b.period === 'monthly') {
        if (!txDateOnly.startsWith(state.selectedMonth)) continue;
      } else {
        if (b.startDate && txDateOnly < b.startDate) continue;
        if (b.endDate && txDateOnly > b.endDate) continue;
      }

      const acc = state.accounts.find((a) => a.id === tx.accountId);
      const inBase = convertCurrency(
        tx.amount,
        acc?.currencyCode || state.baseCurrency,
        state.baseCurrency,
        state.rates
      );
      total += inBase;
    }
    return total;
  };

  const handleOpenNewBudget$ = $(() => {
    const now = new Date();
    const firstDay = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

    state.editingBudget = null;
    state.budgetName = '';
    state.budgetAmount = '';
    state.budgetPeriod = 'monthly';
    state.budgetStartDate = firstDay;
    state.budgetEndDate = today;
    state.budgetCategoryIds = [];
    state.budgetColor = '#F59E0B';
    state.budgetIcon = 'pie-chart';
    state.budgetError = '';
    state.isBudgetModalOpen = true;
  });

  const handleOpenEditBudget$ = $((b: Budget) => {
    state.editingBudget = b;
    state.budgetName = b.name;
    state.budgetAmount = String(b.amount);
    state.budgetPeriod = b.period || 'monthly';
    state.budgetStartDate = b.startDate || '';
    state.budgetEndDate = b.endDate || '';
    state.budgetCategoryIds = [...(b.categoryIds || [])];
    state.budgetColor = b.color || '#F59E0B';
    state.budgetIcon = b.iconSvg || 'pie-chart';
    state.budgetError = '';
    state.isBudgetModalOpen = true;
  });

  const handleToggleBudgetCat$ = $((catId: number) => {
    if (state.budgetCategoryIds.includes(catId)) {
      state.budgetCategoryIds = state.budgetCategoryIds.filter((id) => id !== catId);
    } else {
      state.budgetCategoryIds = [...state.budgetCategoryIds, catId];
    }
  });

  const handleSaveBudget$ = $(async () => {
    state.budgetError = '';
    const amount = parseFloat(state.budgetAmount);
    if (!state.budgetName.trim()) {
      state.budgetError =
        lang === 'fr' ? 'Veuillez saisir un nom pour ce budget.' : 'Please enter a budget name.';
      return;
    }
    if (isNaN(amount) || amount <= 0) {
      state.budgetError =
        lang === 'fr' ? 'Veuillez saisir un plafond supérieur à 0.' : 'Please enter an amount > 0.';
      return;
    }
    if (state.budgetCategoryIds.length === 0) {
      state.budgetError =
        lang === 'fr'
          ? 'Sélectionnez au moins une catégorie à suivre.'
          : 'Select at least one category to track.';
      return;
    }
    if (state.budgetPeriod === 'custom' && state.budgetStartDate && state.budgetEndDate && state.budgetEndDate < state.budgetStartDate) {
      state.budgetError =
        lang === 'fr'
          ? 'La date de fin doit être postérieure à la date de début.'
          : 'End date must be after start date.';
      return;
    }

    const payload: Omit<Budget, 'id'> = {
      name: state.budgetName.trim(),
      amount,
      period: state.budgetPeriod,
      startDate: state.budgetPeriod === 'custom' ? state.budgetStartDate || undefined : undefined,
      endDate: state.budgetPeriod === 'custom' ? state.budgetEndDate || undefined : undefined,
      categoryIds: [...state.budgetCategoryIds],
      color: state.budgetColor,
      iconSvg: state.budgetIcon,
    };

    if (state.editingBudget?.id) {
      await db.budgets.update(state.editingBudget.id, payload);
    } else {
      await db.budgets.add(payload);
    }

    state.isBudgetModalOpen = false;
    await loadData$();
  });

  const handleConfirmDeleteBudget$ = $(async () => {
    if (!state.deleteBudgetCandidate?.id) return;
    await db.budgets.delete(state.deleteBudgetCandidate.id);
    state.deleteBudgetCandidate = null;
    await loadData$();
  });

  const handleSaveCategory$ = $(async () => {
    state.catError = '';
    if (!state.catName.trim()) {
      state.catError =
        lang === 'fr' ? 'Veuillez saisir un nom de catégorie.' : 'Please enter a category name.';
      return;
    }

    if (state.editingCat?.id) {
      await db.categories.update(state.editingCat.id, {
        nameKey: state.catName.trim(),
        type: state.catType,
        color: state.catColor,
        iconSvg: state.catIcon,
      });
    } else {
      await db.categories.add({
        nameKey: state.catName.trim(),
        type: state.catType,
        budgetLimit: 0,
        color: state.catColor,
        iconSvg: state.catIcon,
      });
    }

    state.isCatModalOpen = false;
    await loadData$();
  });

  const handleConfirmDeleteCat$ = $(async () => {
    if (!state.deleteCatCandidate?.id) return;
    await db.categories.delete(state.deleteCatCandidate.id);
    state.deleteCatCandidate = null;
    await loadData$();
  });

  const expenseCategories = state.categories.filter((c) => c.type === 'expense');
  const filteredCategories = state.categories.filter((c) =>
    state.catFilterType === 'all' ? true : c.type === state.catFilterType
  );
  const locale = lang === 'en' ? 'en-US' : 'fr-FR';

  const totalBudgetAmount = state.budgets.reduce((s, b) => s + b.amount, 0);
  const totalBudgetSpent = state.budgets.reduce((s, b) => s + computeBudgetSpent(b), 0);

  return (
    <div class="space-y-6">
      {/* Header & Tabs */}
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 class="text-xl font-extrabold text-amber-950 flex items-center gap-2">
            <SvgIcon name="pie-chart" size={22} class="text-amber-700" />
            <span>
              {state.activeTab === 'budgets'
                ? lang === 'fr'
                  ? 'Mes Budgets'
                  : 'My Budgets'
                : lang === 'fr'
                ? 'Mes Catégories'
                : 'My Categories'}
            </span>
          </h1>
          <p class="text-xs font-semibold text-[#5C4938] mt-1">
            {state.activeTab === 'budgets'
              ? lang === 'fr'
                ? 'Définissez des plafonds précis sur vos achats.'
                : 'Set clear spending limits for your purchases.'
              : lang === 'fr'
              ? 'Classez vos achats et revenus par nature.'
              : 'Classify your expenses and income.'}
          </p>
        </div>

        <button
          type="button"
          onClick$={() => {
            if (state.activeTab === 'budgets') {
              handleOpenNewBudget$();
            } else {
              state.editingCat = null;
              state.catName = '';
              state.catType = 'expense';
              state.catColor = '#F59E0B';
              state.catIcon = 'tag';
              state.catError = '';
              state.isCatModalOpen = true;
            }
          }}
          class="min-h-11 px-4 py-2 rounded-full bg-amber-400 hover:bg-amber-500 text-amber-950 font-extrabold text-xs flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
        >
          <SvgIcon name="plus" size={14} />
          <span>
            {state.activeTab === 'budgets'
              ? lang === 'fr'
                ? 'Nouveau budget'
                : 'New budget'
              : t(lang, 'cat.new_category')}
          </span>
        </button>
      </div>

      {/* Mode Switch Tabs: Budgets | Catégories */}
      <div
        role="tablist"
        aria-label={lang === 'fr' ? 'Budgets et Catégories' : 'Budgets and Categories'}
        class="grid grid-cols-2 gap-1.5 p-1.5 bg-amber-50 rounded-2xl border border-amber-200"
      >
        <button
          role="tab"
          type="button"
          aria-selected={state.activeTab === 'budgets'}
          onClick$={() => (state.activeTab = 'budgets')}
          class={`min-h-11 rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
            state.activeTab === 'budgets'
              ? 'bg-amber-400 text-amber-950 shadow-xs'
              : 'text-[#5C4938] hover:bg-amber-100/70'
          }`}
        >
          <SvgIcon name="pie-chart" size={15} />
          <span>{lang === 'fr' ? 'Budgets' : 'Budgets'}</span>
          <span class="px-1.5 py-0.5 rounded-full bg-white/70 text-[11px] tabular-nums">
            {state.budgets.length}
          </span>
        </button>

        <button
          role="tab"
          type="button"
          aria-selected={state.activeTab === 'categories'}
          onClick$={() => (state.activeTab = 'categories')}
          class={`min-h-11 rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
            state.activeTab === 'categories'
              ? 'bg-amber-400 text-amber-950 shadow-xs'
              : 'text-[#5C4938] hover:bg-amber-100/70'
          }`}
        >
          <SvgIcon name="tag" size={15} />
          <span>{lang === 'fr' ? 'Catégories' : 'Categories'}</span>
          <span class="px-1.5 py-0.5 rounded-full bg-white/70 text-[11px] tabular-nums">
            {state.categories.length}
          </span>
        </button>
      </div>

      {/* TAB 1: BUDGETS */}
      {state.activeTab === 'budgets' && (
        <div class="space-y-4">
          {/* Summary & Month selector */}
          <div class="bg-white rounded-3xl p-4 border border-amber-200/80 shadow-xs flex flex-wrap items-center justify-between gap-3">
            <div class="text-xs font-semibold text-[#5C4938] tabular-nums">
              <span>{lang === 'fr' ? 'Suivi global' : 'Overall tracking'} : </span>
              <strong class="text-amber-950 text-sm">
                {formatMoney(totalBudgetSpent, state.baseCurrency, locale)}
              </strong>
              {totalBudgetAmount > 0 && (
                <span> / {formatMoney(totalBudgetAmount, state.baseCurrency, locale)}</span>
              )}
            </div>

            <div class="flex items-center gap-2">
              <label for="budget-month-select" class="text-xs font-bold text-amber-950">
                {lang === 'fr' ? 'Mois' : 'Month'} :
              </label>
              <select
                id="budget-month-select"
                value={state.selectedMonth}
                onChange$={(e: any) => (state.selectedMonth = e.target.value)}
                class="min-h-10 text-xs font-bold text-[#3B230E] bg-amber-50 border border-[#8C735B] rounded-xl px-3 py-1.5"
              >
                {state.availableMonths.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {state.budgets.length === 0 ? (
            <div class="bg-white rounded-3xl p-10 border border-amber-200/80 text-center space-y-3">
              <SvgIcon name="pie-chart" size={36} class="mx-auto text-amber-500" />
              <p class="text-sm font-bold text-amber-950">
                {lang === 'fr' ? 'Aucun budget défini pour le moment' : 'No budgets defined yet'}
              </p>
              <p class="text-xs text-[#5C4938] max-w-md mx-auto">
                {lang === 'fr'
                  ? 'Crée un budget ciblé (ex: Courses, Transports, Loisirs) et associe-le à une ou plusieurs catégories pour suivre tes dépenses automatiquement.'
                  : 'Create a focused budget and link one or more categories to track your spending automatically.'}
              </p>
              <button
                type="button"
                onClick$={handleOpenNewBudget$}
                class="min-h-11 px-5 py-2.5 rounded-full bg-amber-400 hover:bg-amber-500 text-amber-950 font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <SvgIcon name="plus" size={14} />
                <span>{lang === 'fr' ? 'Créer mon premier budget' : 'Create my first budget'}</span>
              </button>
            </div>
          ) : (
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
              {state.budgets.map((b) => {
                const spent = computeBudgetSpent(b);
                const limit = b.amount || 0;
                const pct = limit > 0 ? Math.min(Math.round((spent / limit) * 100), 100) : 0;
                const isOver = limit > 0 && spent > limit;
                const remaining = limit - spent;
                const linkedCats = state.categories.filter((c) => b.categoryIds.includes(c.id!));

                return (
                  <div
                    key={b.id}
                    class="bg-white rounded-3xl p-5 border border-amber-200/80 hover:border-amber-400 shadow-[0_4px_20px_rgba(120,53,15,0.05)] transition-colors space-y-4"
                  >
                    <div class="flex items-start justify-between gap-2">
                      <div class="flex items-center gap-3 min-w-0">
                        <div
                          aria-hidden="true"
                          class="w-11 h-11 rounded-2xl flex items-center justify-center text-[#3B230E] border border-amber-200/80 shrink-0"
                          style={{ backgroundColor: `${b.color}28` }}
                        >
                          <SvgIcon name={b.iconSvg} size={22} />
                        </div>
                        <div class="min-w-0">
                          <h2 class="text-base font-bold text-amber-950 truncate">{b.name}</h2>
                          <div class="text-xs font-semibold text-[#5C4938] mt-0.5 tabular-nums">
                            {b.period === 'monthly'
                              ? `${lang === 'fr' ? 'Mensuel' : 'Monthly'} (${state.selectedMonth})`
                              : `${b.startDate || '...'} → ${b.endDate || '...'}`}
                          </div>
                        </div>
                      </div>

                      <div class="flex items-center shrink-0">
                        <button
                          type="button"
                          aria-label={`${t(lang, 'common.edit')} ${b.name}`}
                          onClick$={() => handleOpenEditBudget$(b)}
                          class="min-h-11 min-w-11 flex items-center justify-center rounded-full hover:bg-amber-100 text-amber-950 cursor-pointer"
                        >
                          <SvgIcon name="edit" size={16} />
                        </button>
                        <button
                          type="button"
                          aria-label={`${t(lang, 'common.delete')} ${b.name}`}
                          onClick$={() => (state.deleteBudgetCandidate = b)}
                          class="min-h-11 min-w-11 flex items-center justify-center rounded-full hover:bg-rose-100 text-rose-800 cursor-pointer"
                        >
                          <SvgIcon name="trash" size={16} />
                        </button>
                      </div>
                    </div>

                    {/* Linked categories */}
                    <div class="flex flex-wrap gap-1.5">
                      {linkedCats.map((cat) => (
                        <span
                          key={cat.id}
                          class="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-950 border border-amber-200 inline-flex items-center gap-1"
                        >
                          <SvgIcon name={cat.iconSvg} size={11} />
                          <span>{t(lang, cat.nameKey as any) || cat.nameKey}</span>
                        </span>
                      ))}
                    </div>

                    {/* Progress */}
                    <div class="space-y-1.5">
                      <div class="flex items-center justify-between text-xs font-bold tabular-nums">
                        <span class="text-[#5C4938]">
                          <strong class="text-amber-950">
                            {formatMoney(spent, state.baseCurrency, locale)}
                          </strong>{' '}
                          / {formatMoney(limit, state.baseCurrency, locale)}
                        </span>
                        <span class={isOver ? 'text-rose-800 font-black' : 'text-[#5C4938]'}>
                          {pct}%
                        </span>
                      </div>

                      <div
                        role="progressbar"
                        aria-valuenow={pct}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-label={b.name}
                        class="w-full h-3 rounded-full bg-amber-100/80 overflow-hidden border border-amber-200/70"
                      >
                        <div
                          class={`h-full rounded-full transition-all duration-300 ${
                            isOver ? 'bg-rose-600' : 'bg-amber-500'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>

                      <div class="text-xs font-bold tabular-nums">
                        {isOver ? (
                          <span class="text-rose-800 flex items-center gap-1">
                            <SvgIcon name="info" size={13} />
                            <span>
                              {t(lang, 'cat.over_budget')} (+
                              {formatMoney(spent - limit, state.baseCurrency, locale)})
                            </span>
                          </span>
                        ) : (
                          <span class="text-emerald-800">
                            {t(lang, 'cat.remaining')} :{' '}
                            {formatMoney(remaining, state.baseCurrency, locale)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: CATEGORIES (pure classification) */}
      {state.activeTab === 'categories' && (
        <div class="space-y-4">
          <div class="flex items-center gap-1.5 p-1 bg-amber-50 rounded-2xl border border-amber-200 w-fit">
            {(['all', 'expense', 'income'] as const).map((ty) => (
              <button
                key={ty}
                type="button"
                aria-pressed={state.catFilterType === ty}
                onClick$={() => (state.catFilterType = ty)}
                class={`min-h-10 px-3.5 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                  state.catFilterType === ty
                    ? 'bg-amber-400 text-amber-950 shadow-xs'
                    : 'text-[#5C4938] hover:bg-amber-100/70'
                }`}
              >
                {ty === 'all'
                  ? t(lang, 'common.all')
                  : ty === 'expense'
                  ? t(lang, 'tx.type.expense')
                  : t(lang, 'tx.type.income')}
              </button>
            ))}
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {filteredCategories.map((cat) => {
              const displayName = t(lang, cat.nameKey as any) || cat.nameKey;
              const txCount = state.transactions.filter((tx) => tx.categoryId === cat.id).length;

              return (
                <div
                  key={cat.id}
                  class="bg-white rounded-2xl p-4 border border-amber-200/80 hover:border-amber-400 shadow-xs flex items-center justify-between gap-2 transition-colors"
                >
                  <div class="flex items-center gap-3 min-w-0">
                    <div
                      aria-hidden="true"
                      class="w-10 h-10 rounded-2xl flex items-center justify-center text-[#3B230E] border border-amber-200/80 shrink-0"
                      style={{ backgroundColor: `${cat.color}28` }}
                    >
                      <SvgIcon name={cat.iconSvg} size={18} />
                    </div>
                    <div class="min-w-0">
                      <h2 class="text-sm font-bold text-amber-950 truncate">{displayName}</h2>
                      <div class="flex items-center gap-1.5 mt-0.5 text-xs">
                        <span
                          class={`px-2 py-0.5 rounded-full font-semibold ${
                            cat.type === 'income'
                              ? 'bg-emerald-100 text-emerald-900'
                              : 'bg-rose-100 text-rose-900'
                          }`}
                        >
                          {cat.type === 'income'
                            ? t(lang, 'tx.type.income')
                            : t(lang, 'tx.type.expense')}
                        </span>
                        <span class="text-[#5C4938] tabular-nums">
                          {txCount} {lang === 'fr' ? 'op.' : 'tx'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div class="flex items-center shrink-0">
                    <button
                      type="button"
                      aria-label={`${t(lang, 'common.edit')} ${displayName}`}
                      onClick$={() => {
                        state.editingCat = cat;
                        state.catName = cat.nameKey;
                        state.catType = cat.type;
                        state.catColor = cat.color || '#F59E0B';
                        state.catIcon = cat.iconSvg || 'tag';
                        state.catError = '';
                        state.isCatModalOpen = true;
                      }}
                      class="min-h-11 min-w-11 flex items-center justify-center rounded-full hover:bg-amber-100 text-amber-950 cursor-pointer"
                    >
                      <SvgIcon name="edit" size={16} />
                    </button>
                    <button
                      type="button"
                      aria-label={`${t(lang, 'common.delete')} ${displayName}`}
                      onClick$={() => (state.deleteCatCandidate = cat)}
                      class="min-h-11 min-w-11 flex items-center justify-center rounded-full hover:bg-rose-100 text-rose-800 cursor-pointer"
                    >
                      <SvgIcon name="trash" size={16} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* BUDGET MODAL */}
      {state.isBudgetModalOpen && (
        <div
          class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-amber-950/45 backdrop-blur-xs"
          onKeyDown$={(e: KeyboardEvent) => {
            if (e.key === 'Escape') state.isBudgetModalOpen = false;
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="budget-modal-title"
            class="bg-white rounded-3xl border border-amber-300 shadow-2xl max-w-md w-full max-h-[90dvh] overflow-y-auto overscroll-contain p-6 space-y-4"
          >
            <div class="flex items-center justify-between pb-2 border-b border-amber-100">
              <h2 id="budget-modal-title" class="text-base font-extrabold text-amber-950">
                {state.editingBudget
                  ? lang === 'fr'
                    ? 'Modifier le budget'
                    : 'Edit budget'
                  : lang === 'fr'
                  ? 'Nouveau budget'
                  : 'New budget'}
              </h2>
              <button
                type="button"
                aria-label={t(lang, 'common.cancel')}
                onClick$={() => (state.isBudgetModalOpen = false)}
                class="min-h-11 min-w-11 flex items-center justify-center rounded-full text-amber-950 hover:bg-amber-100 cursor-pointer"
              >
                <SvgIcon name="x" size={16} />
              </button>
            </div>

            {state.budgetError && (
              <div
                role="alert"
                class="p-3 rounded-2xl bg-rose-50 border border-rose-300 text-rose-950 text-xs font-bold"
              >
                {state.budgetError}
              </div>
            )}

            <form
              noValidate
              preventdefault:submit
              onSubmit$={handleSaveBudget$}
              class="space-y-4"
            >
              <div>
                <label for="budget-name" class="block text-xs font-bold text-amber-950 mb-1">
                  {lang === 'fr' ? 'Nom du budget' : 'Budget name'}
                </label>
                <input
                  id="budget-name"
                  type="text"
                  autofocus
                  value={state.budgetName}
                  onInput$={(e: any) => (state.budgetName = e.target.value)}
                  placeholder={lang === 'fr' ? 'Ex : Courses du mois, Vacances...' : 'e.g. Groceries'}
                  class="w-full min-h-11 text-base sm:text-sm font-semibold text-[#3B230E] px-4 py-2.5 rounded-2xl border border-[#8C735B] bg-white"
                />
              </div>

              <div>
                <label for="budget-amount" class="block text-xs font-bold text-amber-950 mb-1">
                  {t(lang, 'cat.budget_limit')} ({state.baseCurrency})
                </label>
                <input
                  id="budget-amount"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  value={state.budgetAmount}
                  onInput$={(e: any) => (state.budgetAmount = e.target.value)}
                  placeholder="0"
                  class="w-full min-h-11 text-base font-extrabold text-amber-950 tabular-nums px-4 py-2.5 rounded-2xl border border-[#8C735B] bg-white"
                />
              </div>

              {/* Period */}
              <div>
                <span class="block text-xs font-bold text-amber-950 mb-1.5">
                  {lang === 'fr' ? 'Période' : 'Period'}
                </span>
                <div class="grid grid-cols-2 gap-2 p-1 bg-amber-50 rounded-2xl border border-amber-200">
                  <button
                    type="button"
                    aria-pressed={state.budgetPeriod === 'monthly'}
                    onClick$={() => (state.budgetPeriod = 'monthly')}
                    class={`min-h-10 rounded-xl text-xs font-bold cursor-pointer ${
                      state.budgetPeriod === 'monthly'
                        ? 'bg-amber-400 text-amber-950 shadow-xs'
                        : 'text-[#5C4938]'
                    }`}
                  >
                    {lang === 'fr' ? 'Mensuel' : 'Monthly'}
                  </button>
                  <button
                    type="button"
                    aria-pressed={state.budgetPeriod === 'custom'}
                    onClick$={() => (state.budgetPeriod = 'custom')}
                    class={`min-h-10 rounded-xl text-xs font-bold cursor-pointer ${
                      state.budgetPeriod === 'custom'
                        ? 'bg-amber-400 text-amber-950 shadow-xs'
                        : 'text-[#5C4938]'
                    }`}
                  >
                    {lang === 'fr' ? 'Personnalisée' : 'Custom dates'}
                  </button>
                </div>

                {state.budgetPeriod === 'custom' && (
                  <div class="grid grid-cols-2 gap-2 mt-2">
                    <div>
                      <label for="budget-start" class="block text-xs font-semibold text-[#5C4938] mb-1">
                        {lang === 'fr' ? 'Début' : 'Start'}
                      </label>
                      <input
                        id="budget-start"
                        type="date"
                        value={state.budgetStartDate}
                        onInput$={(e: any) => (state.budgetStartDate = e.target.value)}
                        class="w-full min-h-11 text-sm font-semibold px-3 py-2 rounded-xl border border-[#8C735B] bg-white"
                      />
                    </div>
                    <div>
                      <label for="budget-end" class="block text-xs font-semibold text-[#5C4938] mb-1">
                        {lang === 'fr' ? 'Fin' : 'End'}
                      </label>
                      <input
                        id="budget-end"
                        type="date"
                        value={state.budgetEndDate}
                        onInput$={(e: any) => (state.budgetEndDate = e.target.value)}
                        class="w-full min-h-11 text-sm font-semibold px-3 py-2 rounded-xl border border-[#8C735B] bg-white"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Linked categories */}
              <div>
                <span class="block text-xs font-bold text-amber-950 mb-1.5">
                  {lang === 'fr' ? 'Catégories incluses' : 'Included categories'}
                </span>
                <div class="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto p-1">
                  {expenseCategories.map((c) => {
                    const selected = state.budgetCategoryIds.includes(c.id!);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        aria-pressed={selected}
                        onClick$={() => handleToggleBudgetCat$(c.id!)}
                        class={`min-h-10 px-2.5 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                          selected
                            ? 'bg-amber-100 border-amber-600 text-amber-950'
                            : 'bg-white border-amber-200 text-[#5C4938]'
                        }`}
                      >
                        <SvgIcon name={c.iconSvg} size={12} />
                        <span>{t(lang, c.nameKey as any) || c.nameKey}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Color */}
              <div>
                <span class="block text-xs font-bold text-amber-950 mb-1.5">
                  {t(lang, 'common.color')}
                </span>
                <div class="flex flex-wrap gap-2">
                  {COLORS.map((c) => {
                    const selected = state.budgetColor === c.hex;
                    return (
                      <button
                        key={c.hex}
                        type="button"
                        aria-label={`${t(lang, 'common.color')} ${c.name}`}
                        aria-pressed={selected}
                        onClick$={() => (state.budgetColor = c.hex)}
                        class={`min-h-11 min-w-11 rounded-full flex items-center justify-center border-2 cursor-pointer ${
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

              <div class="flex items-center justify-end gap-2 pt-2 border-t border-amber-100">
                <button
                  type="button"
                  onClick$={() => (state.isBudgetModalOpen = false)}
                  class="min-h-11 px-4 py-2 text-xs font-bold rounded-2xl text-amber-950 hover:bg-amber-100 cursor-pointer"
                >
                  {t(lang, 'common.cancel')}
                </button>
                <button
                  type="submit"
                  class="min-h-11 px-5 py-2 text-xs font-extrabold rounded-2xl bg-amber-400 hover:bg-amber-500 text-amber-950 shadow-sm cursor-pointer"
                >
                  {t(lang, 'common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CATEGORY MODAL */}
      {state.isCatModalOpen && (
        <div
          class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-amber-950/45 backdrop-blur-xs"
          onKeyDown$={(e: KeyboardEvent) => {
            if (e.key === 'Escape') state.isCatModalOpen = false;
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="cat-modal-title"
            class="bg-white rounded-3xl border border-amber-300 shadow-2xl max-w-sm w-full max-h-[90dvh] overflow-y-auto overscroll-contain p-6 space-y-4"
          >
            <div class="flex items-center justify-between pb-2 border-b border-amber-100">
              <h2 id="cat-modal-title" class="text-base font-extrabold text-amber-950">
                {state.editingCat ? t(lang, 'common.edit') : t(lang, 'cat.new_category')}
              </h2>
              <button
                type="button"
                aria-label={t(lang, 'common.cancel')}
                onClick$={() => (state.isCatModalOpen = false)}
                class="min-h-11 min-w-11 flex items-center justify-center rounded-full text-amber-950 hover:bg-amber-100 cursor-pointer"
              >
                <SvgIcon name="x" size={16} />
              </button>
            </div>

            {state.catError && (
              <div
                role="alert"
                class="p-3 rounded-2xl bg-rose-50 border border-rose-300 text-rose-950 text-xs font-bold"
              >
                {state.catError}
              </div>
            )}

            <form
              noValidate
              preventdefault:submit
              onSubmit$={handleSaveCategory$}
              class="space-y-4"
            >
              <div>
                <label for="cat-name" class="block text-xs font-bold text-amber-950 mb-1">
                  {t(lang, 'accounts.name')}
                </label>
                <input
                  id="cat-name"
                  type="text"
                  autofocus
                  value={state.catName}
                  onInput$={(e: any) => (state.catName = e.target.value)}
                  class="w-full min-h-11 text-base sm:text-sm font-semibold text-[#3B230E] px-4 py-2.5 rounded-2xl border border-[#8C735B] bg-white"
                />
              </div>

              <div>
                <span class="block text-xs font-bold text-amber-950 mb-1.5">
                  {t(lang, 'tx.type')}
                </span>
                <div class="grid grid-cols-2 gap-2 p-1 bg-amber-50 rounded-2xl border border-amber-200">
                  <button
                    type="button"
                    aria-pressed={state.catType === 'expense'}
                    onClick$={() => (state.catType = 'expense')}
                    class={`min-h-10 rounded-xl text-xs font-bold cursor-pointer ${
                      state.catType === 'expense'
                        ? 'bg-rose-700 text-white'
                        : 'text-[#5C4938]'
                    }`}
                  >
                    {t(lang, 'tx.type.expense')}
                  </button>
                  <button
                    type="button"
                    aria-pressed={state.catType === 'income'}
                    onClick$={() => (state.catType = 'income')}
                    class={`min-h-10 rounded-xl text-xs font-bold cursor-pointer ${
                      state.catType === 'income'
                        ? 'bg-emerald-700 text-white'
                        : 'text-[#5C4938]'
                    }`}
                  >
                    {t(lang, 'tx.type.income')}
                  </button>
                </div>
              </div>

              <div>
                <span class="block text-xs font-bold text-amber-950 mb-1.5">
                  {t(lang, 'common.color')}
                </span>
                <div class="flex flex-wrap gap-2">
                  {COLORS.map((c) => {
                    const selected = state.catColor === c.hex;
                    return (
                      <button
                        key={c.hex}
                        type="button"
                        aria-label={`${t(lang, 'common.color')} ${c.name}`}
                        aria-pressed={selected}
                        onClick$={() => (state.catColor = c.hex)}
                        class={`min-h-11 min-w-11 rounded-full flex items-center justify-center border-2 cursor-pointer ${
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

              <div>
                <span class="block text-xs font-bold text-amber-950 mb-1.5">
                  {t(lang, 'common.icon')}
                </span>
                <div class="flex flex-wrap gap-2">
                  {ICONS.map((ic) => {
                    const selected = state.catIcon === ic;
                    return (
                      <button
                        key={ic}
                        type="button"
                        aria-label={`${t(lang, 'common.icon')} ${ic}`}
                        aria-pressed={selected}
                        onClick$={() => (state.catIcon = ic)}
                        class={`min-h-11 min-w-11 rounded-2xl flex items-center justify-center border cursor-pointer ${
                          selected
                            ? 'border-amber-600 bg-amber-100 text-amber-950'
                            : 'border-amber-200 bg-white text-[#5C4938]'
                        }`}
                      >
                        <SvgIcon name={ic} size={18} />
                      </button>
                    );
                  })}
                </div>
              </div>

              <div class="flex items-center justify-end gap-2 pt-2 border-t border-amber-100">
                <button
                  type="button"
                  onClick$={() => (state.isCatModalOpen = false)}
                  class="min-h-11 px-4 py-2 text-xs font-bold rounded-2xl text-amber-950 hover:bg-amber-100 cursor-pointer"
                >
                  {t(lang, 'common.cancel')}
                </button>
                <button
                  type="submit"
                  class="min-h-11 px-5 py-2 text-xs font-extrabold rounded-2xl bg-amber-400 hover:bg-amber-500 text-amber-950 shadow-sm cursor-pointer"
                >
                  {t(lang, 'common.save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Budget Confirmation */}
      {state.deleteBudgetCandidate && (
        <div
          class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-amber-950/45 backdrop-blur-xs"
          onKeyDown$={(e: KeyboardEvent) => {
            if (e.key === 'Escape') state.deleteBudgetCandidate = null;
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="del-budget-title"
            class="bg-white rounded-3xl border border-rose-300 shadow-2xl max-w-sm w-full p-6 space-y-4"
          >
            <h2 id="del-budget-title" class="text-base font-extrabold text-rose-950">
              {state.deleteBudgetCandidate.name}
            </h2>
            <p class="text-sm text-[#5C4938]">
              {lang === 'fr' ? 'Supprimer ce budget ?' : 'Delete this budget?'}
            </p>
            <div class="flex items-center justify-end gap-2 pt-2 border-t border-rose-100">
              <button
                type="button"
                autofocus
                onClick$={() => (state.deleteBudgetCandidate = null)}
                class="min-h-11 px-4 py-2 text-xs font-bold rounded-2xl text-amber-950 hover:bg-amber-100 cursor-pointer"
              >
                {t(lang, 'common.cancel')}
              </button>
              <button
                type="button"
                onClick$={handleConfirmDeleteBudget$}
                class="min-h-11 px-5 py-2 text-xs font-extrabold rounded-2xl bg-rose-700 hover:bg-rose-800 text-white cursor-pointer"
              >
                {t(lang, 'common.delete')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Category Confirmation */}
      {state.deleteCatCandidate && (
        <div
          class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-amber-950/45 backdrop-blur-xs"
          onKeyDown$={(e: KeyboardEvent) => {
            if (e.key === 'Escape') state.deleteCatCandidate = null;
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="del-cat-title"
            class="bg-white rounded-3xl border border-rose-300 shadow-2xl max-w-sm w-full p-6 space-y-4"
          >
            <h2 id="del-cat-title" class="text-base font-extrabold text-rose-950">
              {t(lang, state.deleteCatCandidate.nameKey as any) || state.deleteCatCandidate.nameKey}
            </h2>
            <p class="text-sm text-[#5C4938]">
              {lang === 'fr' ? 'Supprimer cette catégorie ?' : 'Delete this category?'}
            </p>
            <div class="flex items-center justify-end gap-2 pt-2 border-t border-rose-100">
              <button
                type="button"
                autofocus
                onClick$={() => (state.deleteCatCandidate = null)}
                class="min-h-11 px-4 py-2 text-xs font-bold rounded-2xl text-amber-950 hover:bg-amber-100 cursor-pointer"
              >
                {t(lang, 'common.cancel')}
              </button>
              <button
                type="button"
                onClick$={handleConfirmDeleteCat$}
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
  title: 'Budgets & Catégories - HoneyBudget',
};
