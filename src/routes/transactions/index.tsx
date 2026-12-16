import { component$, useStore, useVisibleTask$, $ } from '@builder.io/qwik';
import type { DocumentHead } from '@builder.io/qwik-city';
import { useI18n, t } from '../../i18n/context';
import { SvgIcon } from '../../components/icons/SvgIcon';
import { db, type Account, type Category, type Transaction } from '../../db';
import {
  formatMoney,
  convertCurrency,
  getCurrencyDecimals,
} from '../../services/currency/ratesService';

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

const formatDateGroupHeader = (dateKey: string, lang: 'fr' | 'en') => {
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const yest = new Date(now);
  yest.setDate(yest.getDate() - 1);
  const yestStr = `${yest.getFullYear()}-${String(yest.getMonth() + 1).padStart(2, '0')}-${String(yest.getDate()).padStart(2, '0')}`;

  if (dateKey === todayStr) return lang === 'fr' ? "Aujourd'hui" : 'Today';
  if (dateKey === yestStr) return lang === 'fr' ? 'Hier' : 'Yesterday';

  const parsed = new Date(`${dateKey}T12:00:00`);
  if (isNaN(parsed.getTime())) return dateKey;
  return new Intl.DateTimeFormat(lang === 'fr' ? 'fr-FR' : 'en-US', {
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(parsed);
};

export default component$(() => {
  const { lang } = useI18n();

  const state = useStore({
    transactions: [] as Transaction[],
    accounts: [] as Account[],
    categories: [] as Category[],
    baseCurrency: 'MGA',
    rates: {} as Record<string, number>,
    filterType: 'all' as 'all' | 'expense' | 'income' | 'transfer',
    searchQuery: '',
    selectedAccountId: 0,
    expandedGroupIds: [] as number[],
    selectedTxIds: [] as number[],
    isMultiSelectMode: false,
    bannerMsg: '',
    deleteCandidate: null as Transaction | null,
    ungroupCandidate: null as Transaction | null,
    showGroupModal: false,
    groupTitleInput: '',
  });

  const loadData$ = $(async () => {
    const settings = await db.settings.get('current');
    state.baseCurrency = settings?.baseCurrency || 'MGA';
    state.rates = settings?.rates || {};

    state.accounts = await db.accounts.toArray();
    state.categories = await db.categories.toArray();

    const txs = await db.transactions.toArray();
    txs.sort((a, b) => b.date.localeCompare(a.date) || (b.id || 0) - (a.id || 0));
    state.transactions = txs;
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

  const handleToggleExpand$ = $((txId: number) => {
    if (state.expandedGroupIds.includes(txId)) {
      state.expandedGroupIds = state.expandedGroupIds.filter((id) => id !== txId);
    } else {
      state.expandedGroupIds = [...state.expandedGroupIds, txId];
    }
  });

  const handleToggleSelect$ = $((txId: number) => {
    if (state.selectedTxIds.includes(txId)) {
      state.selectedTxIds = state.selectedTxIds.filter((id) => id !== txId);
    } else {
      state.selectedTxIds = [...state.selectedTxIds, txId];
    }
  });

  const handleConfirmUngroup$ = $(async () => {
    const tx = state.ungroupCandidate;
    if (!tx?.items || tx.items.length === 0) return;

    await db.transactions.delete(tx.id!);
    for (const item of tx.items) {
      const itemTotal = item.amount * (item.quantity && item.quantity > 1 ? item.quantity : 1);
      await db.transactions.add({
        accountId: tx.accountId,
        categoryId: tx.categoryId,
        amount: itemTotal,
        date: tx.date,
        label: `${tx.label} - ${item.name}`,
        type: tx.type,
        isGroup: false,
      });
    }

    state.ungroupCandidate = null;
    await loadData$();
  });

  const handleOpenGroupModal$ = $(() => {
    state.bannerMsg = '';
    if (state.selectedTxIds.length < 2) return;
    const toGroup = state.transactions.filter((tx) => state.selectedTxIds.includes(tx.id!));
    if (toGroup.length === 0) return;

    const firstAcc = toGroup[0].accountId;
    const sameAcc = toGroup.every((item) => item.accountId === firstAcc);
    if (!sameAcc) {
      state.bannerMsg = t(lang, 'tx.group_same_account_alert');
      return;
    }

    state.groupTitleInput = t(lang, 'tx.group_default_title');
    state.showGroupModal = true;
  });

  const handleConfirmGroup$ = $(async () => {
    const title = state.groupTitleInput.trim();
    if (!title) return;
    const toGroup = state.transactions.filter((tx) => state.selectedTxIds.includes(tx.id!));
    if (toGroup.length < 2) return;

    const firstAcc = toGroup[0].accountId;
    const totalAmount = toGroup.reduce((sum, item) => sum + item.amount, 0);
    const totalFees = toGroup.reduce((sum, item) => sum + (item.fee || 0), 0);
    const items = toGroup.map((item, idx) => ({
      id: String(idx + 1),
      name: item.label,
      amount: item.amount,
      quantity: 1,
    }));

    await db.transactions.add({
      accountId: firstAcc,
      categoryId: toGroup[0].categoryId,
      amount: totalAmount,
      fee: totalFees > 0 ? totalFees : undefined,
      date: toGroup[0].date,
      label: title,
      type: toGroup[0].type,
      isGroup: true,
      items,
    });

    for (const item of toGroup) {
      await db.transactions.delete(item.id!);
    }

    state.selectedTxIds = [];
    state.isMultiSelectMode = false;
    state.showGroupModal = false;
    await loadData$();
  });

  const handleConfirmDelete$ = $(async () => {
    const tx = state.deleteCandidate;
    if (!tx?.id) return;

    await db.transactions.delete(tx.id);
    const acc = await db.accounts.get(tx.accountId);
    const fee = tx.fee || 0;
    if (acc) {
      if (tx.type === 'expense') {
        await db.accounts.update(acc.id!, { balance: acc.balance + (tx.amount + fee) });
      } else if (tx.type === 'income') {
        await db.accounts.update(acc.id!, { balance: acc.balance - (tx.amount - fee) });
      } else if (tx.type === 'transfer' && tx.targetAccountId) {
        const target = await db.accounts.get(tx.targetAccountId);
        await db.accounts.update(acc.id!, { balance: acc.balance + (tx.amount + fee) });
        if (target) {
          const targetVal = convertCurrency(
            tx.amount,
            acc.currencyCode,
            target.currencyCode,
            state.rates
          );
          const dec = getCurrencyDecimals(target.currencyCode);
          const roundedVal =
            dec === 0 ? Math.round(targetVal) : Math.round(targetVal * 100) / 100;
          await db.accounts.update(target.id!, { balance: target.balance - roundedVal });
        }
      }
    }

    state.deleteCandidate = null;
    await loadData$();
  });

  const getAccount = (id: number) => state.accounts.find((a) => a.id === id);
  const getCategory = (id: number) => state.categories.find((c) => c.id === id);
  const locale = lang === 'en' ? 'en-US' : 'fr-FR';

  const filteredTransactions = state.transactions.filter((tx) => {
    if (state.filterType !== 'all' && tx.type !== state.filterType) return false;
    if (state.selectedAccountId !== 0 && tx.accountId !== state.selectedAccountId) return false;
    if (state.searchQuery.trim().length > 0) {
      const q = state.searchQuery.toLowerCase();
      const matchLabel = tx.label.toLowerCase().includes(q);
      const matchNotes = tx.notes ? tx.notes.toLowerCase().includes(q) : false;
      return matchLabel || matchNotes;
    }
    return true;
  });

  // Group by date string YYYY-MM-DD
  const groupedByDate: { dateKey: string; items: Transaction[] }[] = [];
  for (const tx of filteredTransactions) {
    const dk = tx.date.split(' ')[0];
    const last = groupedByDate[groupedByDate.length - 1];
    if (last && last.dateKey === dk) {
      last.items.push(tx);
    } else {
      groupedByDate.push({ dateKey: dk, items: [tx] });
    }
  }

  return (
    <div class="space-y-6">
      {/* Top bar */}
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h1 class="text-xl font-extrabold text-amber-950 flex items-center gap-2">
          <SvgIcon name="arrow-transfer" size={22} class="text-amber-700" />
          <span>{t(lang, 'tx.title')}</span>
        </h1>

        <div class="flex items-center gap-2">
          <button
            type="button"
            aria-pressed={state.isMultiSelectMode}
            onClick$={() => {
              state.isMultiSelectMode = !state.isMultiSelectMode;
              state.bannerMsg = '';
              if (!state.isMultiSelectMode) {
                state.selectedTxIds = [];
              }
            }}
            class={`min-h-11 flex items-center gap-1.5 px-3.5 py-2 rounded-full font-bold text-xs transition-colors cursor-pointer ${
              state.isMultiSelectMode
                ? 'bg-amber-300 text-amber-950 border border-amber-500'
                : 'bg-white hover:bg-amber-100 text-amber-950 border border-[#8C735B]'
            }`}
            title={t(lang, 'tx.multi_select_tip')}
          >
            <SvgIcon name="tag" size={14} />
            <span>
              {state.isMultiSelectMode ? t(lang, 'common.cancel') : t(lang, 'tx.group_action')}
            </span>
          </button>

          <a
            href="/transactions/new/"
            class="min-h-11 flex items-center gap-1.5 px-4 py-2 rounded-full bg-amber-400 hover:bg-amber-500 text-amber-950 font-extrabold text-xs shadow-xs transition-colors"
          >
            <SvgIcon name="plus" size={14} />
            <span>{t(lang, 'tx.new')}</span>
          </a>
        </div>
      </div>

      {state.bannerMsg && (
        <div
          role="alert"
          class="p-3.5 rounded-2xl bg-rose-50 border border-rose-300 text-rose-950 text-xs font-bold flex items-center justify-between gap-2"
        >
          <span>{state.bannerMsg}</span>
          <button
            type="button"
            aria-label={t(lang, 'common.cancel')}
            onClick$={() => (state.bannerMsg = '')}
            class="min-h-9 min-w-9 flex items-center justify-center rounded-full hover:bg-rose-100 cursor-pointer"
          >
            <SvgIcon name="x" size={14} />
          </button>
        </div>
      )}

      {/* Multi-Select Grouping Action Banner */}
      {state.isMultiSelectMode && (
        <div class="p-3.5 bg-amber-100 rounded-3xl border border-amber-400 flex items-center justify-between gap-2">
          <div class="text-xs font-extrabold text-amber-950 flex items-center gap-2">
            <div class="w-7 h-7 rounded-lg bg-amber-300 flex items-center justify-center text-amber-950">
              <SvgIcon name="check" size={14} />
            </div>
            <span class="tabular-nums">
              {state.selectedTxIds.length} {t(lang, 'tx.selected_count')}
            </span>
          </div>

          <button
            type="button"
            onClick$={handleOpenGroupModal$}
            disabled={state.selectedTxIds.length < 2}
            class={`min-h-11 px-4 py-2 rounded-2xl font-extrabold text-xs transition-colors flex items-center gap-1.5 ${
              state.selectedTxIds.length >= 2
                ? 'bg-amber-400 hover:bg-amber-500 text-amber-950 shadow-xs cursor-pointer'
                : 'bg-stone-200 text-stone-600 cursor-not-allowed'
            }`}
          >
            <SvgIcon name="tag" size={13} />
            <span>{t(lang, 'tx.group_selected')}</span>
          </button>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div class="bg-white rounded-3xl p-4 border border-amber-200/80 shadow-[0_4px_20px_rgba(120,53,15,0.05)] space-y-3">
        <div class="relative">
          <label for="tx-search" class="sr-only">
            {t(lang, 'tx.search_placeholder')}
          </label>
          <input
            id="tx-search"
            type="text"
            value={state.searchQuery}
            onInput$={(e: any) => (state.searchQuery = e.target.value)}
            placeholder={t(lang, 'tx.search_placeholder')}
            class="w-full min-h-11 text-base sm:text-sm font-semibold text-[#3B230E] pl-10 pr-4 py-2.5 rounded-2xl border border-[#8C735B] bg-white"
          />
          <SvgIcon name="search" size={16} class="absolute left-3.5 top-3.5 text-amber-700" />
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div class="flex items-center gap-1 overflow-x-auto bg-amber-50 rounded-2xl p-1 border border-amber-200 max-w-full">
            {(['all', 'expense', 'income', 'transfer'] as const).map((ty) => (
              <button
                key={ty}
                type="button"
                aria-pressed={state.filterType === ty}
                onClick$={() => (state.filterType = ty)}
                class={`min-h-10 px-3 py-1.5 text-xs font-bold rounded-xl transition-colors whitespace-nowrap cursor-pointer ${
                  state.filterType === ty
                    ? 'bg-amber-400 text-amber-950 shadow-xs'
                    : 'text-[#5C4938] hover:bg-amber-100/70'
                }`}
              >
                {ty === 'all'
                  ? t(lang, 'common.all')
                  : ty === 'expense'
                  ? t(lang, 'tx.type.expense')
                  : ty === 'income'
                  ? t(lang, 'tx.type.income')
                  : t(lang, 'tx.type.transfer')}
              </button>
            ))}
          </div>

          {state.accounts.length > 1 && (
            <div>
              <label for="tx-account-filter" class="sr-only">
                {t(lang, 'accounts.all_accounts')}
              </label>
              <select
                id="tx-account-filter"
                value={state.selectedAccountId}
                onChange$={(e: any) => (state.selectedAccountId = parseInt(e.target.value, 10))}
                class="min-h-11 text-base sm:text-xs font-bold text-[#3B230E] bg-white border border-[#8C735B] rounded-2xl px-3 py-2"
              >
                <option value={0}>{t(lang, 'accounts.all_accounts')}</option>
                {state.accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {`${acc.name} (${acc.currencyCode})`}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Transactions List grouped by date */}
      {filteredTransactions.length === 0 ? (
        <div class="bg-white rounded-3xl p-10 border border-amber-200/80 text-center space-y-2">
          <SvgIcon name="honey-pot" size={36} class="mx-auto text-amber-500" />
          <p class="text-xs font-bold text-[#5C4938]">{t(lang, 'tx.empty')}</p>
        </div>
      ) : (
        <div class="space-y-5">
          {groupedByDate.map((group) => (
            <section key={group.dateKey} class="space-y-2">
              <h2 class="text-xs font-extrabold uppercase tracking-wider text-[#5C4938] px-1">
                {formatDateGroupHeader(group.dateKey, lang)}
              </h2>

              <div class="space-y-2">
                {group.items.map((tx) => {
                  const acc = getAccount(tx.accountId);
                  const cat = getCategory(tx.categoryId);
                  const isIncome = tx.type === 'income';
                  const isTransfer = tx.type === 'transfer';
                  const isGroupExpanded = state.expandedGroupIds.includes(tx.id!);
                  const isSelected = state.selectedTxIds.includes(tx.id!);

                  return (
                    <div
                      key={tx.id}
                      class={`bg-white rounded-2xl p-3.5 border shadow-[0_2px_10px_rgba(120,53,15,0.04)] transition-colors ${
                        isSelected
                          ? 'border-amber-600 bg-amber-50/60'
                          : 'border-amber-200/70 hover:border-amber-400'
                      }`}
                    >
                      <div class="flex items-center justify-between gap-2">
                        <div class="flex items-center gap-3 min-w-0">
                          {state.isMultiSelectMode && (
                            <label class="min-h-11 min-w-11 flex items-center justify-center cursor-pointer shrink-0">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                aria-label={`${t(lang, 'tx.group_action')} : ${tx.label}`}
                                onChange$={() => handleToggleSelect$(tx.id!)}
                                class="w-5 h-5 rounded text-amber-700 border-[#8C735B] cursor-pointer"
                              />
                            </label>
                          )}

                          <div
                            aria-hidden="true"
                            class="w-10 h-10 rounded-2xl flex items-center justify-center text-[#3B230E] border border-amber-200/70 shrink-0"
                            style={{ backgroundColor: `${cat?.color || '#F59E0B'}28` }}
                          >
                            <SvgIcon
                              name={tx.isGroup ? 'tag' : cat?.iconSvg || 'tag'}
                              size={18}
                            />
                          </div>

                          <div class="min-w-0">
                            <div class="flex items-center gap-2 flex-wrap">
                              <span class="text-sm font-bold text-[#3B230E] truncate max-w-[160px] sm:max-w-xs">
                                {tx.label}
                              </span>
                              {tx.isGroup && tx.items && tx.items.length > 0 && (
                                <button
                                  type="button"
                                  aria-expanded={isGroupExpanded}
                                  onClick$={() => handleToggleExpand$(tx.id!)}
                                  class="min-h-8 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-100 hover:bg-amber-200 text-amber-950 text-xs font-bold transition-colors cursor-pointer"
                                  title={t(lang, 'tx.cart_details')}
                                >
                                  <SvgIcon name="tag" size={11} class="text-amber-800" />
                                  <span>
                                    {tx.items.length} {t(lang, 'tx.articles')}
                                  </span>
                                  <SvgIcon
                                    name={isGroupExpanded ? 'chevron-up' : 'chevron-down'}
                                    size={11}
                                    class="text-amber-800"
                                  />
                                </button>
                              )}
                            </div>

                            <div class="text-xs font-semibold text-[#5C4938] flex items-center flex-wrap gap-1.5 mt-0.5">
                              {tx.date.includes(' ') && (
                                <span class="px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-950 font-bold text-xs tabular-nums">
                                  {formatLocalTime(tx.date.split(' ')[1], lang)}
                                </span>
                              )}
                              <span class="text-amber-900 font-bold">{acc?.name}</span>
                              {tx.notes && (
                                <>
                                  <span aria-hidden="true">•</span>
                                  <span class="italic text-[#5C4938] truncate max-w-[140px]">
                                    {tx.notes}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        <div class="flex items-center gap-1.5 shrink-0">
                          <div class="text-right">
                            <div
                              class={`text-sm sm:text-base font-extrabold tabular-nums ${
                                isIncome
                                  ? 'text-emerald-800'
                                  : isTransfer
                                  ? 'text-sky-800'
                                  : 'text-rose-800'
                              }`}
                            >
                              {isIncome ? '+' : isTransfer ? '' : '-'}
                              {formatMoney(
                                tx.amount,
                                acc?.currencyCode || state.baseCurrency,
                                locale
                              )}
                            </div>
                            {tx.fee && tx.fee > 0 && (
                              <div class="text-xs font-bold text-amber-950 bg-amber-100 px-1.5 py-0.5 rounded-md inline-block mt-0.5 tabular-nums">
                                + {t(lang, 'tx.fees_badge')} :{' '}
                                {formatMoney(
                                  tx.fee,
                                  acc?.currencyCode || state.baseCurrency,
                                  locale
                                )}
                              </div>
                            )}
                            {acc && acc.currencyCode !== state.baseCurrency && (
                              <div class="text-xs font-semibold text-[#5C4938] mt-0.5 tabular-nums">
                                ≈ {isIncome ? '+' : isTransfer ? '' : '-'}
                                {formatMoney(
                                  convertCurrency(
                                    tx.amount,
                                    acc.currencyCode,
                                    state.baseCurrency,
                                    state.rates
                                  ),
                                  state.baseCurrency,
                                  locale
                                )}
                              </div>
                            )}
                          </div>

                          <div class="flex items-center">
                            <a
                              href={`/transactions/new/?id=${tx.id}`}
                              aria-label={`${t(lang, 'common.edit')} ${tx.label}`}
                              class="min-h-11 min-w-11 flex items-center justify-center rounded-full hover:bg-amber-100 text-amber-950 transition-colors"
                              title={t(lang, 'common.edit')}
                            >
                              <SvgIcon name="edit" size={16} />
                            </a>
                            <button
                              type="button"
                              aria-label={`${t(lang, 'common.delete')} ${tx.label}`}
                              onClick$={() => (state.deleteCandidate = tx)}
                              class="min-h-11 min-w-11 flex items-center justify-center rounded-full hover:bg-rose-100 text-rose-800 transition-colors cursor-pointer"
                              title={t(lang, 'common.delete')}
                            >
                              <SvgIcon name="trash" size={16} />
                            </button>
                          </div>
                        </div>
                      </div>

                      {tx.isGroup && tx.items && tx.items.length > 0 && isGroupExpanded && (
                        <div class="mt-3 pt-3 border-t border-amber-100 bg-amber-50/70 rounded-2xl p-3.5 space-y-2">
                          <div class="flex items-center justify-between text-xs font-extrabold text-amber-950">
                            <div class="flex items-center gap-1.5">
                              <SvgIcon name="tag" size={13} class="text-amber-800" />
                              <span>
                                {t(lang, 'tx.cart_details')} ({tx.items.length}{' '}
                                {t(lang, 'tx.articles')})
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick$={() => (state.ungroupCandidate = tx)}
                              class="min-h-9 px-2 text-xs font-bold text-amber-900 hover:text-amber-950 underline decoration-amber-400 underline-offset-2 cursor-pointer"
                            >
                              {t(lang, 'tx.ungroup_action')}
                            </button>
                          </div>

                          <div class="space-y-1.5 pt-1">
                            {tx.items.map((item, idx) => {
                              const lineTotal =
                                item.amount *
                                (item.quantity && item.quantity > 1 ? item.quantity : 1);
                              return (
                                <div
                                  key={item.id || idx}
                                  class="flex items-center justify-between bg-white px-3 py-2 rounded-xl border border-amber-200/80"
                                >
                                  <div class="flex items-center gap-2">
                                    <span class="w-4 text-center font-bold text-[#5C4938] text-xs tabular-nums">
                                      {idx + 1}
                                    </span>
                                    <span class="text-xs font-bold text-[#3B230E]">
                                      {item.name}
                                    </span>
                                    {item.quantity && item.quantity > 1 && (
                                      <span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-950 text-xs font-bold">
                                        x{item.quantity}
                                      </span>
                                    )}
                                  </div>
                                  <span class="text-xs font-extrabold text-amber-950 tabular-nums">
                                    {formatMoney(
                                      lineTotal,
                                      acc?.currencyCode || state.baseCurrency,
                                      locale
                                    )}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Delete confirmation dialog */}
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
            aria-labelledby="delete-tx-title"
            class="bg-white rounded-3xl border border-rose-300 shadow-2xl max-w-sm w-full p-6 space-y-4"
          >
            <h2 id="delete-tx-title" class="text-base font-extrabold text-rose-950">
              {state.deleteCandidate.label}
            </h2>
            <p class="text-sm text-[#5C4938]">{t(lang, 'tx.delete_confirm')}</p>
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

      {/* Ungroup confirmation dialog */}
      {state.ungroupCandidate && (
        <div
          class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-amber-950/45 backdrop-blur-xs"
          onKeyDown$={(e: KeyboardEvent) => {
            if (e.key === 'Escape') state.ungroupCandidate = null;
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ungroup-tx-title"
            class="bg-white rounded-3xl border border-amber-300 shadow-2xl max-w-sm w-full p-6 space-y-4"
          >
            <h2 id="ungroup-tx-title" class="text-base font-extrabold text-amber-950">
              {t(lang, 'tx.ungroup_action')}
            </h2>
            <p class="text-sm text-[#5C4938]">
              {t(lang, 'tx.ungroup_confirm')} ({state.ungroupCandidate.label})
            </p>
            <div class="flex items-center justify-end gap-2 pt-2 border-t border-amber-100">
              <button
                type="button"
                autofocus
                onClick$={() => (state.ungroupCandidate = null)}
                class="min-h-11 px-4 py-2 text-xs font-bold rounded-2xl text-amber-950 hover:bg-amber-100 cursor-pointer"
              >
                {t(lang, 'common.cancel')}
              </button>
              <button
                type="button"
                onClick$={handleConfirmUngroup$}
                class="min-h-11 px-5 py-2 text-xs font-extrabold rounded-2xl bg-amber-400 hover:bg-amber-500 text-amber-950 cursor-pointer"
              >
                {t(lang, 'tx.ungroup_action')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Group title dialog */}
      {state.showGroupModal && (
        <div
          class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-amber-950/45 backdrop-blur-xs"
          onKeyDown$={(e: KeyboardEvent) => {
            if (e.key === 'Escape') state.showGroupModal = false;
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="group-tx-title"
            class="bg-white rounded-3xl border border-amber-300 shadow-2xl max-w-sm w-full p-6 space-y-4"
          >
            <h2 id="group-tx-title" class="text-base font-extrabold text-amber-950">
              {t(lang, 'tx.group_prompt_title')}
            </h2>
            <div>
              <label for="group-title-input" class="sr-only">
                {t(lang, 'tx.group_prompt_title')}
              </label>
              <input
                id="group-title-input"
                type="text"
                autofocus
                value={state.groupTitleInput}
                onInput$={(e: any) => (state.groupTitleInput = e.target.value)}
                class="w-full min-h-11 text-base sm:text-sm font-semibold text-[#3B230E] px-4 py-2.5 rounded-2xl border border-[#8C735B] bg-white"
              />
            </div>
            <div class="flex items-center justify-end gap-2 pt-2 border-t border-amber-100">
              <button
                type="button"
                onClick$={() => (state.showGroupModal = false)}
                class="min-h-11 px-4 py-2 text-xs font-bold rounded-2xl text-amber-950 hover:bg-amber-100 cursor-pointer"
              >
                {t(lang, 'common.cancel')}
              </button>
              <button
                type="button"
                onClick$={handleConfirmGroup$}
                class="min-h-11 px-5 py-2 text-xs font-extrabold rounded-2xl bg-amber-400 hover:bg-amber-500 text-amber-950 cursor-pointer"
              >
                {t(lang, 'tx.group_selected')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

export const head: DocumentHead = {
  title: 'Opérations - HoneyBudget',
};
